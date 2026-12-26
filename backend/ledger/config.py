from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

IST = ZoneInfo("Asia/Kolkata")


class Config(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: SecretStr = SecretStr("postgresql://ledger:ledger@127.0.0.1:5432/ledger")
    ledger_schema: str = Field(default="ledger", pattern=r"^ledger(?:_[a-z0-9_]{1,32})?$")
    ledger_api_user: str = "reviewer"
    ledger_api_password: SecretStr = SecretStr("")
    gemini_api_key: SecretStr = SecretStr("")
    google_api_key: SecretStr = SecretStr("")
    demo_directory: Path | None = None

    @property
    def demo(self) -> bool:
        return self.ledger_schema.startswith("ledger_demo_")

    model_name: str = "gemini-3.8-flash"
    model_fallback: str = ""
    model_timeout_seconds: int = Field(default=25, ge=5, le=60)
    gmail_credentials_file: Path = Path("../.ledger-private/client_secret.json")
    gmail_agent_token_file: Path = Path("../.ledger-private/agent-oauth-token.json")
    gmail_customer_token_file: Path = Path("../.ledger-private/customer-oauth-token.json")
    gmail_agent_account: str = ""
    gmail_customer_account: str = ""
    allowed_test_recipients: str = ""
    outbound_email_enabled: bool = False
    langfuse_public_key: SecretStr = SecretStr("")
    langfuse_secret_key: SecretStr = SecretStr("")
    langfuse_base_url: str = "https://cloud.langfuse.com"

    @property
    def model_api_key(self) -> SecretStr:
        return self.gemini_api_key if self.gemini_api_key.get_secret_value() else self.google_api_key

    @property
    def recipients(self) -> set[str]:
        return {
            address.strip().lower() for address in self.allowed_test_recipients.split(",") if address.strip()
        }

    @property
    def database_dsn(self):
        url = make_url(self.database_url.get_secret_value()).set(drivername="postgresql+psycopg")
        if url.host and url.host.endswith((".supabase.com", ".supabase.co")):
            return url.update_query_dict(
                {"sslmode": "verify-full", "sslrootcert": url.query.get("sslrootcert", "system")}
            )
        return url


@lru_cache
def config() -> Config:
    return Config()


@lru_cache
def engine():
    cfg = config()
    return create_engine(
        cfg.database_dsn,
        # Each API and worker has its own pool. Keep spare sessions available on the shared pooler.
        pool_size=2,
        max_overflow=2,
        pool_timeout=22,
        pool_pre_ping=True,
        pool_recycle=900,
        hide_parameters=True,
        connect_args={"connect_timeout": 12},
        execution_options={"schema_translate_map": {"ledger": cfg.ledger_schema}},
    )


@lru_cache
def sessions():
    return sessionmaker(engine(), expire_on_commit=False)
