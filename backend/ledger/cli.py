import argparse
import logging
import time
from pathlib import Path

from sqlalchemy import select

from .config import config, sessions
from .dataset import import_rows, read_assignment, read_samples
from .gmail import Gmail, authorize
from .models import Association, Invoice, Message, uid
from .worker import run_worker


def send_customer_reply(source, invoice_id: str, body: str) -> str:
    cfg = config()
    if not cfg.outbound_email_enabled or cfg.recipients != {cfg.gmail_customer_account.lower()}:
        raise ValueError("Use a single authorized test recipient.")
    buyer = Gmail(cfg, "customer")
    buyer.profile()
    seller = cfg.gmail_agent_account.strip().lower()
    with sessions()() as session:
        invoices = list(session.scalars(select(Invoice).where(Invoice.id.in_(source.invoice_ids))))
        if len(invoices) != len(source.invoice_ids) or any(
            invoice.recipient != buyer.address or invoice.status in {"paid", "closed", "pending"}
            for invoice in invoices
        ):
            raise ValueError("Every referenced invoice must be active for this authorized customer inbox.")
        latest = session.scalar(
            select(Message)
            .join(Association)
            .where(
                Association.invoice_id == invoice_id,
                Message.direction == "outbound",
                Message.recipient == buyer.address,
            )
            .order_by(Message.received_at.desc())
            .limit(1)
        )
        if not latest or latest.sender != seller or not latest.rfc_id:
            raise ValueError("This invoice has no confirmed Gmail reminder for the selected test inbox.")
    entries = list(
        buyer.list_messages(
            f"in:anywhere -in:trash from:{seller} rfc822msgid:{latest.rfc_id.strip('<>')}", include_spam=True
        )
    )
    if len(entries) != 1:
        raise ValueError("Wait for the selected Gmail reminder to appear in the customer inbox.")
    original = buyer.get_raw(entries[0]["id"])
    if original.spam:
        from .gmail import provider_authenticated

        metadata = (
            buyer.users.messages()
            .get(userId="me", id=original.id, format="metadata", metadataHeaders=["Authentication-Results"])
            .execute()
        )
        if not provider_authenticated(metadata["payload"]["headers"], seller):
            raise ValueError("Could not authenticate the test reminder in Spam.")
    if (
        original.sender != seller
        or original.rfc_id != latest.rfc_id
        or original.subject != latest.subject
        or not original.subject
    ):
        raise ValueError("The message in the customer mailbox does not match the authorized reminder.")
    rfc_id = f"<ledger-demo-{uid()}@ledger.invalid>"
    receipt = buyer.send(
        seller,
        f"Re: {original.subject}",
        body,
        rfc_id,
        thread_id=original.thread_id,
        reply_to=original.rfc_id,
    )
    if receipt["threadId"] != original.thread_id:
        raise ValueError("Gmail accepted the reply in a different thread. Check Gmail before retrying.")
    return receipt["rfc_id"]


def demo_reply(directory: Path, index: int, invoice_id: str, wait: int) -> None:
    cfg = config()
    if not cfg.outbound_email_enabled or cfg.gmail_customer_account.lower() not in cfg.recipients:
        raise ValueError("Enable real test delivery and allowlist the customer Gmail account.")
    source = next((item for item in read_samples(directory) if item.index == index), None)
    if not source or invoice_id not in source.invoice_ids:
        raise ValueError("Select an invoice referenced by the requested sample.")
    rfc_id = send_customer_reply(source, invoice_id, source.body)
    print("Gmail accepted the selected customer reply. Waiting for Ledger to process it.")
    deadline = time.monotonic() + wait
    from .models import Job

    while time.monotonic() < deadline:
        with sessions()() as session:
            inbound = session.scalar(select(Message).where(Message.rfc_id == rfc_id))
            job = session.get(Job, f"reply:{inbound.id}") if inbound else None
            if job and job.state in {"done", "failed"}:
                invoice = session.get(Invoice, invoice_id)
                print(f"Reply processing: {job.state}. Invoice status: {invoice.status}.")
                return
        time.sleep(2)
    raise ValueError(
        "The reply has not finished processing. Check Gmail sync and the worker before resending."
    )


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m ledger.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    data = commands.add_parser("import")
    data.add_argument("directory", type=Path)
    auth = commands.add_parser("authorize")
    auth.add_argument("account", choices=("agent", "customer"))
    commands.add_parser("worker")
    demo = commands.add_parser("demo-reply")
    demo.add_argument("directory", type=Path)
    demo.add_argument("--sample", type=int, required=True)
    demo.add_argument("--invoice", required=True)
    demo.add_argument("--wait", type=int, default=90, choices=range(0, 301), metavar="0..300")
    demo.add_argument(
        "--send",
        action="store_true",
        required=True,
        help="Explicitly authorize sending one selected reply from the customer mailbox.",
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    for name in ("httpx", "googleapiclient", "google.auth", "langfuse"):
        logging.getLogger(name).setLevel(logging.CRITICAL)
    try:
        if args.command == "import":
            rows, steps = read_assignment(args.directory)
            with sessions()() as session, session.begin():
                count = import_rows(session, rows, steps)
            print(f"Validated {len(rows)} invoices. Imported {count} new invoices.")
        elif args.command == "authorize":
            authorize(config(), args.account)
            print(f"Authorized the dedicated {args.account} mailbox.")
        elif args.command == "worker":
            run_worker()
        else:
            demo_reply(args.directory, args.sample, args.invoice, args.wait)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    except Exception as error:
        parser.exit(
            1, f"Ledger operation failed ({type(error).__name__}). Check the service configuration.\n"
        )


if __name__ == "__main__":
    main()
