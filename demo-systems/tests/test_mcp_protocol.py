"""MCP protocol surface: initialize, tools/list quality and MCP Apps declarations."""

from __future__ import annotations

from contoso.settings import Settings

EXPECTED_TOOLS = {
    "get_leave_balance",
    "open_leave_booking",
    "book_leave",
    "list_my_cases",
    "create_case",
    "get_account_summary",
    "open_account_pipeline",
    "refresh_pipeline",
    "get_connection_evidence",
}
WRITE_TOOLS = {"book_leave", "create_case"}
INITIALIZE = {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "pytest", "version": "1"}}


def test_initialize(client):
    result = client.rpc("initialize", INITIALIZE)
    assert result["serverInfo"] == {"name": "Contoso HR and CRM", "version": "0.1.0"}
    assert {"tools", "resources"} <= set(result["capabilities"])
    assert result["instructions"]


def test_the_server_introduces_itself_by_its_display_name(make_client):
    name = "Contoso HR and CRM (private network)"
    client = make_client(Settings(display_name=name))
    result = client.rpc("initialize", INITIALIZE)
    assert result["serverInfo"]["name"] == name
    assert result["instructions"].startswith(f"{name} is a mock")
    assert client.data("get_connection_evidence")["server"]["name"] == name


def test_tools_list_works_without_initialize(client):
    # Stateless HTTP: every request stands alone, which is what lets the server scale out.
    assert {t["name"] for t in client.rpc("tools/list")["tools"]} == EXPECTED_TOOLS


def test_every_tool_is_well_described(client):
    for tool in client.rpc("tools/list")["tools"]:
        name = tool["name"]
        assert len(tool["description"]) >= 40, name
        assert tool["inputSchema"]["type"] == "object", name
        for prop, schema in tool["inputSchema"].get("properties", {}).items():
            assert schema.get("description"), f"{name}.{prop} has no description"
        annotations = tool["annotations"]
        assert annotations["title"], name
        for hint in ("readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"):
            assert isinstance(annotations[hint], bool), f"{name}.{hint}"


def test_only_write_tools_are_not_read_only(client):
    tools = {t["name"]: t for t in client.rpc("tools/list")["tools"]}
    for name, tool in tools.items():
        assert tool["annotations"]["readOnlyHint"] is (name not in WRITE_TOOLS), name
        assert tool["annotations"]["destructiveHint"] is False, name


def test_widget_tools_declare_a_valid_resource_uri(client):
    tools = {t["name"]: t for t in client.rpc("tools/list")["tools"]}
    expected = {
        "open_leave_booking": "ui://contoso/leave-booking.html",
        "open_account_pipeline": "ui://contoso/account-pipeline.html",
    }
    for name, uri in expected.items():
        declared = tools[name]["_meta"]["ui"]["resourceUri"]
        assert declared == uri
        assert declared.startswith("ui://") and len(declared) <= 1024


def test_refresh_pipeline_is_app_only(client):
    tools = {t["name"]: t for t in client.rpc("tools/list")["tools"]}
    assert tools["refresh_pipeline"]["_meta"]["ui"]["visibility"] == ["app"]
    assert "visibility" not in tools["open_account_pipeline"]["_meta"]["ui"]
    for name, tool in tools.items():
        if name not in {"open_leave_booking", "open_account_pipeline", "refresh_pipeline"}:
            assert "ui" not in (tool.get("_meta") or {}), name
