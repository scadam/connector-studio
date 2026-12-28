"""get_connection_evidence payload: how did this request reach the server?

The same tool can be called on every path to this server, so the answers can be compared: straight from the
internet, through a gateway, or from inside a private network.
It reports header NAMES for anything proxy-like and never echoes tokens, cookies or API keys.
"""

from __future__ import annotations

import ipaddress
import os
import platform
import re
import socket
from datetime import UTC, datetime
from typing import Any

from starlette.requests import Request

from . import __version__
from .identity import REQUEST_ID_SCOPE_KEY, Caller
from .middleware import ClientRegistry, client_key, is_cowork
from .settings import Settings

# Header NAMES (lower-case) that suggest a proxy, load balancer or gateway handled the request.
_PROXY_NAMES = frozenset(
    {
        "forwarded",
        "via",
        "x-real-ip",
        "x-original-forwarded-for",
        "x-request-id",
        "client-ip",
        "x-client-ip",
        "x-azure-ref",
        "x-azure-clientip",
        "x-azure-fdid",
        "x-azure-socketip",
    }
)
_PROXY_PREFIXES = (
    "x-forwarded-",
    "x-envoy-",
    "x-azure-",
    "x-ms-",
    "x-arr-",
    "x-appgw-",
    "x-a365-",
    "x-agent365-",
    "x-gateway-",
)
# Correlation ids: identifiers rather than secrets, so their values are echoed.
_CORRELATION_HEADERS = ("traceparent", "x-ms-client-request-id", "x-ms-correlation-id", "x-request-id")
_CONTAINER_ENV = ("CONTAINER_APP_NAME", "CONTAINER_APP_REVISION", "CONTAINER_APP_REPLICA_NAME")
_UNSAFE = re.compile(r"[^A-Za-z0-9 _\-.:;,=/()+]")


def _clean(value: str, limit: int = 200) -> str:
    """Strip anything unusual from caller-controlled strings before they reach the model."""
    return _UNSAFE.sub("?", value)[:limit]


# RFC 6598 shared address space: not routable on the internet, and what in-platform proxies such as the
# Container Apps ingress usually show as the connecting address.
_SHARED_ADDRESS_SPACE = ipaddress.ip_network("100.64.0.0/10")


def _ip_info(value: str) -> dict[str, Any]:
    """`private` means "not routable on the public internet"; `scope` says why."""
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return {"address": "<unparseable>", "private": None, "scope": None}
    if address.is_global:
        scope = "public"
    elif address.is_loopback:
        scope = "loopback"
    elif address.is_link_local:
        scope = "link-local"
    elif address in _SHARED_ADDRESS_SPACE:
        scope = "shared"
    elif address.is_private:
        scope = "private"
    else:
        scope = "reserved"
    return {"address": str(address), "private": not address.is_global, "scope": scope}


def build_evidence(
    *,
    settings: Settings,
    request: Request | None,
    caller: Caller,
    clients: ClientRegistry,
    session: Any = None,
) -> dict[str, Any]:
    headers = request.headers if request is not None else {}
    scope = request.scope if request is not None else {}
    user_agent = _clean(headers.get("user-agent", ""))

    mcp_client: dict[str, str] | None = None
    mcp_client_source: str | None = None
    params = getattr(session, "client_params", None)
    info = getattr(params, "clientInfo", None)
    if info is not None:
        mcp_client = {"name": _clean(str(info.name), 80), "version": _clean(str(info.version), 40)}
        mcp_client_source = "session"
    elif request is not None:
        cached = clients.lookup(client_key(scope, caller))
        if cached is not None:
            mcp_client, mcp_client_source = cached, "initialize (cached for this user-agent/peer)"

    names = sorted({name.lower() for name in headers})
    proxy_headers = [n for n in names if n in _PROXY_NAMES or n.startswith(_PROXY_PREFIXES)]
    forwarded_for = [p.strip() for p in headers.get("x-forwarded-for", "").split(",") if p.strip()][:10]
    peer = scope.get("client")

    return {
        "request_id": scope.get(REQUEST_ID_SCOPE_KEY),
        "time_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "server": {
            "name": settings.display_name,
            "version": __version__,
            "hostname": socket.gethostname(),
            "python": platform.python_version(),
            "auth_mode": settings.auth_mode,
            "stateless_http": settings.stateless_http,
            "container_app": {k: os.environ[k] for k in _CONTAINER_ENV if os.environ.get(k)},
            "region": os.environ.get("CONTOSO_REGION") or os.environ.get("REGION_NAME"),
        },
        "auth": {
            "authenticated": caller.authenticated,
            "method": caller.method,
            "tenant_id": caller.tenant_id,
            "oid_hash": caller.oid_hash,
            "upn": caller.upn,
            "app_id": caller.app_id,
            "scopes": list(caller.scopes),
            "roles": list(caller.roles),
            "authorization_header_present": bool(headers.get("authorization")),
        },
        "client": {
            "user_agent": user_agent,
            "is_copilot_cowork": is_cowork(user_agent, (mcp_client or {}).get("name", "")),
            "mcp_client_info": mcp_client,
            "mcp_client_info_source": mcp_client_source,
            "mcp_protocol_version_header": _clean(headers.get("mcp-protocol-version", ""), 20) or None,
            "mcp_session_id_present": bool(headers.get("mcp-session-id")),
        },
        "network": {
            "transport": "http" if request is not None else "stdio",
            "peer": _ip_info(peer[0]) if peer else None,
            "x_forwarded_for": [_ip_info(p) for p in forwarded_for],
            "x_forwarded_proto": _clean(headers.get("x-forwarded-proto", ""), 20) or None,
            "host_header": _clean(headers.get("host", ""), 120) or None,
            "scheme_seen_by_server": scope.get("scheme"),
            "proxy_or_gateway_header_names": proxy_headers,
            "correlation": {n: _clean(headers[n], 128) for n in _CORRELATION_HEADERS if headers.get(n)},
        },
        "notes": [
            "Header values other than correlation ids are never returned; tokens, cookies and API keys are not echoed.",
            "In stateless HTTP mode clientInfo is only sent on initialize; it is attributed from a short-lived cache.",
        ],
    }
