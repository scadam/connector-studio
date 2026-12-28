"""Who is calling? The auth middleware stores a Caller on the ASGI scope; tools read it back."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

from starlette.requests import Request

CALLER_SCOPE_KEY = "contoso.caller"
REQUEST_ID_SCOPE_KEY = "contoso.request_id"


def short_hash(value: str, length: int = 12) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:length]


@dataclass(frozen=True)
class Caller:
    # Key into the in-memory store: the Entra object id when a token validated, else a demo id.
    user_key: str
    method: str = "none"  # none | entra | apikey
    authenticated: bool = False
    display_name: str = "Demo User"
    tenant_id: str | None = None
    oid: str | None = None
    upn: str | None = None
    app_id: str | None = None
    scopes: tuple[str, ...] = ()
    roles: tuple[str, ...] = ()
    issuer: str | None = None

    @property
    def oid_hash(self) -> str | None:
        return short_hash(self.oid) if self.oid else None


def caller_from_request(request: Request | None, default_user: str) -> Caller:
    """Return the Caller recorded by the auth middleware, or the demo user (stdio, tests)."""
    if request is not None:
        caller = request.scope.get(CALLER_SCOPE_KEY)
        if isinstance(caller, Caller):
            return caller
    return Caller(user_key=default_user)
