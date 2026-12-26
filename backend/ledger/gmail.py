import re
from base64 import urlsafe_b64decode, urlsafe_b64encode
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import parseaddr
from pathlib import Path

import google_auth_httplib2
import httplib2
from bs4 import BeautifulSoup
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

from .config import Config, config

SCOPES = ("https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send")
ADDRESS = re.compile(r"^[a-z0-9][a-z0-9._+\-]*@[a-z0-9][a-z0-9.\-]*\.[a-z]{2,}$")
IDS = re.compile(r"\bINV-\d+\b", re.IGNORECASE)
EMAIL_SUBJECT_TAG = re.compile(r"\[Email: ([^\[\]\r\n]+)\]\s*$", re.IGNORECASE)
CUSTOMER_SUBJECT_TAG = re.compile(r"\[Customer: ([^\[\]\r\n]+)\]\s*$", re.IGNORECASE)
MAX_BODY = 24_000


def customer_subject_label(name: str) -> str:
    return " ".join(name.replace("[", "(").replace("]", ")").split())


@dataclass(frozen=True)
class Incoming:
    id: str
    thread_id: str
    rfc_id: str | None
    sender: str
    subject: str
    body: str
    at: datetime
    attachments: list[dict]
    references: tuple[str, ...]
    spam: bool = False


def mailbox_service(credentials: Credentials):
    http = google_auth_httplib2.AuthorizedHttp(credentials, http=httplib2.Http(timeout=15))
    return build("gmail", "v1", http=http, cache_discovery=False).users()


def account_config(cfg: Config, role: str) -> tuple[str, Path]:
    address = (cfg.gmail_agent_account if role == "agent" else cfg.gmail_customer_account).strip().lower()
    token = cfg.gmail_agent_token_file if role == "agent" else cfg.gmail_customer_token_file
    if not ADDRESS.fullmatch(address):
        raise ValueError(f"Configure the dedicated Gmail {role} account address first.")
    if cfg.gmail_agent_token_file.resolve() == cfg.gmail_customer_token_file.resolve():
        raise ValueError("The two Gmail accounts must use separate token files.")
    if cfg.gmail_agent_account and cfg.gmail_agent_account.lower() == cfg.gmail_customer_account.lower():
        raise ValueError("The agent and customer must use different mailboxes.")
    return address, token


def authorize(cfg: Config, role: str) -> None:
    address, token = account_config(cfg, role)
    flow = InstalledAppFlow.from_client_secrets_file(str(cfg.gmail_credentials_file), scopes=SCOPES)
    credentials = flow.run_local_server(
        host="localhost",
        port=8086,
        open_browser=False,
        prompt="consent",
        login_hint=address,
    )
    if mailbox_service(credentials).getProfile(userId="me").execute()["emailAddress"].lower() != address:
        raise ValueError("Google authorized a different mailbox. The token was not saved.")
    if not credentials.refresh_token:
        raise ValueError("Google did not issue a refresh token. Authorize again with consent.")
    token.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = token.with_suffix(".tmp")
    with _private_file(temporary) as output:
        output.write(credentials.to_json())
    temporary.replace(token)


def _private_file(path: Path):
    import os

    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w")


def parse_mail(raw: dict) -> Incoming:
    content = str(raw["raw"])
    message = BytesParser(policy=policy.default).parsebytes(
        urlsafe_b64decode(content + "=" * (-len(content) % 4))
    )
    sender = parseaddr(str(message["From"] or ""))[1].lower()
    part = message.get_body(preferencelist=("plain", "html"))
    body = ""
    if part:
        content = part.get_content()
        if isinstance(content, str):
            if part.get_content_type() == "text/html":
                soup = BeautifulSoup(content, "html.parser")
                for element in soup(["script", "style", "img", "blockquote"]):
                    element.decompose()
                content = soup.get_text("\n", strip=True)
            body = content.replace("\x00", "").strip()[:MAX_BODY]
    attachments = [
        {"name": (item.get_filename() or "Attachment")[:200], "contentType": item.get_content_type()}
        for item in message.iter_attachments()
    ][:20]
    references = tuple(
        re.findall(r"<[^<>\s]{1,395}>", f"{message['In-Reply-To'] or ''} {message['References'] or ''}")
    )
    return Incoming(
        str(raw["id"]),
        str(raw["threadId"]),
        str(message["Message-ID"] or "")[:400] or None,
        sender,
        str(message["Subject"] or "").replace("\x00", "")[:500],
        body,
        datetime.fromtimestamp(int(raw["internalDate"]) / 1000, UTC),
        attachments,
        references[-12:],
        "SPAM" in raw.get("labelIds", []),
    )


class Gmail:
    def __init__(self, cfg: Config, role: str = "agent"):
        self.address, token = account_config(cfg, role)
        credentials = Credentials.from_authorized_user_file(str(token), scopes=SCOPES)
        self.users = mailbox_service(credentials)
        self._verified = False

    def profile(self) -> dict:
        profile = self.users.getProfile(userId="me").execute(num_retries=1)
        if profile["emailAddress"].lower() != self.address:
            raise ValueError("The authorized Gmail account does not match the configured mailbox.")
        self._verified = True
        return profile

    def list_messages(self, query: str, *, include_spam: bool = False):
        token = None
        for _ in range(20):
            data = (
                self.users.messages()
                .list(userId="me", q=query, pageToken=token, maxResults=100, includeSpamTrash=include_spam)
                .execute()
            )
            yield from data.get("messages", [])
            token = data.get("nextPageToken")
            if not token:
                return
        raise RuntimeError("Gmail query exceeded its page budget.")

    def history(self, cursor: str):
        token = None
        refs = set()
        for _ in range(20):
            data = (
                self.users.history()
                .list(
                    userId="me",
                    startHistoryId=cursor,
                    pageToken=token,
                    historyTypes=["messageAdded"],
                    maxResults=100,
                )
                .execute()
            )
            for group in data.get("history", []):
                for entry in group.get("messagesAdded", []):
                    refs.add(entry["message"]["id"])
            token = data.get("nextPageToken")
            if not token:
                return str(data.get("historyId") or self.profile()["historyId"]), refs
        raise RuntimeError("Gmail history exceeded its page budget.")

    def inbound(self, cursor: str | None, since: datetime | None, allowed: set[str]):
        # Verify identity on first use. History returns the next cursor even for an idle mailbox.
        if not cursor or not allowed:
            return str(self.profile()["historyId"]), []
        if not getattr(self, "_verified", False):
            profile = self.profile()
            if str(profile["historyId"]) == cursor:
                return cursor, []
        try:
            current, refs = self.history(cursor)
        except HttpError as error:
            if error.resp.status != 404:
                raise
            if since is None:
                raise RuntimeError(
                    "Cannot recover a Gmail cursor without a previous sync timestamp."
                ) from None
            current = str(self.profile()["historyId"])
            threshold = int((since - timedelta(minutes=5)).timestamp())
            senders = " ".join(f"from:{email}" for email in sorted(allowed))
            refs = {
                item["id"]
                for item in self.list_messages(
                    f"in:anywhere after:{threshold} {{{senders}}}", include_spam=True
                )
            }
        received = []
        for provider_id in sorted(refs):
            try:
                metadata = (
                    self.users.messages()
                    .get(
                        userId="me",
                        id=provider_id,
                        format="metadata",
                        metadataHeaders=["From", "Authentication-Results"],
                    )
                    .execute()
                )
            except HttpError as error:
                if error.resp.status == 404:
                    continue
                raise
            labels = set(metadata.get("labelIds", []))
            headers = metadata.get("payload", {}).get("headers", [])
            sender = next(
                (parseaddr(h["value"])[1].lower() for h in headers if h["name"].lower() == "from"), ""
            )
            if sender not in allowed or labels.intersection({"SENT", "DRAFT", "TRASH"}):
                continue
            if not provider_authenticated(headers, sender):
                continue
            if "SPAM" in labels and sender != config().gmail_customer_account.lower():
                continue
            message = self.get_raw(provider_id)
            if message.sender != sender:
                continue
            if "SPAM" in labels and not message.spam:
                message = replace(message, spam=True)
            received.append(message)
        return current, sorted(received, key=lambda message: message.at)

    def get_raw(self, provider_id: str) -> Incoming:
        return parse_mail(self.users.messages().get(userId="me", id=provider_id, format="raw").execute())

    def sent_rfc_id(self, provider_id: str) -> str:
        # Gmail may replace the Message-ID supplied by the sender.
        data = (
            self.users.messages()
            .get(userId="me", id=provider_id, format="metadata", metadataHeaders=["Message-ID"])
            .execute(num_retries=2)
        )
        headers = data["payload"]["headers"]
        value = next((h["value"].strip() for h in headers if h["name"].lower() == "message-id"), "")
        if not re.fullmatch(r"<[^<>\s]{1,395}>", value):
            raise ValueError(
                "Gmail accepted the message but its ID is unavailable. Check Sent before retrying."
            )
        return value

    def send(
        self,
        recipient: str,
        subject: str,
        body: str,
        rfc_id: str,
        *,
        thread_id: str | None = None,
        reply_to: str | None = None,
    ) -> dict:
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self.address, recipient, subject
        message["Message-ID"] = rfc_id
        if reply_to:
            message["In-Reply-To"] = reply_to
            message["References"] = reply_to
        message.set_content(body)
        payload = {"raw": urlsafe_b64encode(message.as_bytes()).decode()}
        if thread_id:
            payload["threadId"] = thread_id
        receipt = self.users.messages().send(userId="me", body=payload).execute(num_retries=0)
        receipt["rfc_id"] = self.sent_rfc_id(receipt["id"])
        return receipt

    def reconcile(self, rfc_id: str):
        return next(iter(self.list_messages(f"in:sent rfc822msgid:{rfc_id.strip('<>')}")), None)


def provider_authenticated(headers: list[dict], sender: str) -> bool:
    domain = re.escape(sender.rsplit("@", 1)[-1])
    # Gmail adds its receiving authentication result above untrusted message-supplied headers.
    received = next(
        (h["value"].lower() for h in headers if h["name"].lower() == "authentication-results"), ""
    )
    return bool(
        re.match(r"^\s*mx\.google\.com\s*;", received)
        and re.search(rf"\bdmarc=pass\b[^;]*\bheader\.from={domain}(?=\s|;|$)", received)
    )


def authored(body: str) -> str:
    """Discard quoted lines and conventional forwarded-message delimiters."""
    text = re.split(r"(?im)^On .{1,500} wrote:\s*$|^[- ]*original message[- ]*\s*$", body, maxsplit=1)[0]
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith(">")).strip()
