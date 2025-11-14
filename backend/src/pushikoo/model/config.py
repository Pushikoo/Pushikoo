from pydantic import BaseModel, Field


class SystemConfig(BaseModel):
    class Logging(BaseModel):
        verbose: bool = Field(
            False,
            description="Enable verbose logging (debug mode)",
        )

    class API(BaseModel):
        token: list[str] = Field(
            default_factory=list,
            description="List of API authentication tokens",
        )
        port: int = Field(
            11589,
            description="Port number for the API server. Effective after restart",
        )
        cors_allow_origins: list[str] = Field(
            default_factory=list,
            description="Allowed origins for CORS requests",
        )

    class Warning(BaseModel):
        to: list[str] = Field(
            default_factory=list,
            description="Recipients for warning notifications",
        )

    class Network(BaseModel):
        proxies: dict[str, str] = Field(
            default_factory=dict,
            description="Proxy configuration, e.g., {'http': 'http://...', 'https': 'https://...'}",
        )

    class Policy(BaseModel):
        refresh_when_start: bool = Field(
            True,
            description="Whether to refresh content immediately on startup",
        )
        skip_first: bool = Field(
            True,
            description="Whether to skip the first push after startup",
        )
        block_rules: list[str] = Field(
            default_factory=list,
            description="List of content blocking rules (regex or keywords)",
        )
        article_max_ageday: int = Field(
            180,
            description="Maximum allowed article age in days (older articles are ignored)",
        )
        perf_merged_details: bool = Field(
            True,
            description="Whether to merge detailed items in performance reports",
        )

        class Attempt(BaseModel):
            getter_timeline: list[int] = Field(
                default_factory=lambda: [5, 10, 50],
                description="A warning is triggered after getter_instance.timeline fails several consecutive times",
            )
            getter_details: int = Field(
                3,
                description="Maximum number of attempts for getter_instance.details",
            )
            getter_detail: int = Field(
                3,
                description="Maximum number of attempts for getter_instance.detail",
            )

        attempt: Attempt = Attempt()

    logging: Logging = Logging()
    api: API = API()
    warning: Warning = Warning()
    network: Network = Network()
    policy: Policy = Policy()

