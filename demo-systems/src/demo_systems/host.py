"""Serves every demo system from one address: /<system>/mcp for Copilot, /<system>/data, /ask and /reset for the Studio.

Sign-in, logging and tracing are the same as in Contoso HR and CRM (`contoso`), so a call to a demo system shows up
in the Studio's route view like any other.
"""

from __future__ import annotations

import inspect
from collections.abc import Callable, Iterable
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import replace
from datetime import date
from typing import Annotated, Any, get_args, get_origin

from fastmcp import FastMCP
from fastmcp.server.dependencies import get_http_request
from pydantic import Field
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route

from contoso.app import register_routes, serve
from contoso.auth import EntraValidator
from contoso.identity import Caller, caller_from_request
from contoso.middleware import ClientRegistry
from contoso.purview import Purview
from contoso.purview import start as start_purview
from contoso.settings import Settings
from contoso.tracing import Tracing, start

from . import __version__
from .desk import Desk, utc_today
from .kit import DemoTool, System
from .shelf import MemoryShelf, Shelf
from .systems import SYSTEMS
from .world import SEAT

WELL_KNOWN = "/.well-known/oauth-protected-resource"


def _who(caller: Caller) -> tuple[str, str]:
    """Name and email of the signed-in person. Without a sign-in, whoever holds the seat."""
    return (caller.display_name, caller.upn or "") if caller.authenticated else (SEAT, "")


def _input(parameter: inspect.Parameter) -> inspect.Parameter:
    """A plain text in `Annotated[...]` is what the tool says about this input."""
    kind = parameter.annotation
    if get_origin(kind) is Annotated:
        base, *notes = get_args(kind)
        notes = [Field(description=n) if isinstance(n, str) else n for n in notes]
        kind = Annotated[(base, *notes)]
    return parameter.replace(kind=inspect.Parameter.KEYWORD_ONLY, annotation=kind)


def exposed(desk: Desk, tool: DemoTool, caller: Callable[[], Caller]) -> Callable[..., Any]:
    """The function that MCP clients call. It has the tool's own inputs, without the records that come first."""
    signature = inspect.signature(tool.fn, eval_str=True)
    inputs = [_input(p) for p in list(signature.parameters.values())[1:]]

    async def run(**arguments: Any) -> dict[str, Any]:
        return await desk.run(tool.name, arguments, *_who(caller()))

    run.__name__ = tool.name
    run.__doc__ = tool.description
    run.__signature__ = inspect.Signature(inputs, return_annotation=dict[str, Any])
    run.__annotations__ = {**{p.name: p.annotation for p in inputs}, "return": dict[str, Any]}
    return run


def build_server(system: System, desk: Desk) -> FastMCP:
    mcp = FastMCP(name=system.name, version=__version__, instructions=system.instructions, include_fastmcp_meta=False)

    def caller() -> Caller:
        try:
            request = get_http_request()
        except RuntimeError:  # Called from a test, without a request
            request = None
        return caller_from_request(request, SEAT)

    for tool in system.tools.values():
        mcp.tool(
            exposed(desk, tool, caller),
            title=tool.title,
            description=tool.description,
            annotations={
                "title": tool.title,
                "readOnlyHint": tool.access == "read",
                "destructiveHint": tool.access == "destructive",
                "idempotentHint": tool.idempotent,
                "openWorldHint": False,
            },
        )
    return mcp


def _add_studio_routes(mcp: FastMCP, desk: Desk) -> None:
    """What the Studio shows beside the tools: the records, the suggested questions, and a way to start again."""

    @mcp.custom_route("/data", methods=["GET"])
    async def data(request: Request) -> Response:
        return JSONResponse(await desk.data(*_who(caller_from_request(request, SEAT))))

    @mcp.custom_route("/ask/{number:int}", methods=["POST"])
    async def ask(request: Request) -> Response:
        number = request.path_params["number"]
        if number >= len(desk.system.asks):
            return JSONResponse({"error": "not_found", "error_description": "There is no such question."}, 404)
        who = _who(caller_from_request(request, SEAT))
        answer = await desk.ask(number, *who)
        return JSONResponse({"answer": answer, "data": await desk.data(*who)})

    @mcp.custom_route("/reset", methods=["POST"])
    async def reset(request: Request) -> Response:
        await desk.reset()
        return JSONResponse(await desk.data(*_who(caller_from_request(request, SEAT))))


class Dispatcher:
    """Sends /<system>/... to that system, which then sees itself at the root of its own address."""

    def __init__(self, apps: dict[str, Starlette]) -> None:
        self._apps = apps

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        path: str = scope["path"]
        # The standard puts the sign-in details of /workday/mcp at /.well-known/oauth-protected-resource/workday/mcp.
        looking_up = path.startswith(f"{WELL_KNOWN}/")
        name, _, rest = path.removeprefix(WELL_KNOWN if looking_up else "").lstrip("/").partition("/")
        app = self._apps.get(name)
        if app is None:
            body = {"error": "not_found", "error_description": f"There is no demo system at {path}."}
            await JSONResponse(body, status_code=404)(scope, receive, send)
            return
        inner = WELL_KNOWN if looking_up else f"/{rest}"
        await app(
            {**scope, "root_path": f"/{name}", "path": inner, "raw_path": inner.encode("latin-1", "replace")},
            receive,
            send,
        )


def build_host(
    settings: Settings | None = None,
    shelf: Shelf | None = None,
    *,
    systems: Iterable[System] = SYSTEMS,
    validator: EntraValidator | None = None,
    tracing: Tracing | None = None,
    purview: Purview | None = None,
    today: Callable[[], date] = utc_today,
) -> Starlette:
    settings = settings or Settings.from_env()
    settings.validate()
    shelf = shelf or MemoryShelf()
    validator = validator or (EntraValidator(settings) if settings.auth_mode == "entra" else None)
    tracing = tracing or start("Demo systems")
    purview = purview or start_purview()
    apps: dict[str, Starlette] = {}
    for system in systems:
        own = replace(
            settings,
            display_name=system.name,
            public_base_url=f"{settings.public_base_url}/{system.id}" if settings.public_base_url else "",
        )
        desk = Desk(system, shelf, today)
        mcp = build_server(system, desk)
        register_routes(mcp, own)
        _add_studio_routes(mcp, desk)
        guarded = ("/mcp", "/data", "/ask", "/reset")
        writes = frozenset(t.name for t in system.tools.values() if t.access != "read")
        apps[system.id] = serve(mcp, own, ClientRegistry(), validator, tracing, purview, guarded, writes)

    async def index(_: Request) -> Response:
        return JSONResponse({"version": __version__, "systems": [f"/{name}/mcp" for name in apps]})

    async def health(_: Request) -> Response:
        return JSONResponse({"status": "ok", "version": __version__, "systems": len(apps)})

    @asynccontextmanager
    async def lifespan(_: Starlette):
        async with AsyncExitStack() as stack:
            await stack.enter_async_context(shelf)
            for app in apps.values():
                await stack.enter_async_context(app.router.lifespan_context(app))
            yield

    return Starlette(
        routes=[Route("/", index), Route("/healthz", health), Mount("/", app=Dispatcher(apps))], lifespan=lifespan
    )
