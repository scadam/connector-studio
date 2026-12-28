"""MCP Apps (interactive widgets) served as ui:// resources.

Cowork calls resources/read for a widget tool's `_meta.ui.resourceUri` and reads ONLY the
`text` field of the returned content, so the HTML is returned inline (a base64 `blob` would be
ignored). The pages are fully self-contained: bridge script and styles are inlined at load time.
"""

from importlib import resources

from fastmcp import FastMCP
from fastmcp.resources import TextResource
from mcp import types

# The exact MIME type Cowork requires for an MCP App.
MIME_TYPE = "text/html;profile=mcp-app"

LEAVE_BOOKING_URI = "ui://contoso/leave-booking.html"
ACCOUNT_PIPELINE_URI = "ui://contoso/account-pipeline.html"

_WIDGETS = (
    (
        "leave-booking",
        LEAVE_BOOKING_URI,
        "leave_booking.html",
        "Interactive leave booking form: balance, date pickers and Submit (calls the book_leave tool).",
    ),
    (
        "account-pipeline",
        ACCOUNT_PIPELINE_URI,
        "account_pipeline.html",
        "Read-only account pipeline list with a refresh button that calls an app-only tool.",
    ),
)

# The widgets load nothing from the network, so every CSP domain list is empty.
_RESOURCE_META = {"ui": {"csp": {"connectDomains": [], "resourceDomains": [], "frameDomains": []}}}


def _asset(name: str) -> str:
    return (resources.files("contoso") / "widgets" / name).read_text(encoding="utf-8")


def load_widget_html(filename: str) -> str:
    html = _asset(filename)
    return html.replace("/*__BASE_CSS__*/", _asset("base.css")).replace("/*__BRIDGE__*/", _asset("bridge.js"))


def _attach_meta_to_reads(mcp: FastMCP, meta_by_uri: dict[str, dict]) -> None:
    """Return `_meta.ui` on resources/read results as well as resources/list.

    Cowork reads csp and permissions from `contents[]._meta.ui` of the resources/read response, but FastMCP
    2.14 only publishes resource meta on resources/list. Wrapping the low-level handler closes the gap.
    """
    handlers = mcp._mcp_server.request_handlers
    original = handlers[types.ReadResourceRequest]

    async def read_with_meta(request: types.ReadResourceRequest) -> types.ServerResult:
        result = await original(request)
        meta = meta_by_uri.get(str(request.params.uri))
        if meta:
            for content in result.root.contents:
                content.meta = meta
        return result

    handlers[types.ReadResourceRequest] = read_with_meta


def register_widgets(mcp: FastMCP) -> None:
    for name, uri, filename, description in _WIDGETS:
        mcp.add_resource(
            TextResource(
                uri=uri,
                name=name,
                description=description,
                mime_type=MIME_TYPE,
                text=load_widget_html(filename),
                meta=_RESOURCE_META,
            )
        )
    _attach_meta_to_reads(mcp, {uri: _RESOURCE_META for _, uri, _, _ in _WIDGETS})
