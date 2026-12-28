"""get_connection_evidence describes the path that a call took, and never leaks secrets."""

from __future__ import annotations

import json

TRACEPARENT = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"


def test_evidence_never_echoes_secrets(client):
    secrets = {
        "authorization": "Bearer top-secret-token-777",
        "cookie": "session=hunter2-cookie",
        "x-api-key": "key-abc-12345",
    }
    result = client.call("get_connection_evidence", headers=secrets)
    text = json.dumps(result)
    for value in ("top-secret-token-777", "hunter2-cookie", "key-abc-12345"):
        assert value not in text
    evidence = result["structuredContent"]
    assert evidence["auth"]["authorization_header_present"] is True
    assert evidence["auth"]["authenticated"] is False  # AUTH_MODE=none does not validate tokens


def test_gateway_and_proxy_headers_are_reported_by_name_only(client):
    headers = {
        "x-ms-gateway-trace": "gateway-secret-value-1",
        "x-azure-ref": "azure-ref-value-2",
        "x-forwarded-for": "8.8.8.8, 10.0.0.4",
        "x-forwarded-proto": "https",
        "traceparent": TRACEPARENT,
        "x-ms-client-request-id": "client-req-42",
        "x-custom-private": "hidden-value-3",
    }
    evidence = client.data("get_connection_evidence", headers=headers)
    network = evidence["network"]
    names = network["proxy_or_gateway_header_names"]
    assert {
        "x-ms-gateway-trace",
        "x-azure-ref",
        "x-forwarded-for",
        "x-forwarded-proto",
        "x-ms-client-request-id",
    } <= set(names)
    assert "x-custom-private" not in names
    text = json.dumps(evidence)
    for value in ("gateway-secret-value-1", "azure-ref-value-2", "hidden-value-3"):
        assert value not in text
    assert network["correlation"]["traceparent"] == TRACEPARENT
    assert network["correlation"]["x-ms-client-request-id"] == "client-req-42"
    assert [hop["address"] for hop in network["x_forwarded_for"]] == ["8.8.8.8", "10.0.0.4"]
    assert [hop["private"] for hop in network["x_forwarded_for"]] == [False, True]
    assert network["x_forwarded_proto"] == "https"


def test_address_scope_tells_public_private_and_platform_ranges_apart(client):
    # 100.100.0.109 is what the Container Apps ingress showed as the connecting address on Azure (2026-10-17).
    headers = {"x-forwarded-for": "8.8.8.8, 10.0.0.4, 100.100.0.109, 127.0.0.1, 169.254.1.1, not-an-ip"}
    hops = client.data("get_connection_evidence", headers=headers)["network"]["x_forwarded_for"]
    assert [hop["scope"] for hop in hops] == ["public", "private", "shared", "loopback", "link-local", None]
    assert [hop["private"] for hop in hops] == [False, True, True, True, True, None]


def test_copilot_cowork_is_recognised_from_the_user_agent(client):
    for agent, expected in {
        "copilot-cowork/1.0": True,
        "Copilot-Cowork/2.3 (build 9)": True,
        "curl/8.5.0": False,
        "": False,
    }.items():
        evidence = client.data("get_connection_evidence", headers={"user-agent": agent})
        assert evidence["client"]["is_copilot_cowork"] is expected, agent


def test_client_info_from_initialize_is_attributed_later(client):
    headers = {"user-agent": "copilot-cowork/1.0"}
    before = client.data("get_connection_evidence", headers=headers)
    assert before["client"]["mcp_client_info"] is None
    client.rpc(
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "copilot-cowork", "version": "1.0"},
        },
        headers=headers,
    )
    after = client.data("get_connection_evidence", headers=headers)
    assert after["client"]["mcp_client_info"] == {"name": "copilot-cowork", "version": "1.0"}
    assert "initialize" in after["client"]["mcp_client_info_source"]
    # A different user agent is not attributed to that client.
    other = client.data("get_connection_evidence", headers={"user-agent": "something-else/1"})
    assert other["client"]["mcp_client_info"] is None


def test_server_facts_and_shape(client):
    evidence = client.data("get_connection_evidence")
    assert set(evidence) == {"request_id", "time_utc", "server", "auth", "client", "network", "notes"}
    assert evidence["server"]["name"] == "Contoso HR and CRM" and evidence["server"]["auth_mode"] == "none"
    assert evidence["server"]["stateless_http"] is True
    assert evidence["network"]["transport"] == "http"
    assert evidence["request_id"]


def test_caller_controlled_strings_are_sanitised(client):
    evidence = client.data("get_connection_evidence", headers={"user-agent": 'evil"<script>{x}</script>'})
    agent = evidence["client"]["user_agent"]
    assert "<" not in agent and '"' not in agent and "{" not in agent
