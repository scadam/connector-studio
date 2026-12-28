"""Runtime configuration.

Everything comes from environment variables so the same image runs locally, on Container
Apps and behind a gateway. There are deliberately no defaults that embed a tenant id.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from . import SERVER_NAME

AUTH_MODES = ("none", "entra", "apikey")


def _csv(name: str) -> tuple[str, ...]:
    return tuple(part.strip() for part in os.environ.get(name, "").split(",") if part.strip())


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    return default if raw is None else raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    # Which kind of caller is accepted on /mcp: none | entra | apikey
    auth_mode: str = "none"
    host: str = "0.0.0.0"
    port: int = 8080
    log_level: str = "INFO"
    # Stateless HTTP scales out behind Container Apps and gateways without sticky sessions.
    stateless_http: bool = True
    # Plain JSON responses instead of SSE: simpler for proxies and gateways to pass through.
    json_response: bool = True
    # Identity used for the in-memory store when the caller is not authenticated.
    demo_user: str = "demo-user"
    # What the server calls itself to clients, models and people, for example "Contoso HR and CRM".
    display_name: str = SERVER_NAME
    # Public origin (for example https://hr-crm.example.com). Used to build the RFC 9728
    # resource_metadata URL; derived from the request when empty.
    public_base_url: str = ""

    # --- AUTH_MODE=entra -------------------------------------------------------------
    entra_tenant_id: str = ""
    # Accepted token audiences, for example "api://<app-id>,<app-id>".
    entra_audiences: tuple[str, ...] = ()
    # Optional explicit issuer list; defaults to the tenant's v1 and v2 issuers.
    entra_issuers: tuple[str, ...] = ()
    entra_authority_host: str = "https://login.microsoftonline.com"
    # Accept a token that carries ANY of these delegated scopes (scp) or app roles (roles).
    # When both lists are empty any valid token for the audience is accepted.
    entra_required_scopes: tuple[str, ...] = ()
    entra_required_roles: tuple[str, ...] = ()
    entra_jwks_url: str = ""

    # --- AUTH_MODE=apikey ------------------------------------------------------------
    api_key: str = field(default="", repr=False)
    api_key_header: str = "x-api-key"
    # Optional query-string parameter that may carry the key instead of the header.
    api_key_query_param: str = ""

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            auth_mode=os.environ.get("AUTH_MODE", "none").strip().lower(),
            host=os.environ.get("HOST", "0.0.0.0"),
            port=int(os.environ.get("PORT", "8080")),
            log_level=os.environ.get("LOG_LEVEL", "INFO").upper(),
            stateless_http=_flag("STATELESS_HTTP", True),
            json_response=_flag("JSON_RESPONSE", True),
            demo_user=os.environ.get("DEMO_USER", "demo-user"),
            display_name=os.environ.get("DISPLAY_NAME", "").strip() or SERVER_NAME,
            public_base_url=os.environ.get("PUBLIC_BASE_URL", "").rstrip("/"),
            entra_tenant_id=os.environ.get("ENTRA_TENANT_ID", "").strip(),
            entra_audiences=_csv("ENTRA_AUDIENCE"),
            entra_issuers=_csv("ENTRA_ISSUERS"),
            entra_authority_host=os.environ.get("ENTRA_AUTHORITY_HOST", "https://login.microsoftonline.com").rstrip(
                "/"
            ),
            entra_required_scopes=_csv("ENTRA_REQUIRED_SCOPES"),
            entra_required_roles=_csv("ENTRA_REQUIRED_ROLES"),
            entra_jwks_url=os.environ.get("ENTRA_JWKS_URL", "").strip(),
            api_key=os.environ.get("API_KEY", ""),
            api_key_header=os.environ.get("API_KEY_HEADER", "x-api-key").strip().lower(),
            api_key_query_param=os.environ.get("API_KEY_QUERY_PARAM", "").strip(),
        )

    @property
    def issuers(self) -> tuple[str, ...]:
        if self.entra_issuers:
            return self.entra_issuers
        tenant = self.entra_tenant_id
        return (f"{self.entra_authority_host}/{tenant}/v2.0", f"https://sts.windows.net/{tenant}/")

    @property
    def jwks_url(self) -> str:
        return self.entra_jwks_url or f"{self.entra_authority_host}/{self.entra_tenant_id}/discovery/v2.0/keys"

    def validate(self) -> None:
        if self.auth_mode not in AUTH_MODES:
            raise ValueError(f"AUTH_MODE must be one of {', '.join(AUTH_MODES)} (got '{self.auth_mode}').")
        if self.auth_mode == "entra" and not (self.entra_tenant_id and self.entra_audiences):
            raise ValueError("AUTH_MODE=entra requires ENTRA_TENANT_ID and ENTRA_AUDIENCE.")
        if self.auth_mode == "apikey" and not self.api_key:
            raise ValueError("AUTH_MODE=apikey requires API_KEY.")
