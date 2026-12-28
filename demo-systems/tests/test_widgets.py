"""MCP Apps: widget resources must be Cowork-compatible and self-contained."""

from __future__ import annotations

import json
import re
import shutil
import subprocess

import pytest

WIDGET_URIS = ["ui://contoso/leave-booking.html", "ui://contoso/account-pipeline.html"]
MCP_APP_MIME = "text/html;profile=mcp-app"


def read(client, uri: str) -> dict:
    return client.rpc("resources/read", {"uri": uri})["contents"][0]


def test_resources_list_contains_both_widgets(client):
    listed = {r["uri"]: r for r in client.rpc("resources/list")["resources"]}
    for uri in WIDGET_URIS:
        assert listed[uri]["mimeType"] == MCP_APP_MIME
        assert listed[uri]["_meta"]["ui"]["csp"] == {"connectDomains": [], "resourceDomains": [], "frameDomains": []}


@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_widget_resource_contract(client, uri):
    content = read(client, uri)
    assert content["mimeType"] == MCP_APP_MIME  # exactly, including the profile parameter
    assert "blob" not in content  # Cowork reads `text` only
    html = content["text"]
    assert html.lstrip().lower().startswith("<!doctype html")
    assert "__BRIDGE__" not in html and "__BASE_CSS__" not in html  # placeholders were inlined
    assert len(html.encode("utf-8")) < 64 * 1024


@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_read_result_carries_the_ui_meta(client, uri):
    # Cowork reads csp and permissions from resources/read contents[]._meta.ui, not only from resources/list.
    assert read(client, uri)["_meta"]["ui"]["csp"] == {"connectDomains": [], "resourceDomains": [], "frameDomains": []}


@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_widget_is_self_contained(client, uri):
    html = read(client, uri)["text"]
    assert not re.findall(r"https?://", html), "widgets must not reference external URLs"
    assert not re.findall(r"<(?:script|link|img|iframe)[^>]+(?:src|href)=", html), "no external subresources"


@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_widget_does_not_rely_on_form_submission(client, uri):
    # The host's sandboxed iframe may not grant allow-forms (headless Edge blocks it), so no native <form>.
    assert "<form" not in read(client, uri)["text"].lower()


@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_widget_speaks_the_mcp_apps_handshake(client, uri):
    html = read(client, uri)["text"]
    for needle in (
        "ui/initialize",
        "ui/notifications/initialized",
        "ui/notifications/tool-result",
        "ui/notifications/host-context-changed",
        "ui/notifications/size-changed",
        "tools/call",
    ):
        assert needle in html, needle


def test_leave_booking_widget_submits_through_book_leave(client):
    html = read(client, WIDGET_URIS[0])["text"]
    assert 'callTool("book_leave"' in html


def test_pipeline_widget_refreshes_through_the_app_only_tool(client):
    html = read(client, WIDGET_URIS[1])["text"]
    assert 'callTool("refresh_pipeline"' in html


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
@pytest.mark.parametrize("uri", WIDGET_URIS)
def test_inline_scripts_parse(client, uri, tmp_path):
    html = read(client, uri)["text"]
    for index, script in enumerate(re.findall(r"<script>(.*?)</script>", html, flags=re.S)):
        path = tmp_path / f"script{index}.js"
        path.write_text(script, encoding="utf-8")
        result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
        assert result.returncode == 0, result.stderr


def test_widget_tool_result_fits_inline_limit(client):
    # Hosts inline tool results into the widget up to 64 KiB.
    for name in ("open_leave_booking", "open_account_pipeline"):
        assert len(json.dumps(client.call(name)).encode("utf-8")) < 64 * 1024
