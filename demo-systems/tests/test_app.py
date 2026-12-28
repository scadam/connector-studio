"""HTTP plumbing: health, trailing slash, CORS and the structured request log."""

from __future__ import annotations

import json

from structlog.testing import capture_logs

TRACEPARENT = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"


def request_entries(logs: list[dict]) -> list[dict]:
    return [entry for entry in logs if entry["event"] == "request"]


def test_healthz(client):
    body = client.http.get("/healthz").json()
    assert body["status"] == "ok" and body["name"] == "Contoso HR and CRM"


def test_root_describes_the_server(client):
    body = client.http.get("/").json()
    assert body["mcp"] == "/mcp" and body["auth_mode"] == "none"


def test_trailing_slash_is_served_without_redirect(client):
    payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    response = client.http.post("/mcp/", json=payload, headers=client.headers, follow_redirects=False)
    assert response.status_code == 200
    assert response.json()["result"]["tools"]


def test_cors_exposes_the_mcp_headers(client):
    response = client.post("tools/list", headers={"origin": "https://host.example"})
    exposed = response.headers["access-control-expose-headers"].lower()
    assert "mcp-session-id" in exposed and "mcp-protocol-version" in exposed


def test_standalone_event_stream_is_refused_when_stateless(client):
    # Nothing is ever pushed, so a held-open GET stream would only tie up gateways and ingress.
    response = client.http.get("/mcp", headers={"accept": "text/event-stream"})
    assert response.status_code == 405 and "POST" in response.headers["allow"]
    assert client.http.delete("/mcp", headers=client.headers).status_code == 405


def test_get_without_a_token_is_401_before_405(make_client, entra_env):
    client = make_client(entra_env.settings, validator=entra_env.validator)
    assert client.http.get("/mcp", headers={"accept": "text/event-stream"}).status_code == 401


def test_request_log_records_client_identity_but_no_secrets(client):
    headers = {
        "user-agent": "copilot-cowork/1.0",
        "authorization": "Bearer log-secret-token",
        "traceparent": TRACEPARENT,
        "x-ms-client-request-id": "req-1",
    }
    with capture_logs() as logs:
        client.call("get_leave_balance", headers=headers)
    (entry,) = request_entries(logs)
    assert entry["path"] == "/mcp" and entry["status"] == 200 and entry["method"] == "POST"
    assert entry["copilot_cowork"] is True
    assert entry["mcp_methods"] == ["tools/call"] and entry["mcp_tools"] == ["get_leave_balance"]
    assert entry["traceparent"] == TRACEPARENT and entry["client_request_id"] == "req-1"
    assert entry["request_id"] and entry["duration_ms"] >= 0
    assert "log-secret-token" not in json.dumps(entry, default=str)


def test_initialize_log_carries_client_info(client):
    params = {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "copilot-cowork", "version": "1.0"},
    }
    with capture_logs() as logs:
        client.rpc("initialize", params)
    (entry,) = request_entries(logs)
    assert entry["mcp_client"] == {"name": "copilot-cowork", "version": "1.0"}
    assert entry["copilot_cowork"] is True


def test_log_records_the_validated_identity(make_client, entra_env):
    client = make_client(entra_env.settings, validator=entra_env.validator)
    headers = {"authorization": f"Bearer {entra_env.token()}"}
    with capture_logs() as logs:
        client.call("get_leave_balance", headers=headers)
    (entry,) = request_entries(logs)
    assert entry["authenticated"] is True and entry["auth_mode"] == "entra"
    assert entry["tenant_id"] == "11111111-1111-1111-1111-111111111111"
    assert entry["oid"] == "aaaaaaaa-0000-0000-0000-000000000001"
    assert entry["app_id"] == "33333333-3333-3333-3333-333333333333"


def test_rejected_requests_are_logged_too(make_client, entra_env):
    client = make_client(entra_env.settings, validator=entra_env.validator)
    with capture_logs() as logs:
        client.post("tools/list")
    (entry,) = request_entries(logs)
    assert entry["status"] == 401 and entry["authenticated"] is False


def test_health_checks_are_not_logged(client):
    with capture_logs() as logs:
        client.http.get("/healthz")
    assert request_entries(logs) == []
