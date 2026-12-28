"""Adds this server's side of each request to a distributed trace: where it came from, and every header as it arrived.

Off unless OTEL_EXPORTER_OTLP_TRACES_ENDPOINT is set, and it needs the `tracing` extra. A gateway passes on a
`traceparent` header, so its own record of a call and this one share a trace id and can be read side by side. The
attribute names are OpenTelemetry's own for HTTP. Anything that could be used to sign in is hidden before it leaves the
process, and what people send or get back is never recorded.
"""

from __future__ import annotations

import os
import re
import time
from typing import Any

from . import __version__
from .identity import CALLER_SCOPE_KEY, Caller

_SECRET = re.compile(
    r"authorization$|cookie|api-?key|(subscription|functions)-key|token|secret|password|session-id", re.I
)
_SCHEME = re.compile(r"^(Bearer|Basic|ApiKey|DPoP)\s", re.I)
_MAX_VALUE = 1000


def shown(name: str, value: str) -> str:
    """A header's value, or only its kind and length when it could be used to sign in."""
    if not _SECRET.search(name):
        return value[:_MAX_VALUE]
    scheme = _SCHEME.match(value)
    return f"{scheme[0] if scheme else ''}({len(value)} characters, hidden)"


def _headers(kind: str, raw: list[tuple[bytes, bytes]]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for key, value in raw:
        name = key.decode("latin-1").lower()
        found.setdefault(f"http.{kind}.header.{name}", []).append(shown(name, value.decode("latin-1")))
    return found


def describe(scope: dict, status: int, response: list[tuple[bytes, bytes]], rpc: dict[str, Any]) -> dict[str, Any]:
    """What this server knows about one request, under OpenTelemetry's names."""
    request = _headers("request", scope.get("headers", []))

    def header(name: str) -> str:
        return (request.get(f"http.request.header.{name}") or [""])[-1]

    caller = scope.get(CALLER_SCOPE_KEY)
    caller = caller if isinstance(caller, Caller) else None
    peer = scope.get("client")
    attributes = {
        "http.request.method": scope["method"],
        "url.scheme": header("x-forwarded-proto") or scope.get("scheme"),
        "url.path": f"{scope.get('root_path', '')}{scope['path']}",
        "server.address": header("host").rsplit(":", 1)[0],
        "network.protocol.version": scope.get("http_version"),
        "network.peer.address": peer[0] if peer else None,
        # The last entry is the one that the ingress added itself. A caller can make up the ones before it.
        "client.address": header("x-forwarded-for").split(",")[-1].strip() or (peer[0] if peer else None),
        "http.response.status_code": status,
        "mcp.method.name": next(iter(rpc.get("mcp_methods") or []), None),
        "gen_ai.tool.name": next(iter(rpc.get("mcp_tools") or []), None),
        "enduser.id": caller.oid if caller else None,
        "enduser.scope": " ".join(caller.scopes) if caller else None,
        "oauth.client_id": caller.app_id if caller else None,
        **request,
        **_headers("response", response),
    }
    return {name: value for name, value in attributes.items() if value not in (None, "")}


class Tracing:
    """Sends one server span per request, a second or so after the answer went out."""

    def __init__(self, exporter: Any, name: str) -> None:
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
        from opentelemetry.sdk.trace.sampling import ALWAYS_ON

        self._provider = TracerProvider(
            # By default a caller can ask not to be recorded, and Power Platform does so for every call that it makes.
            sampler=ALWAYS_ON,
            resource=Resource.create({"service.name": name, "service.version": __version__}),
        )
        self._provider.add_span_processor(BatchSpanProcessor(exporter, schedule_delay_millis=1000))
        self._tracer = self._provider.get_tracer("contoso", __version__)

    def record(self, scope: dict, started: int, attributes: dict[str, Any]) -> None:
        from opentelemetry.trace import SpanKind
        from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

        parent = "".join(attributes.get("http.request.header.traceparent", []))
        self._tracer.start_span(
            f"{scope['method']} {attributes['url.path']}",
            context=TraceContextTextMapPropagator().extract({"traceparent": parent}),
            kind=SpanKind.SERVER,
            attributes=attributes,
            start_time=started,
        ).end()

    def flush(self) -> None:
        self._provider.force_flush()


def start(name: str) -> Tracing | None:
    """Reads OpenTelemetry's standard setting. In Azure, the container's own identity signs what is sent."""
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "").strip()
    if not endpoint:
        return None
    import requests
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    session = requests.Session()
    if os.environ.get("IDENTITY_ENDPOINT"):
        session.auth = _ManagedIdentity("https://monitor.azure.com")
    return Tracing(OTLPSpanExporter(endpoint=endpoint, session=session), name)


class _ManagedIdentity:
    """Puts a token for the container's managed identity on each request, and renews it before it ends."""

    def __init__(self, resource: str) -> None:
        self._resource = resource
        self._token = ""
        self._until = 0.0

    def __call__(self, request: Any) -> Any:
        if time.time() > self._until - 300:
            self._renew()
        request.headers["Authorization"] = f"Bearer {self._token}"
        return request

    def _renew(self) -> None:
        import requests

        query = {"resource": self._resource, "api-version": "2019-08-01"}
        if os.environ.get("AZURE_CLIENT_ID"):
            query["client_id"] = os.environ["AZURE_CLIENT_ID"]
        headers = {"X-IDENTITY-HEADER": os.environ.get("IDENTITY_HEADER", "")}
        answer = requests.get(os.environ["IDENTITY_ENDPOINT"], params=query, headers=headers, timeout=10)
        answer.raise_for_status()
        body = answer.json()
        self._token, self._until = body["access_token"], float(body["expires_on"])
