import secrets
from pathlib import Path

from pydantic import Field, HttpUrl, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True, extra="ignore")

    database_url: SecretStr = SecretStr("postgresql+asyncpg://pushikoo@localhost:5432/pushikoo")
    pushikoo_join_secret: SecretStr | None = None
    session_secret: SecretStr = Field(
        default_factory=lambda: SecretStr(secrets.token_urlsafe(48)), min_length=32
    )
    secret_tokens: list[SecretStr] = Field(default_factory=list)
    base_host: HttpUrl = HttpUrl("http://localhost:8000")
    api_host: str = "0.0.0.0"
    api_port: int = Field(8000, ge=1, le=65535)
    sso_client_id: str | None = None
    sso_client_secret: SecretStr | None = None
    sso_issuer_url: HttpUrl | None = None
    admin_users: list[str] = Field(default_factory=list)
    access_token_expire_minutes: int = Field(11520, gt=0)
    pushikoo_data_dir: Path = Path("/data")
    internal_url: HttpUrl = HttpUrl("http://pushikoo:8000")
    max_upload_bytes: int = Field(52428800, gt=0)
    image_timeout: float = Field(30, gt=0)
    file_grace_seconds: int = Field(86400, gt=0)
    # Seconds that an attached file's public signature remains valid (5 × 365 days).
    signed_url_seconds: int = Field(157_680_000, gt=0)
    recovery_wait_seconds: int = Field(120, ge=0, le=120)
    static_dir: Path = Path("static")

    @field_validator("database_url")
    @classmethod
    def postgres_only(cls, value: SecretStr) -> SecretStr:
        if make_url(value.get_secret_value()).drivername != "postgresql+asyncpg":
            raise ValueError("DATABASE_URL must use postgresql+asyncpg")
        return value

    @field_validator("base_host")
    @classmethod
    def origin_only(cls, value: HttpUrl) -> HttpUrl:
        if value.path != "/" or value.query or value.fragment or value.username or value.password:
            raise ValueError("BASE_HOST must be an origin")
        return value

    @property
    def origin(self) -> str:
        return str(self.base_host).rstrip("/")
