"""The server's side of a trace: joined to the caller's, complete, and without anything secret."""

from __future__ import annotations

import pytest
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from contoso import tracing

TRACE, CALLER_SPAN = "5b47593c72e706c3b2e6c0e98d30077c", "a3dfa6527b0342a2"


@pytest.fixture
def traced(entra_env, make_client):
    exporter = InMemorySpanExporter()
    trace = tracing.Tracing(exporter, "Contoso HR and CRM")
    client = make_client(entra_env.settings, validator=entra_env.validator, tracing=trace)

    def spans():
        trace.flush()
        return exporter.get_finished_spans()

    return client, spans


def test_a_request_joins_the_gateways_trace_with_every_header_but_no_secret(traced, entra_env):
    client, spans = traced
    token = entra_env.token()
    client.call(
        "get_leave_balance",
        headers={
            "authorization": f"Bearer {token}",
            "traceparent": f"00-{TRACE}-{CALLER_SPAN}-01",
            "x-forwarded-for": "203.0.113.9, 10.50.2.122",
            "x-api-key": "k-12345",
        },
    )
    (span,) = spans()
    seen = dict(span.attributes)
    assert (f"{span.context.trace_id:032x}", f"{span.parent.span_id:016x}") == (TRACE, CALLER_SPAN)
    assert span.resource.attributes["service.name"] == "Contoso HR and CRM"
    assert seen["client.address"] == "10.50.2.122"  # not the first one, which a caller can make up
    assert (seen["mcp.method.name"], seen["gen_ai.tool.name"]) == ("tools/call", "get_leave_balance")
    assert (seen["enduser.id"], seen["enduser.scope"]) == ("aaaaaaaa-0000-0000-0000-000000000001", "Tools.Access")
    assert seen["http.response.status_code"] == 200
    assert seen["http.request.header.x-forwarded-for"] == ("203.0.113.9, 10.50.2.122",)
    assert seen["http.request.header.authorization"] == (f"Bearer ({len(token) + 7} characters, hidden)",)
    assert "http.response.header.content-type" in seen
    assert token not in str(seen) and "k-12345" not in str(seen)


def test_a_call_is_recorded_even_when_the_caller_asks_not_to(traced, entra_env):
    client, spans = traced
    headers = {"authorization": f"Bearer {entra_env.token()}", "traceparent": f"00-{TRACE}-{CALLER_SPAN}-00"}
    client.call("get_leave_balance", headers=headers)
    assert [f"{span.context.trace_id:032x}" for span in spans()] == [TRACE]


def test_refused_requests_stay_out_of_the_trace(traced):
    client, spans = traced
    assert client.post("tools/list").status_code == 401
    assert spans() == ()


def test_tracing_is_off_until_a_collector_is_set(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", raising=False)
    assert tracing.start("x") is None
