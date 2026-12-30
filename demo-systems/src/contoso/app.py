"""Assemble the ASGI app: FastMCP at /mcp plus /healthz, / and OAuth protected-resource metadata."""

from __future__ import annotations

from fastmcp import FastMCP
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from . import __version__
from .auth import AuthMiddleware, EntraValidator, protected_resource_metadata, public_base_url
from .mcp_apps import register_widgets
from .middleware import (
    ClientRegistry,
    RequestLogMiddleware,
    StatelessGetMiddleware,
    TrailingSlashMiddleware,
)
from .purview import Purview
from .purview import start as start_purview
from .settings import Settings
from .store import DemoStore
from .tools import WRITES, register_tools
from .tracing import Tracing, start

INSTRUCTIONS = (
    "{name} is a mock employee self-service server (HR leave, compliance cases, CRM). All data is fictional. "
    "Prefer the widget tools (open_leave_booking, open_account_pipeline) when the user wants to act or browse: "
    "they render an interactive view in hosts that support MCP Apps. book_leave and create_case change data."
)


def build_server(settings: Settings, store: DemoStore | None = None, clients: ClientRegistry | None = None) -> FastMCP:
    name = settings.display_name
    instructions = INSTRUCTIONS.format(name=name)
    mcp = FastMCP(name=name, version=__version__, instructions=instructions, include_fastmcp_meta=False)
    register_tools(mcp, settings, store or DemoStore(), clients or ClientRegistry())
    register_widgets(mcp)
    return mcp


def register_routes(mcp: FastMCP, settings: Settings) -> None:
    @mcp.custom_route("/", methods=["GET"])
    async def index(request: Request) -> JSONResponse:
        return JSONResponse(
            {
                "name": settings.display_name,
                "version": __version__,
                "mcp": "/mcp",
                "health": "/healthz",
                "auth_mode": settings.auth_mode,
            }
        )

    @mcp.custom_route("/healthz", methods=["GET"])
    async def healthz(request: Request) -> JSONResponse:
        return JSONResponse({"status": "ok", "name": settings.display_name, "version": __version__})

    if settings.auth_mode == "entra":

        async def protected_resource(request: Request) -> JSONResponse:
            document = protected_resource_metadata(settings, public_base_url(settings, request.scope))
            return JSONResponse(document, headers={"Cache-Control": "public, max-age=300"})

        mcp.custom_route("/.well-known/oauth-protected-resource", methods=["GET"])(protected_resource)
        mcp.custom_route("/.well-known/oauth-protected-resource/mcp", methods=["GET"])(protected_resource)


def build_app(
    settings: Settings | None = None,
    *,
    store: DemoStore | None = None,
    validator: EntraValidator | None = None,
    tracing: Tracing | None = None,
    purview: Purview | None = None,
) -> Starlette:
    """Build the ASGI app. `store`, `validator`, `tracing` and `purview` are injection points for tests."""
    settings = settings or Settings.from_env()
    settings.validate()
    clients = ClientRegistry()
    mcp = build_server(settings, store, clients)
    register_routes(mcp, settings)
    tracing = tracing or start(settings.display_name)
    return serve(mcp, settings, clients, validator, tracing, purview or start_purview(), writes=WRITES)


def serve(
    mcp: FastMCP,
    settings: Settings,
    clients: ClientRegistry,
    validator: EntraValidator | None = None,
    tracing: Tracing | None = None,
    purview: Purview | None = None,
    protected: tuple[str, ...] = ("/mcp",),
    writes: frozenset[str] = frozenset(),
) -> Starlette:
    """Puts sign-in, logging, tracing and reports to Purview around an MCP server."""
    # Outermost first. CORS answers preflights before auth; TrailingSlash is outside the log and
    # auth middlewares so those two share one ASGI scope (auth records the caller, the log reads it).
    middleware = [
        Middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=["*"],
            expose_headers=["mcp-session-id", "mcp-protocol-version", "www-authenticate"],
        ),
        Middleware(TrailingSlashMiddleware),
        Middleware(
            RequestLogMiddleware,
            clients=clients,
            auth_mode=settings.auth_mode,
            tracing=tracing,
            purview=purview,
            name=settings.display_name,
            writes=writes,
        ),
        Middleware(AuthMiddleware, settings=settings, validator=validator, protected=protected),
    ]
    if settings.stateless_http:
        middleware.append(Middleware(StatelessGetMiddleware))  # innermost: auth still answers first
    return mcp.http_app(
        path="/mcp",
        transport="streamable-http",
        stateless_http=settings.stateless_http,
        json_response=settings.json_response,
        middleware=middleware,
    )
