"""What every demo system must do. A new system passes these tests before it ships."""

from __future__ import annotations

import asyncio
import json
import re
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import pytest

from demo_systems.__main__ import STUDIO_DATA, export
from demo_systems.desk import Desk
from demo_systems.host import build_server
from demo_systems.kit import Db, System
from demo_systems.shelf import MemoryShelf
from demo_systems.systems import SYSTEMS
from demo_systems.world import CUSTOMERS, PEOPLE, SEAT, SUPPLIERS, colleague, signed_in

# A Sunday at the end of a year, a leap day, and an ordinary Wednesday.
STARTS = (date(2026, 12, 27), date(2028, 2, 29), date(2027, 6, 16))
NAMES = {p.name for p in PEOPLE} | {n for c in CUSTOMERS for n, _ in c.contacts} | {s.contact for s in SUPPLIERS}
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?Z?)?$")

each_system = pytest.mark.parametrize("system", SYSTEMS, ids=lambda s: s.id)


def opened(system: System, start: date = STARTS[0], today: date | None = None) -> Db:
    return system.fresh(start).seen_by(colleague(SEAT), today or start)


def desk_for(system: System) -> Desk:
    return Desk(system, MemoryShelf(), lambda: STARTS[0], "09:00:00")


def run(desk: Desk, tool: str, arguments: dict[str, Any], name: str = SEAT) -> dict[str, Any]:
    return asyncio.run(desk.run(tool, arguments, name, ""))


def refused(result: dict[str, Any]) -> bool:
    return result.get("found") is False or result.get("done") is False


@each_system
def test_it_has_enough_to_show_and_to_do(system: System) -> None:
    access = [t.access for t in system.tools.values()]
    assert access.count("read") >= 6, "people mostly look things up"
    assert len(access) - access.count("read") >= 3, "a demo that can't change anything convinces nobody"
    assert len(system.screens) >= 2 and len(system.asks) >= 6
    assert 20 <= len(system.about) <= 200
    records = sum(len(rows) for rows in opened(system)._tables.values())
    assert records >= 40, "too few records to look like a real company"
    assert len(system.fresh(STARTS[0]).dump()) < 400_000


@each_system
def test_every_tool_explains_itself(system: System) -> None:
    async def listed():
        return [t.to_mcp_tool() for t in (await build_server(system, desk_for(system)).get_tools()).values()]

    tools = asyncio.run(listed())
    assert len({t.title for t in tools}) == len(tools)
    for t in tools:
        # Copilot shows mcp__<connection>__<tool> to AI models, and some of them stop at 64 characters. The longest
        # address that the Studio makes puts 22 of its own around these two names.
        assert re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{2,39}", t.name)
        assert len(system.id) + len(t.name) <= 42, t.name
        assert 50 <= len(t.description) <= 600, t.name
        assert t.annotations.readOnlyHint is (system.tools[t.name].access == "read")
        assert t.annotations.destructiveHint is (system.tools[t.name].access == "destructive")
        for name, value in t.inputSchema["properties"].items():
            assert value.get("description"), f"{t.name}: nothing says what {name} is for"


@each_system
def test_every_question_has_an_answer(system: System) -> None:
    for ask in system.asks:
        desk = desk_for(system)
        result = run(desk, ask.tool, ask.arguments(opened(system)))
        assert not refused(result), f"{ask.text} -> {result}"
        assert len(json.dumps(result)) < 24_000, f"{ask.text}: too much for a model to read"
        changed = asyncio.run(desk.data(SEAT, ""))["changed"]
        assert changed is (system.tools[ask.tool].access != "read"), ask.text


@each_system
def test_questions_cover_reading_and_changing(system: System) -> None:
    used = {system.tools[a.tool].access for a in system.asks}
    assert "read" in used and used & {"write", "destructive"}


@each_system
def test_reading_works_without_details_and_changes_nothing(system: System) -> None:
    for tool in system.tools.values():
        if tool.access != "read":
            continue
        try:
            before = json.dumps(opened(system)._tables)
            db = opened(system)
            tool.fn(db)
        except TypeError:
            continue  # It needs details, so one of the questions covers it.
        assert not db.changes and json.dumps(db._tables) == before, f"{tool.name} changed a record"


@each_system
def test_what_is_not_there_is_an_answer_and_not_a_failure(system: System) -> None:
    desk = desk_for(system)
    for ask in system.asks:
        arguments = ask.arguments(opened(system))
        text = next((k for k, v in arguments.items() if isinstance(v, str)), None)
        if text:
            result = run(desk, ask.tool, {**arguments, text: "zz-nothing-like-this-zz"})
            assert isinstance(result, dict)  # Any answer will do, as long as nothing is thrown.


@each_system
@pytest.mark.parametrize("start", STARTS, ids=str)
def test_the_records_are_the_same_every_time_and_make_sense(system: System, start: date) -> None:
    system._fresh = None
    first = system.fresh(start).dump()
    system._fresh = None
    assert system.fresh(start).dump() == first
    for table, rows in opened(system, start)._tables.items():
        for key, row in rows.items():
            for name, value in row.items():
                if isinstance(value, str) and re.match(r"^\d{4}-\d{2}-\d{2}", value):
                    assert ISO_DATE.match(value), f"{table}/{key}/{name}: {value}"
                    day = date.fromisoformat(value[:10])
                    assert abs((day - start).days) < 366 * 15, f"{table}/{key}/{name}: {value}"


@each_system
def test_every_screen_shows_real_fields(system: System) -> None:
    tables = opened(system)._tables
    for screen in system.screens:
        rows = [r for r in tables[screen.table].values() if all(r.get(k) == v for k, v in screen.only.items())]
        assert rows, f"{screen.title} is empty"
        assert 2 <= len(screen.columns) <= 7, screen.title
        for column in screen.columns:
            for field in filter(None, (column.field, column.under)):
                assert any(r.get(field) not in (None, "") for r in rows), f"{screen.title}: nothing has {field}"
            if column.kind == "person":
                people = {r[column.field] for r in rows if r.get(column.field)}
                assert people <= NAMES, f"{screen.title}: nobody is called {people - NAMES}"
        if screen.group:
            groups = {r.get(screen.group) for r in rows}
            assert not screen.order or groups <= set(screen.order), f"{screen.title}: {groups}"


@each_system
def test_the_skill_is_one_that_copilot_accepts(system: System) -> None:
    skill = system.skill
    assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", skill.name) and len(skill.name) <= 64
    assert skill.description.startswith("Use when the user asks") and len(skill.description) <= 1024
    assert 100 <= len(skill.body.split()) <= 900
    named = set(re.findall(r"`([a-z][A-Za-z0-9_]+)`", skill.body))
    assert named <= set(system.tools), f"the skill names tools that don't exist: {named - set(system.tools)}"
    assert named & {n for n, t in system.tools.items() if t.access != "read"}, "the skill never says how to change data"


@each_system
def test_whoever_signs_in_is_at_home(system: System) -> None:
    """The person in the seat sees their own name, their changes are kept under it, and the next person finds theirs."""
    desk = desk_for(system)
    mine = json.dumps(asyncio.run(desk.data("Ana Silva", "ana@example.test"))["tables"], ensure_ascii=False)
    assert SEAT not in mine and "Ana Silva" in mine
    for ask in system.asks:
        run(desk, ask.tool, ask.arguments(opened(system)), "Ana Silva")
    state = asyncio.run(desk.data("Ben Okoye", ""))
    theirs = json.dumps(state["tables"], ensure_ascii=False)
    assert "Ana Silva" not in theirs and SEAT not in theirs and "Ben Okoye" in theirs
    assert {c["by"] for c in state["changes"]} == {"Ana Silva"}


@each_system
@pytest.mark.parametrize("name", ["Megan Bowen", "Patti Fernandez", "Henrietta Mueller"])
def test_somebody_with_a_colleagues_name_takes_the_seat_too(system: System, name: str) -> None:
    """Microsoft's demo tenants have users who are called like people at Contoso. The questions have to work for all."""
    theirs, usual = desk_for(system), desk_for(system)
    for number, ask in enumerate(system.asks):
        answer = asyncio.run(theirs.ask(number, name, ""))
        assert not refused(answer), f"{ask.text} -> {answer}"
        asyncio.run(usual.ask(number, SEAT, ""))
    # Afterwards, somebody else finds the same records, with everybody under their own name.
    kept, expected = (asyncio.run(desk.data("Ben Okoye", ""))["tables"] for desk in (theirs, usual))
    assert kept == expected


def test_a_colleague_and_the_signed_in_person_swap_names() -> None:
    db = SYSTEMS[0].fresh(STARTS[0]).seen_by(signed_in("Patti Fernandez", "patti@example.test"), STARTS[0])
    assert (db.me.job, db.me.manager) == (colleague(SEAT).job, SEAT)
    assert db.person("me").email == "patti@example.test"
    assert db.person(SEAT).job == "President" and db.called("Patti Fernandez") == SEAT
    assert len({p.name for p in db.people}) == len(PEOPLE)


@each_system
def test_a_demo_that_is_weeks_old_still_works(system: System) -> None:
    for days in (1, 45):
        for ask in system.asks:
            db = opened(system, STARTS[0], STARTS[0] + timedelta(days=days))
            result = system.tools[ask.tool].fn(db, **ask.arguments(db))
            assert isinstance(result, dict)


def test_systems_have_different_names() -> None:
    assert len({s.id for s in SYSTEMS}) == len({s.product for s in SYSTEMS}) == len(SYSTEMS)
    assert all(re.fullmatch(r"[a-z][a-z0-9]{1,19}", s.id) for s in SYSTEMS)


def test_the_studio_knows_the_same_systems(tmp_path: Path) -> None:
    for path in export(tmp_path):
        known = (STUDIO_DATA / path.name).read_text(encoding="utf-8")
        assert known == path.read_text(encoding="utf-8"), "run: python -m demo_systems export"
