"""Tells Microsoft Purview about each tool that somebody ran, so whoever looks after data sees it there.

Off unless PURVIEW_REPORTS is set. A gateway of Microsoft's reports calls too, but only this server knows who the person
is, so its report is the one with a name in it. Purview gets who asked, which tool of which system ran, when, from which
address and through which program. It never gets what was asked or answered.

This is Microsoft Graph's own API for that. It needs the permission ContentActivity.Write and nothing else:
https://learn.microsoft.com/graph/api/activitiescontainer-post-contentactivities
"""

from __future__ import annotations

import json
import os
import queue
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Any

import httpx

from . import __version__
from .identity import Caller
from .logging import get_logger
from .managed_identity import ManagedIdentity

LOGGER = get_logger("contoso.purview")
GRAPH = "https://graph.microsoft.com"
# A gateway that signs in as itself says in this header which program asked it. See apim.ts in the Studio.
PROGRAM_HEADER = "x-gateway-program"
# After Microsoft Graph refused a report, it would refuse the next ones as well.
PAUSE_SECONDS = 600

Post = Callable[[str, dict[str, Any]], int]


def _guid(trace: str) -> str:
    """The number of a trace, written as a GUID. It ties the report to the same call in every other log."""
    return str(uuid.UUID(trace)) if len(trace) == 32 else str(uuid.uuid4())


def report(
    *, system: str, url: str, tool: str, changes: bool, ok: bool, address: str, trace: str, program: str, app: str
) -> dict[str, Any]:
    """One run of a tool, in the form that Purview wants. `app` is the ID of whoever reports it."""
    now = datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    title = tool.replace("_", " ").capitalize()
    entry = {
        "@odata.type": "microsoft.graph.processConversationMetadata",
        "identifier": str(uuid.uuid4()),
        "name": f"{system}: {title}",
        "correlationId": _guid(trace),
        "sequenceNumber": 0,
        "isTruncated": False,
        "createdDateTime": now,
        "modifiedDateTime": now,
        "plugins": [{"identifier": tool, "name": title}],
        "accessedResources_v2": [
            {
                "identifier": url,
                "name": system,
                "url": url,
                "accessType": "write" if changes else "read",
                "status": "success" if ok else "failure",
                "isCrossPromptInjectionDetected": False,
            }
        ],
    }
    if program:
        # Nothing else in Purview's record says through which program a call came.
        entry["agents"] = [{"identifier": program.lower().replace(" ", "-"), "name": program}]
    return {
        "contentMetadata": {
            "contentEntries": [entry],
            "activityMetadata": {"activity": "downloadText"},
            "deviceMetadata": {"ipAddress": address} if address else {},
            "protectedAppMetadata": {
                "name": system,
                "version": __version__,
                "applicationLocation": {"@odata.type": "microsoft.graph.policyLocationApplication", "value": app},
            },
            "integratedAppMetadata": {"name": program or "Another program", "version": "1.0"},
        }
    }


class Purview:
    """Sends reports after the answer went out, from a thread of its own. A report that fails never disturbs a call."""

    def __init__(self, app: str, programs: Mapping[str, str], post: Post) -> None:
        self._app = app
        self._programs = programs
        self._post = post
        self._resume = 0.0
        self._waiting: queue.Queue[tuple[str, dict[str, Any]]] = queue.Queue(maxsize=1000)
        threading.Thread(target=self._work, name="purview", daemon=True).start()

    def record(self, *, caller: Caller, system: str, seen: Mapping[str, Any], ok: bool, changes: bool) -> None:
        """`seen` is what tracing knows about the request. Without a person, there is nobody to report it for."""
        tool = seen.get("gen_ai.tool.name")
        if not (tool and caller.oid):
            return

        def header(name: str) -> str:
            return (seen.get(f"http.request.header.{name}") or [""])[-1]

        asked = header(PROGRAM_HEADER) or caller.app_id or ""
        trace = header("traceparent").split("-")
        body = report(
            system=system,
            url=f"{seen.get('url.scheme')}://{seen.get('server.address')}{seen.get('url.path')}",
            tool=tool,
            changes=changes,
            ok=ok,
            address=str(seen.get("client.address") or ""),
            trace=trace[1] if len(trace) == 4 else "",
            program=self._programs.get(asked, ""),
            app=self._app,
        )
        try:
            self._waiting.put_nowait((caller.oid, {"userId": caller.oid, **body}))
        except queue.Full:
            LOGGER.warning("purview_full")

    def flush(self) -> None:
        self._waiting.join()

    def _work(self) -> None:
        while True:
            person, body = self._waiting.get()
            try:
                if time.monotonic() >= self._resume:
                    self._send(person, body)
            except Exception as error:  # Nothing here may end the thread.
                LOGGER.warning("purview_failed", error=str(error)[:300])
            finally:
                self._waiting.task_done()

    def _send(self, person: str, body: dict[str, Any]) -> None:
        url = f"{GRAPH}/v1.0/users/{person}/dataSecurityAndGovernance/activities/contentActivities"
        for wait in (2, 10, None):
            status = self._post(url, body)
            if status < 400:
                return
            if status in (401, 403):
                self._resume = time.monotonic() + PAUSE_SECONDS
            if status not in (429, 500, 502, 503, 504) or wait is None:
                LOGGER.warning("purview_refused", status=status)
                return
            time.sleep(wait)


def start() -> Purview | None:
    """KNOWN_PROGRAMS names the programs that call: a JSON object from the ID of an app to what people call it."""
    if not os.environ.get("PURVIEW_REPORTS") or not os.environ.get("IDENTITY_ENDPOINT"):
        return None
    identity = ManagedIdentity(GRAPH)
    client = httpx.Client(timeout=20)

    def post(url: str, body: dict[str, Any]) -> int:
        return client.post(url, json=body, headers={"authorization": f"Bearer {identity.token()}"}).status_code

    programs = json.loads(os.environ.get("KNOWN_PROGRAMS") or "{}")
    return Purview(os.environ.get("AZURE_CLIENT_ID", ""), programs, post)
