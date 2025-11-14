from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import AnyUrl, BeforeValidator, Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

CRON_SCHEDULER_MAX_WORKERS = 10
DATA_DIR = Path("./data")
CACHE_DIR = DATA_DIR / ".cache"

DATA_DIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _parse_cors(v: Any) -> list[str] | str:
    if isinstance(v, str) and not v.startswith("["):
        return [i.strip() for i in v.split(",") if i.strip()]
    elif isinstance(v, list | str):
        return v
    raise ValueError(v)


def _parse_str_list(v: Any) -> list[str]:
    if isinstance(v, str) and not v.startswith("["):
        return [i.strip() for i in v.split(",") if i.strip()]
    if isinstance(v, list):
        return [str(i).strip() for i in v if str(i).strip()]
    raise ValueError(v)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file="./.env",
        env_ignore_empty=True,
        extra="ignore",
    )

    API_HOST: str = "0.0.0.0"
    API_PORT: int = 11589

    SECRET_TOKENS: list[str] = Field(default_factory=list)
    # 60 minutes * 24 hours * 8 days = 8 days
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 8

    ENVIRONMENT: Literal["local", "staging", "production"] = "local"
    BASE_HOST: str = "http://0.0.0.0:11589"

    CORS_ORIGINS: Annotated[list[AnyUrl] | str, BeforeValidator(_parse_cors)] = Field(
        default_factory=list, alias="BACKEND_CORS_ORIGINS"
    )

    # OIDC / SSO configuration
    SSO_CLIENT_ID: str | None = None
    SSO_CLIENT_SECRET: str | None = None
    SSO_ISSUER_URL: str | None = None
    ADMIN_USERS: Annotated[list[str] | str, BeforeValidator(_parse_str_list)] = Field(
        default_factory=list
    )

    @computed_field  # type: ignore[prop-decorator]
    @property
    def all_cors_origins(self) -> list[str]:
        return [str(origin).rstrip("/") for origin in self.CORS_ORIGINS]

    @computed_field  # type: ignore[prop-decorator]
    @property
    def SSO_REDIRECT_URI(self) -> str:
        base = self.BASE_HOST.rstrip("/")
        return f"{base}/v1/oauth/callback"


settings = Settings()  # type: ignore
