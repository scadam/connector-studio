"""`python -m demo_systems` serves every demo system. `python -m demo_systems export` tells the Studio what they offer.

The Studio knows each demo's tools, screens and first records from two files that `export` writes. That way it can
connect a demo that only a private network reaches, and show all of them without a tenant.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from dataclasses import asdict, replace
from datetime import date
from pathlib import Path
from typing import Any

import uvicorn
from fastmcp import Client

from contoso.logging import configure_logging, get_logger
from contoso.settings import Settings

from . import __version__
from .desk import Desk
from .host import build_host, build_server
from .kit import System
from .rehearse import rehearse
from .shelf import MemoryShelf, shelf_from_env
from .systems import SYSTEMS

STUDIO_DATA = Path(__file__).parents[3] / "studio" / "packages" / "core" / "data"

START, CLOCK = date(2027, 1, 4), "09:00:00"
"""When the exported records begin, always the same, so the files only change when a system does."""

VISITOR = ("Adele Vance", "adele@contoso.com")
"""Whoever looks at the Studio without a tenant. Its own made-up tenant (sample.ts) signs in the same person."""


async def describe(system: System) -> tuple[dict[str, Any], dict[str, Any]]:
    """What the Studio shows and approves, with the tools exactly as an MCP client sees them. Then the first records."""
    desk = Desk(system, MemoryShelf(), lambda: START, CLOCK)
    async with Client(build_server(system, desk)) as client:
        tools = [t.model_dump(mode="json", by_alias=True, exclude_none=True) for t in await client.list_tools()]
    records = await desk.data(*VISITOR)

    def shown(screen: dict[str, Any]) -> int:
        rows = records["tables"][screen["table"]].values()
        return sum(all(r.get(k) == v for k, v in screen["only"].items()) for r in rows)

    about = {
        "id": system.id,
        "product": system.product,
        "vendor": system.vendor,
        "area": system.area,
        "segment": system.segment,
        "about": system.about,
        "tools": tools,
        # Inputs that depend on the date are worked out while it runs, so they can't be in a file.
        "asks": [{"text": a.text, "tool": a.tool, "args": None if callable(a.args) else a.args} for a in system.asks],
        "skill": asdict(system.skill),
        "screens": [{**s, "count": shown(s)} for s in map(asdict, system.screens)],
        "tones": system.tones,
    }
    return about, {**records, "answers": await rehearse(system, START, CLOCK, VISITOR)}


def export(folder: Path = STUDIO_DATA) -> list[Path]:
    async def everything():
        return [await describe(system) for system in SYSTEMS]

    def line(value: Any) -> str:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    described = asyncio.run(everything())
    # One system on each line, so a change to one of them is one changed line.
    files = {
        "demos.json": ["[", ",\n".join(line(about) for about, _ in described), "]"],
        "demo-records.json": ["{", ",\n".join(f"{line(r['system'])}:{line(r)}" for _, r in described), "}"],
    }
    written = []
    for name, parts in files.items():
        path = folder / name
        path.write_text("\n".join(parts) + "\n", encoding="utf-8", newline="\n")
        written.append(path)
    return written


def serve(settings: Settings) -> None:
    configure_logging(settings.log_level)
    get_logger("demo_systems").info(
        "starting",
        version=__version__,
        systems=[s.id for s in SYSTEMS],
        host=settings.host,
        port=settings.port,
        auth_mode=settings.auth_mode,
    )
    # proxy_headers=False keeps the real peer address, so the Studio can tell it from what a proxy claims.
    uvicorn.run(
        build_host(settings, shelf_from_env()),
        host=settings.host,
        port=settings.port,
        log_config=None,
        access_log=False,
        proxy_headers=False,
    )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="demo-systems", description=__doc__.splitlines()[0])
    parser.add_argument("command", nargs="?", choices=("serve", "export"), default="serve")
    parser.add_argument("--host", help="Bind address (default: HOST env or 0.0.0.0).")
    parser.add_argument("--port", type=int, help="Port (default: PORT env or 8080).")
    args = parser.parse_args(argv)
    if args.command == "export":
        for path in export():
            print(f"{path.name}: {path.stat().st_size // 1024} KB")
        return
    given = {name: value for name, value in {"host": args.host, "port": args.port}.items() if value is not None}
    serve(replace(Settings.from_env(), **given))


if __name__ == "__main__":
    main()
