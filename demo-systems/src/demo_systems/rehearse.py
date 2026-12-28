"""Works out what every suggested question gets back, so that the Studio can answer them without a running demo.

Changes influence what comes after them. Once somebody released an order, "What is waiting for my release?" has one
fewer. So this asks each question again after every combination of changes that makes a difference to it.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import date
from functools import cache
from itertools import combinations
from typing import Any

from .desk import Desk
from .kit import Answer, Db, Record, System, Tables, pick, renamed
from .shelf import MemoryShelf
from .world import signed_in, swaps

Rows = dict[str, dict[str, Record | None]]
"""Only the fields that change. A new record is whole, and None stands for one that is gone."""


async def rehearse(system: System, start: date, clock: str, visitor: tuple[str, str]) -> list[dict[str, Any]]:
    """For each question: its answer, what it changes, and how both differ once other questions changed something."""
    me = signed_in(*visitor)
    writes = [n for n, a in enumerate(system.asks) if system.tools[a.tool].access != "read"]

    # First all changes one after another, because that gives every new record a number of its own.
    desk = Desk(system, MemoryShelf(), lambda: start, clock)
    changes: dict[int, list[Record]] = {}
    rows: dict[int, Rows] = {}
    for n in writes:
        known = len((await desk.data(*visitor))["changes"])
        await desk.ask(n, *visitor)
        after = await desk.data(*visitor)
        changes[n] = after["changes"][known:]
        rows[n] = _rows(changes[n], after["tables"])

    def first() -> Db:
        return system.fresh(start).seen_by(me, start, clock)

    @cache
    def ask(n: int, done: tuple[int, ...] = ()) -> tuple[Record, Rows]:
        db = first()
        for i, other in enumerate(done):
            _put(db, ask(other, done[:i])[1])
        question = system.asks[n]
        try:
            answer = system.tools[question.tool].fn(db, **renamed(question.arguments(first()), swaps(me)))
        except Answer as no:
            answer = no.body
        # A new record keeps the number it got above. An amount that several questions add to is right only now.
        now = deepcopy(rows.get(n, {}))
        for c in db.changes:
            if c["kind"] == "changed" and (row := now.get(c["table"], {}).get(c["key"])):
                row.update(pick(db.get(c["table"], c["key"]) or {}, *c["fields"]))
        return answer, now

    def later(n: int) -> list[dict[str, Any]]:
        others = [w for w in writes if w != n]
        every = [s for size in range(len(others) + 1) for s in combinations(others, size)]

        def matters(w: int) -> bool:
            return any(w in s and ask(n, s) != ask(n, tuple(o for o in s if o != w)) for s in every)

        some = {w for w in others if matters(w)}
        return [{"done": list(s), **_differs(ask(n, s), ask(n))} for s in every if s and some.issuperset(s)]

    return [
        {"answer": ask(n)[0], "changes": changes.get(n, []), "tables": ask(n)[1], "after": later(n)}
        for n in range(len(system.asks))
    ]


def _rows(changes: list[Record], tables: Tables) -> Rows:
    rows: Rows = {}
    for c in changes:
        kept = rows.setdefault(c["table"], {})
        row = tables[c["table"]].get(c["key"])
        new = c["kind"] == "added" or row is None
        kept[c["key"]] = row if new else {**(kept.get(c["key"]) or {}), **pick(row, *c["fields"])}
    return rows


def _put(db: Db, rows: Rows) -> None:
    """Changes records without a tool, and without a trace in what changed."""
    for table, kept in rows.items():
        for key, row in kept.items():
            if row is None:
                db._tables[table].pop(key, None)
            else:
                db._tables[table][key] = {**db._tables[table].get(key, {}), **row}


def _differs(now: tuple[Record, Rows], base: tuple[Record, Rows]) -> dict[str, Any]:
    """Only what isn't as it was, to keep the file small."""
    (answer, rows), (first, before) = now, base
    fields = {
        table: {
            key: changed
            for key, row in kept.items()
            if row and (changed := {k: v for k, v in row.items() if (before[table][key] or {}).get(k) != v})
        }
        for table, kept in rows.items()
    }
    return {
        "answer": {k: v for k, v in answer.items() if k not in first or first[k] != v},
        "gone": [k for k in first if k not in answer],
        "tables": {table: kept for table, kept in fields.items() if kept},
    }
