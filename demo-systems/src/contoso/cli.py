"""Command line entry point: `python -m contoso`."""

from __future__ import annotations

import argparse
import os
from dataclasses import replace

import uvicorn

from .app import build_app, build_server
from .logging import configure_logging, get_logger
from .settings import Settings


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="contoso", description="Run Contoso HR and CRM.")
    parser.add_argument(
        "--transport",
        choices=("http", "stdio"),
        default=os.environ.get("TRANSPORT", "http"),
        help="http serves Streamable HTTP at /mcp (default); stdio is for local MCP clients.",
    )
    parser.add_argument("--host", help="Bind address (default: HOST env or 0.0.0.0).")
    parser.add_argument("--port", type=int, help="Port (default: PORT env or 8080).")
    args = parser.parse_args(argv)

    settings = Settings.from_env()
    overrides = {name: value for name, value in {"host": args.host, "port": args.port}.items() if value is not None}
    settings = replace(settings, **overrides)
    settings.validate()
    configure_logging(settings.log_level)
    log = get_logger("contoso")

    if args.transport == "stdio":
        log.info("starting", transport="stdio")
        build_server(settings).run(transport="stdio", show_banner=False)
        return

    log.info(
        "starting",
        transport="http",
        host=settings.host,
        port=settings.port,
        auth_mode=settings.auth_mode,
        stateless_http=settings.stateless_http,
    )
    # proxy_headers=False keeps scope["client"] as the real TCP peer so get_connection_evidence can show the
    # peer address and the X-Forwarded-For chain separately.
    uvicorn.run(
        build_app(settings),
        host=settings.host,
        port=settings.port,
        log_config=None,
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
