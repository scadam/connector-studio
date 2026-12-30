"""Small ASGI middlewares: trailing-slash tolerance, per-request logging and client tracking."""

from __future__ import annotations

import json
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

from starlette.responses import JSONResponse

from .identity import CALLER_SCOPE_KEY, REQUEST_ID_SCOPE_KEY, Caller
from .logging import get_logger
from .purview import Purview
from .tracing import Tracing, describe

LOGGER = get_logger("contoso.request")
MAX_PEEK_BYTES = 256 * 1024


def header(scope: dict, name: str) -> str:
    """One request header (case-insensitive) from an ASGI scope, or an empty string."""
    target = name.lower().encode("latin-1")
    for key, value in scope.get("headers", []):
        if key == target:
            return value.decode("latin-1")
    return ""


def is_cowork(user_agent: str, client_name: str = "") -> bool:
    """Copilot Cowork sends `User-Agent: copilot-cowork/1.0` and clientInfo.name `copilot-cowork`."""
    return user_agent.lower().startswith("copilot-cowork") or client_name.lower().startswith("copilot-cowork")


def client_key(scope: dict, caller: Caller) -> str:
    forwarded = header(scope, "x-forwarded-for").split(",")[0].strip()
    client = scope.get("client")
    peer = forwarded or (client[0] if client else "")
    return f"{header(scope, 'user-agent')}|{peer}|{caller.user_key}"


class ClientRegistry:
    """Remembers MCP clientInfo seen on `initialize`.

    In stateless HTTP mode only the initialize request carries clientInfo. Remembering it
    for a while lets later requests (for example get_connection_evidence) be attributed.
    """

    def __init__(self, max_entries: int = 256, ttl_seconds: float = 3600, clock: Callable[[], float] = time.monotonic):
        self._entries: OrderedDict[str, tuple[float, dict[str, str]]] = OrderedDict()
        self._max = max_entries
        self._ttl = ttl_seconds
        self._clock = clock

    def remember(self, key: str, info: dict[str, str]) -> None:
        self._entries[key] = (self._clock(), info)
        self._entries.move_to_end(key)
        while len(self._entries) > self._max:
            self._entries.popitem(last=False)

    def lookup(self, key: str) -> dict[str, str] | None:
        entry = self._entries.get(key)
        if entry is None:
            return None
        stamp, info = entry
        if self._clock() - stamp > self._ttl:
            del self._entries[key]
            return None
        return info


class TrailingSlashMiddleware:
    """Accept /mcp/ without Starlette's redirect.

    Some connector clients probe the URL with a trailing slash. Starlette's redirect can
    emit an http:// Location behind TLS-terminating ingress, which strict HTTPS clients
    treat as unreachable. Rewriting the path in-process keeps both forms equivalent.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] == "http" and scope.get("path") == "/mcp/":
            scope = dict(scope)
            scope["path"] = "/mcp"
            if scope.get("raw_path", b"") == b"/mcp/":
                scope["raw_path"] = b"/mcp"
        await self.app(scope, receive, send)


class StatelessGetMiddleware:
    """Refuse the optional GET /mcp event stream.

    A stateless server never pushes anything, but the SDK would still hold each GET open forever. The Streamable
    HTTP spec allows answering 405 to say "no stream here", which keeps idle connections off gateways and ingress.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] == "http" and scope["method"] == "GET" and scope["path"] == "/mcp":
            body = {"error": "method_not_allowed", "error_description": "This server is stateless: use POST."}
            await JSONResponse(body, status_code=405, headers={"Allow": "POST, OPTIONS"})(scope, receive, send)
            return
        await self.app(scope, receive, send)


async def _buffer_body(receive: Any) -> tuple[Any, bytes]:
    """Read the request body so it can be inspected, then replay it unchanged to the app."""
    pending: list[dict] = []
    total, complete = 0, False
    while True:
        message = await receive()
        pending.append(message)
        if message["type"] != "http.request":
            break
        total += len(message.get("body", b""))
        if not message.get("more_body", False):
            complete = True
            break
        if total > MAX_PEEK_BYTES:
            break
    body = b"".join(m.get("body", b"") for m in pending) if complete else b""
    queue = list(pending)

    async def replay() -> dict:
        if queue:
            return queue.pop(0)
        return await receive()

    return replay, body


def _summarise_rpc(body: bytes) -> dict[str, Any]:
    """Extract only non-sensitive routing facts from a JSON-RPC POST body."""
    try:
        payload = json.loads(body)
    except ValueError:
        return {}
    methods: list[str] = []
    tools: list[str] = []
    client: dict[str, str] | None = None
    for item in payload if isinstance(payload, list) else [payload]:
        if not isinstance(item, dict):
            continue
        method = item.get("method")
        params = item.get("params") if isinstance(item.get("params"), dict) else {}
        if isinstance(method, str):
            methods.append(method[:64])
        if method == "tools/call" and isinstance(params.get("name"), str):
            tools.append(params["name"][:64])
        info = params.get("clientInfo") if method == "initialize" else None
        if isinstance(info, dict):
            client = {"name": str(info.get("name", ""))[:80], "version": str(info.get("version", ""))[:40]}
    return {"mcp_methods": methods, "mcp_tools": tools, "client_info": client}


class RequestLogMiddleware:
    """One structured log line per request: client identity and correlation ids, never secrets.

    With tracing on, each accepted request also adds this server's side to the caller's trace. With reports to Purview
    on, each tool that ran is reported there. `writes` are the tools that change something.
    """

    def __init__(
        self,
        app: Any,
        clients: ClientRegistry,
        auth_mode: str,
        tracing: Tracing | None = None,
        purview: Purview | None = None,
        name: str = "",
        writes: frozenset[str] = frozenset(),
    ) -> None:
        self.app = app
        self.clients = clients
        self.auth_mode = auth_mode
        self.tracing = tracing
        self.purview = purview
        self.name = name
        self.writes = writes

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http" or scope["path"] == "/healthz":
            await self.app(scope, receive, send)
            return

        started, began = time.perf_counter(), time.time_ns()
        scope[REQUEST_ID_SCOPE_KEY] = uuid.uuid4().hex[:16]
        rpc: dict[str, Any] = {}
        if scope["method"] == "POST" and scope["path"] == "/mcp":
            receive, body = await _buffer_body(receive)
            rpc = _summarise_rpc(body)

        status = 500
        answered: list[tuple[bytes, bytes]] = []

        async def send_wrapper(message: dict) -> None:
            nonlocal status, answered
            if message["type"] == "http.response.start":
                status, answered = message["status"], list(message.get("headers", []))
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            self._log(scope, status, started, rpc)
            # Refused requests stay out of the trace, so strangers can't fill it.
            caller = scope.get(CALLER_SCOPE_KEY)
            if isinstance(caller, Caller) and (self.tracing or self.purview):
                seen = describe(scope, status, answered, rpc)
                if self.tracing:
                    self.tracing.record(scope, began, seen)
                if self.purview:
                    changes = seen.get("gen_ai.tool.name") in self.writes
                    self.purview.record(caller=caller, system=self.name, seen=seen, ok=status < 400, changes=changes)

    def _log(self, scope: dict, status: int, started: float, rpc: dict[str, Any]) -> None:
        caller = scope.get(CALLER_SCOPE_KEY)
        client = rpc.get("client_info")
        if client is None and isinstance(caller, Caller):
            client = self.clients.lookup(client_key(scope, caller))
        elif client is not None and isinstance(caller, Caller):
            self.clients.remember(client_key(scope, caller), client)
        user_agent = header(scope, "user-agent")[:200]
        peer = scope.get("client")
        LOGGER.info(
            "request",
            request_id=scope[REQUEST_ID_SCOPE_KEY],
            method=scope["method"],
            path=f"{scope.get('root_path', '')}{scope['path']}",
            status=status,
            duration_ms=round((time.perf_counter() - started) * 1000, 1),
            user_agent=user_agent,
            copilot_cowork=is_cowork(user_agent, (client or {}).get("name", "")),
            mcp_methods=rpc.get("mcp_methods"),
            mcp_tools=rpc.get("mcp_tools"),
            mcp_client=client,
            auth_mode=self.auth_mode,
            authenticated=bool(caller.authenticated) if isinstance(caller, Caller) else False,
            tenant_id=caller.tenant_id if isinstance(caller, Caller) else None,
            oid=caller.oid if isinstance(caller, Caller) else None,
            app_id=caller.app_id if isinstance(caller, Caller) else None,
            traceparent=header(scope, "traceparent")[:100] or None,
            client_request_id=header(scope, "x-ms-client-request-id")[:100] or None,
            forwarded_for=header(scope, "x-forwarded-for")[:200] or None,
            peer=peer[0] if peer else None,
        )
