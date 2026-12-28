"""Authentication for /mcp: none, Entra ID bearer tokens (RS256 via the tenant JWKS) or an API key."""

from __future__ import annotations

import asyncio
import hmac
import inspect
import time
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import parse_qs

import httpx
import jwt
from jwt import PyJWKSet
from starlette.responses import JSONResponse

from . import SERVER_NAME
from .identity import CALLER_SCOPE_KEY, Caller
from .middleware import header
from .settings import Settings

JwksFetcher = Callable[[], dict[str, Any] | Awaitable[dict[str, Any]]]


class AuthError(Exception):
    """Authentication or authorization failed. `code` is the RFC 6750 error (empty = no credentials)."""

    def __init__(self, description: str, *, status: int = 401, code: str = "invalid_token") -> None:
        super().__init__(description)
        self.description = description
        self.status = status
        self.code = code


class EntraValidator:
    """Validates Entra ID access tokens: signature (JWKS), issuer, audience, expiry, scope/role."""

    JWKS_TTL_SECONDS = 3600
    MIN_REFRESH_SECONDS = 30

    def __init__(
        self, settings: Settings, jwks_fetcher: JwksFetcher | None = None, clock: Callable[[], float] = time.time
    ):
        self._settings = settings
        self._fetch = jwks_fetcher or self._fetch_over_http
        self._clock = clock
        self._keys: dict[str, Any] = {}
        self._loaded_at = float("-inf")
        self._lock = asyncio.Lock()

    async def _fetch_over_http(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(self._settings.jwks_url)
            response.raise_for_status()
            return response.json()

    async def _signing_key(self, kid: str) -> Any:
        async with self._lock:
            now = self._clock()
            stale = now - self._loaded_at >= self.JWKS_TTL_SECONDS
            unknown_but_may_have_rotated = kid not in self._keys and now - self._loaded_at >= self.MIN_REFRESH_SECONDS
            if stale or unknown_but_may_have_rotated:
                try:
                    document = self._fetch()
                    if inspect.isawaitable(document):
                        document = await document
                    self._keys = {k.key_id: k.key for k in PyJWKSet.from_dict(document).keys if k.key_id}
                    self._loaded_at = now
                except Exception as exc:
                    raise AuthError("signing keys unavailable", status=503, code="temporarily_unavailable") from exc
            key = self._keys.get(kid)
        if key is None:
            raise AuthError("signing key not found")
        return key

    async def validate(self, token: str) -> Caller:
        try:
            token_header = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise AuthError("malformed token") from None
        if token_header.get("alg") != "RS256":
            raise AuthError("unsupported signing algorithm")
        kid = token_header.get("kid")
        if not kid:
            raise AuthError("token has no key id")
        key = await self._signing_key(kid)
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=list(self._settings.entra_audiences),
                issuer=list(self._settings.issuers),
                leeway=60,
                options={"require": ["exp", "iss", "aud"]},
            )
        except jwt.ExpiredSignatureError:
            raise AuthError("token expired") from None
        except jwt.InvalidAudienceError:
            raise AuthError("invalid audience") from None
        except jwt.InvalidIssuerError:
            raise AuthError("invalid issuer") from None
        except jwt.PyJWTError:
            raise AuthError("token validation failed") from None

        tenant = claims.get("tid")
        if tenant and tenant != self._settings.entra_tenant_id:
            raise AuthError("token is from a different tenant")

        scopes = tuple(str(claims.get("scp", "")).split())
        roles = tuple(claims.get("roles") or ())
        required_scopes, required_roles = self._settings.entra_required_scopes, self._settings.entra_required_roles
        if (required_scopes or required_roles) and not (
            set(scopes) & set(required_scopes) or set(roles) & set(required_roles)
        ):
            raise AuthError("token lacks a required scope or role", status=403, code="insufficient_scope")

        oid = claims.get("oid") or claims.get("sub") or "unknown"
        upn = claims.get("upn") or claims.get("preferred_username") or claims.get("email")
        return Caller(
            user_key=oid,
            method="entra",
            authenticated=True,
            display_name=claims.get("name") or upn or "Signed-in user",
            tenant_id=tenant,
            oid=oid,
            upn=upn,
            app_id=claims.get("appid") or claims.get("azp"),
            scopes=scopes,
            roles=roles,
            issuer=claims.get("iss"),
        )


def public_base_url(settings: Settings, scope: dict) -> str:
    """Public origin of this server; prefer PUBLIC_BASE_URL because Host headers are caller-controlled."""
    if settings.public_base_url:
        return settings.public_base_url
    proto = header(scope, "x-forwarded-proto").split(",")[0].strip() or scope.get("scheme", "http")
    host = header(scope, "x-forwarded-host").split(",")[0].strip() or header(scope, "host")
    return f"{proto}://{host}{scope.get('root_path', '')}"


def protected_resource_metadata(settings: Settings, base_url: str) -> dict[str, Any]:
    """RFC 9728 OAuth protected resource metadata."""
    document: dict[str, Any] = {
        "resource": f"{base_url}/mcp",
        "authorization_servers": [f"{settings.entra_authority_host}/{settings.entra_tenant_id}/v2.0"],
        "bearer_methods_supported": ["header"],
        "resource_name": f"{settings.display_name} mock MCP server",
    }
    scopes = [
        f"{audience}/{scope}"
        for audience in settings.entra_audiences
        if audience.startswith("api://")
        for scope in settings.entra_required_scopes
    ]
    if scopes:
        document["scopes_supported"] = scopes
    return document


class AuthMiddleware:
    """Guards /mcp and any other protected path. Everything else (/healthz, /.well-known/*, /) stays public."""

    def __init__(
        self,
        app: Any,
        settings: Settings,
        validator: EntraValidator | None = None,
        protected: tuple[str, ...] = ("/mcp",),
    ) -> None:
        self.app = app
        self.settings = settings
        self.validator = validator or (EntraValidator(settings) if settings.auth_mode == "entra" else None)
        self.protected = protected

    def _is_protected(self, scope: dict) -> bool:
        path = scope.get("path", "")
        guarded = any(path == p or path.startswith(f"{p}/") for p in self.protected)
        return guarded and scope.get("method") != "OPTIONS"

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http" or not self._is_protected(scope):
            await self.app(scope, receive, send)
            return
        try:
            scope[CALLER_SCOPE_KEY] = await self._authenticate(scope)
        except AuthError as exc:
            await self._reject(scope, exc)(scope, receive, send)
            return
        await self.app(scope, receive, send)

    async def _authenticate(self, scope: dict) -> Caller:
        mode = self.settings.auth_mode
        if mode == "none":
            return Caller(user_key=self.settings.demo_user)
        if mode == "apikey":
            return self._check_api_key(scope)
        authorization = header(scope, "authorization")
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            raise AuthError("Bearer token required", code="")
        assert self.validator is not None
        return await self.validator.validate(token.strip())

    def _check_api_key(self, scope: dict) -> Caller:
        provided = header(scope, self.settings.api_key_header)
        query_param = self.settings.api_key_query_param
        if not provided and query_param:
            values = parse_qs(scope.get("query_string", b"").decode("latin-1")).get(query_param)
            provided = values[0] if values else ""
        if not provided or not hmac.compare_digest(provided.encode(), self.settings.api_key.encode()):
            raise AuthError("missing or invalid API key", code="invalid_api_key")
        return Caller(user_key="apikey-user", method="apikey", authenticated=True, display_name="API key caller")

    def _reject(self, scope: dict, exc: AuthError) -> JSONResponse:
        headers: dict[str, str] = {}
        if self.settings.auth_mode == "entra":
            url = f"{public_base_url(self.settings, scope)}/.well-known/oauth-protected-resource"
            challenge = f'Bearer resource_metadata="{url}"'
            if exc.code:
                description = exc.description.replace('"', "'")
                challenge += f', error="{exc.code}", error_description="{description}"'
            headers["WWW-Authenticate"] = challenge
        elif self.settings.auth_mode == "apikey":
            headers["WWW-Authenticate"] = f'ApiKey realm="{SERVER_NAME}"'
        body = {"error": exc.code or "unauthorized", "error_description": exc.description}
        return JSONResponse(body, status_code=exc.status, headers=headers)
