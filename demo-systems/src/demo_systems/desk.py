"""Runs one demo system: fetches its records, runs a tool as the signed-in person, and puts changes back."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any

from .kit import Answer, Record, State, System, renamed
from .shelf import Shelf
from .world import signed_in, swaps


def utc_today() -> date:
    return datetime.now(UTC).date()


class Desk:
    TRIES = 5

    def __init__(self, system: System, shelf: Shelf, today: Callable[[], date] = utc_today, clock: str = "") -> None:
        """Without a clock time such as 09:00:00, changes carry the time at which they happen."""
        self.system = system
        self._shelf = shelf
        self._today = today
        self._clock = clock

    async def _open(self) -> tuple[State, str | None]:
        kept = await self._shelf.load(self.system.id)
        return (State.load(kept[0]), kept[1]) if kept else (self.system.fresh(self._today()), None)

    async def run(self, tool: str, arguments: Record, name: str, email: str) -> Record:
        chosen = self.system.tools[tool]
        for _ in range(self.TRIES):
            state, version = await self._open()
            db = state.seen_by(signed_in(name, email), self._today(), self._clock)
            try:
                result = chosen.fn(db, **arguments)
            except Answer as answer:
                return answer.body
            if not db.changes:
                return result
            if chosen.access == "read":
                raise RuntimeError(f"{tool} says that it only reads, but it changed something")
            state.keep(db, name, chosen)
            if await self._shelf.save(self.system.id, state.dump(), version):
                return result
        return Answer("Others are changing the same records right now, so nothing was saved. Try again.").body

    async def ask(self, number: int, name: str, email: str) -> Record:
        """Runs the tool that answers one of the suggested questions, as Copilot would for this person."""
        question = self.system.asks[number]
        state, _ = await self._open()
        me = signed_in(name, email)
        arguments = question.arguments(state.seen_by(me, self._today(), self._clock))
        return await self.run(question.tool, renamed(arguments, swaps(me)), name, email)

    async def data(self, name: str, email: str) -> dict[str, Any]:
        """Every record as this person sees it, for the screens in the Studio."""
        state, version = await self._open()
        me = signed_in(name, email)
        db = state.seen_by(me, self._today())
        return {
            "system": self.system.id,
            "start": state.start.isoformat(),
            "today": db.today.isoformat(),
            "me": me.name,
            "job": me.job,
            "asks": renamed([a.text for a in self.system.asks], swaps(me)),
            "changed": version is not None,
            "changes": state.changes,
            "tables": db._tables,
        }

    async def reset(self) -> None:
        """Forgets every change. The dates count from today again."""
        await self._shelf.clear(self.system.id)
