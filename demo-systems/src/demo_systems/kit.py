"""What a demo system is made of: records, tools and screens.

A system is one module in `systems/`. It declares a `System`, fills tables in a seed function, and adds each tool as a
plain function that takes the records first:

    system = System(id="workday", product="Workday", ...)

    @system.seed
    def seed(db: Db) -> None:
        db.fill("workers", [...], key="worker_id")

    @system.read("Find workers")
    def find_workers(db: Db, name: Annotated[str, "Name or part of it"]) -> dict:
        \"\"\"What the tool does, in words that tell an AI model when to use it.\"\"\"

The kit does the rest: who is signed in, input schemas, hints, and a list of what changed. `desk.py` runs a tool.
"""

from __future__ import annotations

import difflib
import inspect
import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal

from .world import PEOPLE, SEAT, Colleague, colleague, namesake, swaps

Record = dict[str, Any]
Tables = dict[str, dict[str, Record]]
Access = Literal["read", "write", "destructive"]


class Answer(Exception):
    """Ends a tool early with an ordinary answer.

    Finding nothing, or a rule that says no, isn't a failure. It matters: Azure AI Gateway counts failures, and stops
    calling a system for a minute after three of them.
    """

    def __init__(self, message: str, **more: Any) -> None:
        super().__init__(message)
        self.body = {"message": message, **more}


def not_found(message: str, closest: Iterable[str] = ()) -> Answer:
    return Answer(message, found=False, closest_matches=list(closest))


def refuse(message: str, **more: Any) -> Answer:
    """The system's own rules don't allow it, for example because too few days are left."""
    return Answer(message, done=False, **more)


def pick(record: Record, *fields: str) -> Record:
    return {name: record[name] for name in fields if name in record}


def without(record: Record, *fields: str) -> Record:
    return {name: value for name, value in record.items() if name not in fields}


class Db:
    """One system's records while a tool runs, as the signed-in person sees them."""

    def __init__(self, tables: Tables, start: date, today: date, me: Colleague, clock: str = "") -> None:
        self.start = start
        """The day that every date in the seed counts from."""
        self.today = today
        self.me = me
        self.changes: list[Record] = []
        self._tables = tables
        self._clock = clock

    # ---- Dates. Seeds use these, so a demo is never out of date. ----------------------------------------------------

    def day(self, offset: int) -> str:
        return (self.start + timedelta(days=offset)).isoformat()

    def workday(self, offset: int) -> str:
        """The same, moved on to Monday when it falls on a weekend."""
        day = self.start + timedelta(days=offset)
        return (day + timedelta(days=7 - day.weekday() if day.weekday() > 4 else 0)).isoformat()

    def moment(self, offset: int, clock: str = "09:00") -> str:
        return f"{self.day(offset)}T{clock}:00Z"

    @property
    def now(self) -> str:
        """This moment, on the day that the demo thinks it is."""
        return f"{self.today.isoformat()}T{self._clock or format(datetime.now(UTC), '%H:%M:%S')}Z"

    # ---- Reading ----------------------------------------------------------------------------------------------------

    def rows(self, table: str, **equal: Any) -> list[Record]:
        """Copies of the records whose fields have these values, in the order they were added."""
        return [dict(r) for r in self._tables[table].values() if all(r.get(k) == v for k, v in equal.items())]

    def get(self, table: str, key: str | int) -> Record | None:
        found = self._tables[table].get(str(key))
        return dict(found) if found else None

    def need(self, table: str, what: str | int, *fields: str, noun: str = "record") -> Record:
        """The one record with this key, or with this text in one of the fields. Otherwise says what comes close."""
        rows = self._tables[table]
        text = str(what).strip()
        folded = text.casefold()

        def texts(r: Record) -> list[str]:
            return [str(r[f]) for f in fields if r.get(f) not in (None, "")]

        exact = [r for k, r in rows.items() if k.casefold() == folded or folded in map(str.casefold, texts(r))]
        found = exact or [r for r in rows.values() if folded and any(folded in t.casefold() for t in texts(r))]
        if len(found) == 1:
            return dict(found[0])
        labels = {key: " ".join([key, *texts(r)[:1]]) for key, r in rows.items()}
        if found:
            keys = [k for k, r in rows.items() if any(r is f for f in found)]
            raise not_found(
                f"{len(found)} records match '{text}'. Say which {noun} you mean.", [labels[k] for k in keys[:8]]
            )
        close = difflib.get_close_matches(text, labels.values(), n=5, cutoff=0.4) or list(labels.values())[:5]
        raise not_found(f"No {noun} matches '{text}'.", close)

    @property
    def people(self) -> list[Colleague]:
        """Everyone at Contoso, with the signed-in person in the seat, and their namesake under the seat's name."""
        seat, other = colleague(SEAT), namesake(self.me)
        called = {SEAT: self.me.name, **({other.name: SEAT} if other else {})}

        def seen(p: Colleague) -> Colleague:
            if p == seat:
                return self.me
            mine = replace(p, manager=called.get(p.manager, p.manager))
            return replace(mine, name=SEAT, email=seat.email) if p == other else mine

        return [seen(p) for p in PEOPLE]

    def called(self, name: str) -> str:
        """What the colleague with this name in the code is called now. Tools need it to compare one with a record."""
        return next(now.name for p, now in zip(PEOPLE, self.people, strict=True) if p.name == name)

    def person(self, who: str) -> Colleague:
        """A colleague by name, email or employee number. "me" is the signed-in person."""
        text = who.strip().casefold()
        if text in ("me", "myself"):
            return self.me
        found = [p for p in self.people if text in (p.name.casefold(), p.email.casefold(), str(p.number))]
        found = found or [p for p in self.people if text and text in p.name.casefold()]
        if len(found) == 1:
            return found[0]
        if found:
            raise not_found(f"{len(found)} people match '{who}'. Say which one you mean.", [p.name for p in found[:8]])
        names = [p.name for p in self.people]
        raise not_found(f"Nobody is called '{who}'.", difflib.get_close_matches(who, names, n=5, cutoff=0.4))

    # ---- Changing. Only what goes through these is kept. -------------------------------------------------------------

    def fill(self, table: str, records: Iterable[Record], key: str) -> None:
        """Adds a table to the seed."""
        self._tables[table] = {str(r[key]): r for r in records}

    def add(self, table: str, key: str | int, record: Record) -> Record:
        if str(key) in self._tables[table]:
            raise ValueError(f"{table} already has {key}")
        self._tables[table][str(key)] = record
        self.changes.append({"table": table, "key": str(key), "kind": "added", "fields": []})
        return dict(record)

    def change(self, table: str, key: str | int, **fields: Any) -> Record:
        record = self._tables[table][str(key)]
        changed = [name for name, value in fields.items() if record.get(name) != value]
        record.update(fields)
        if changed:
            self.changes.append({"table": table, "key": str(key), "kind": "changed", "fields": changed})
        return dict(record)

    def remove(self, table: str, key: str | int) -> None:
        del self._tables[table][str(key)]
        self.changes.append({"table": table, "key": str(key), "kind": "removed", "fields": []})

    def next_number(self, table: str, start: int = 1) -> int:
        """One more than the highest number at the end of a key."""
        numbers = [int(m[0]) for k in self._tables[table] if (m := re.search(r"\d+$", k))]
        return max([start - 1, *numbers]) + 1


@dataclass
class State:
    """All that is kept about a system: the day its dates count from, its records, and the latest changes."""

    start: date
    tables: Tables
    changes: list[Record] = field(default_factory=list)

    KEEP = 60

    def dump(self) -> str:
        body = {"start": self.start.isoformat(), "tables": self.tables, "changes": self.changes[-self.KEEP :]}
        return json.dumps(body, ensure_ascii=False, separators=(",", ":"))

    @classmethod
    def load(cls, text: str) -> State:
        body = json.loads(text)
        return cls(date.fromisoformat(body["start"]), body["tables"], body["changes"])

    def seen_by(self, me: Colleague, today: date, clock: str = "") -> Db:
        """The records with the signed-in person in the seat that the seed leaves for them."""
        own = json.loads(json.dumps(self.tables))
        return Db(renamed(own, swaps(me)), self.start, today, me, clock)

    def keep(self, db: Db, who: str, tool: DemoTool) -> None:
        """Takes over what a tool changed. Everybody gets their own name back, so the next person can take the seat."""
        back = [(mine, theirs) for theirs, mine in swaps(db.me) if len(mine) > 2]
        for change in db.changes:
            table, key = change["table"], change["key"]
            if change["kind"] == "removed":
                self.tables[table].pop(key, None)
            elif record := db.get(table, key):
                self.tables[table][key] = renamed(record, back)
            self.changes.append({**change, "at": db.now, "by": who, "tool": tool.name, "title": tool.title})


def renamed(value: Any, pairs: list[tuple[str, str]]) -> Any:
    """Puts other names into a text, or into every text of a record. All at once, so two people can swap names."""
    if not pairs:
        return value
    to = dict(pairs)
    # The longest first, so a full name wins over the first name in it.
    names = "|".join(re.escape(n) for n in sorted(to, key=len, reverse=True))
    pattern = re.compile(rf"(?<!\w)(?:{names})(?!\w)")

    def walk(part: Any) -> Any:
        if isinstance(part, dict):
            return {k: walk(v) for k, v in part.items()}
        if isinstance(part, list):
            return [walk(v) for v in part]
        return pattern.sub(lambda m: to[m[0]], part) if isinstance(part, str) else part

    return walk(value)


# ---- What a system looks like ----------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Column:
    title: str
    field: str
    kind: Literal["text", "person", "date", "money", "number", "percent", "status"] = "text"
    under: str = ""
    """A second field, shown smaller below the first."""


@dataclass(frozen=True)
class Screen:
    """One page of the system, as the Studio draws it: a list, or a board with a column for each group."""

    title: str
    table: str
    columns: tuple[Column, ...]
    group: str = ""
    order: tuple[str, ...] = ()
    """Order of the groups. Without it, they appear as they come."""
    board: bool = False
    sort: str = ""
    """A field. With a minus in front, the highest comes first."""
    only: Record = field(default_factory=dict)
    """Values that a record must have to appear. A screen for one board out of many needs this."""


@dataclass(frozen=True)
class Ask:
    """Something a person could ask Copilot, and the call that answers it. The tests run every one of them."""

    text: str
    tool: str
    args: Record | Callable[[Db], Record] = field(default_factory=dict)

    def arguments(self, db: Db) -> Record:
        return self.args(db) if callable(self.args) else self.args


@dataclass(frozen=True)
class Skill:
    """Instructions for Copilot, in the form of an Agent Skill."""

    name: str
    description: str
    body: str


@dataclass(frozen=True)
class DemoTool:
    name: str
    title: str
    access: Access
    fn: Callable[..., Record]
    idempotent: bool = False

    @property
    def description(self) -> str:
        return " ".join((inspect.getdoc(self.fn) or "").split())


@dataclass(eq=False)
class System:
    id: str
    product: str
    vendor: str
    area: str
    segment: Literal["enterprise", "smb", "both"]
    about: str
    """What it does for people, in one sentence."""
    screens: tuple[Screen, ...]
    asks: tuple[Ask, ...]
    skill: Skill
    tones: dict[str, Literal["ok", "warn", "stop", "info", "calm"]] = field(default_factory=dict)
    """Color of each status on the screens."""
    terms: str = ""
    """Words that this product uses for things, for the AI model."""
    tools: dict[str, DemoTool] = field(default_factory=dict)
    _seed: Callable[[Db], None] | None = None
    _fresh: tuple[date, str] | None = None

    @property
    def name(self) -> str:
        return f"{self.product} (demo)"

    @property
    def instructions(self) -> str:
        return (
            f"A demo in the style of {self.product}, for the made-up company Contoso. It has no link to {self.vendor}, "
            f"and every person and record in it is invented. {self.about} {self.terms}"
        ).strip()

    def seed(self, fn: Callable[[Db], None]) -> Callable[[Db], None]:
        self._seed = fn
        return fn

    def read(self, title: str) -> Callable[[Callable[..., Record]], Callable[..., Record]]:
        """Adds a tool that only looks things up."""
        return self._tool(title, "read", True)

    def write(
        self, title: str, *, destructive: bool = False, idempotent: bool = False
    ) -> Callable[[Callable[..., Record]], Callable[..., Record]]:
        """Adds a tool that changes something. Destructive means that it deletes or cancels."""
        return self._tool(title, "destructive" if destructive else "write", idempotent)

    def _tool(self, title: str, access: Access, idempotent: bool):
        def keep(fn: Callable[..., Record]) -> Callable[..., Record]:
            self.tools[fn.__name__] = DemoTool(fn.__name__, title, access, fn, idempotent)
            return fn

        return keep

    def fresh(self, start: date) -> State:
        """The records of a system that nobody has changed yet."""
        if self._fresh is None or self._fresh[0] != start:
            assert self._seed is not None
            db = Db({}, start, start, colleague(SEAT))
            self._seed(db)
            self._fresh = (start, State(start, db._tables).dump())
        return State.load(self._fresh[1])
