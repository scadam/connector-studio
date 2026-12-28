"""monday.com, as a demo: boards with groups of items, columns that each board chooses for itself, and updates."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT

LAUNCH = "Room Bar 2 launch"
CAMPAIGNS = "Marketing campaigns"
ONBOARDING = "Customer onboarding"
MOVE = "London office move"

system = System(
    id="monday",
    product="monday.com",
    vendor="monday.com Ltd.",
    area="Projects and teamwork",
    segment="both",
    about="Follow projects on boards, see who does what by when, and keep items and updates current.",
    terms=(
        "Work sits on boards. A board has groups, a group has items, and an item has a value in each column. People "
        "write updates on an item. A status is one of the labels that the board offers."
    ),
    screens=(
        Screen(
            LAUNCH,
            "items",
            (
                Column("Item", "name"),
                Column("Owner", "Owner", "person"),
                Column("Status", "Status", "status"),
                Column("Priority", "Priority", "status"),
                Column("Due date", "Due date", "date"),
                Column("Hours", "Hours", "number"),
            ),
            group="group",
            order=("This sprint", "Next up", "Done"),
            only={"board": LAUNCH},
        ),
        Screen(
            CAMPAIGNS,
            "items",
            (
                Column("Item", "name"),
                Column("Owner", "Owner", "person"),
                Column("Status", "Status", "status"),
                Column("Channel", "Channel"),
                Column("Budget", "Budget", "money"),
                Column("Launch date", "Launch date", "date"),
            ),
            group="group",
            order=("Running", "Planned", "Ideas"),
            only={"board": CAMPAIGNS},
        ),
        Screen(
            ONBOARDING,
            "items",
            (
                Column("Item", "name"),
                Column("Owner", "Owner", "person"),
                Column("Status", "Status", "status"),
                Column("Go-live date", "Go-live date", "date"),
                Column("Rooms", "Rooms", "number"),
            ),
            group="group",
            order=("New", "Setting up", "Live"),
            board=True,
            only={"board": ONBOARDING},
        ),
        Screen(
            MOVE,
            "items",
            (
                Column("Item", "name"),
                Column("Owner", "Owner", "person"),
                Column("Status", "Status", "status"),
                Column("Due date", "Due date", "date"),
                Column("Cost", "Cost", "money"),
            ),
            group="group",
            order=("Before the move", "Move week", "Afterwards"),
            only={"board": MOVE},
        ),
        Screen(
            "Updates",
            "updates",
            (Column("Update", "body", under="item"), Column("By", "by", "person"), Column("When", "at", "date")),
            sort="-at",
        ),
    ),
    asks=(
        Ask("What's on my plate this week?", "get_my_work"),
        Ask("How is the Room Bar 2 launch going?", "get_board_summary", {"board": LAUNCH}),
        Ask("What is stuck on the launch board, and why?", "get_board_items", {"board": LAUNCH, "status": "Stuck"}),
        Ask(
            "What did people say about the certification samples?",
            "get_item",
            {"item": "Certification samples to Trey Research"},
        ),
        Ask(
            "Add an item to the launch board: book the photographer, for Alex, due in two weeks.",
            "create_item",
            lambda db: {
                "board": LAUNCH,
                "name": "Book the photographer",
                "group": "Next up",
                "column_values": {
                    "Owner": "Alex Wilber",
                    "Due date": (db.today + timedelta(days=14)).isoformat(),
                    "Priority": "Medium",
                },
            },
        ),
        Ask(
            "Mark the price list as done and tell the team.",
            "change_item_column_values",
            {"item": "Price list and bundles", "column_values": {"Status": "Done"}},
        ),
        Ask("What changed on the campaigns board in the last week?", "get_board_activity", {"board": CAMPAIGNS}),
        Ask("Who has the most open work?", "list_users", {"with_open_items": True}),
    ),
    skill=Skill(
        name="project-boards",
        description=(
            "Use when the user asks about their work, projects or deadlines on monday.com boards, what is stuck or "
            "late, who owns something, or wants to add an item, change its status, owner or date, or post an update."
        ),
        body="""Help the person keep their projects moving on monday.com.

## Find out

- "My work" or "this week": call `get_my_work`. Start with what is late, then what is due this week.
- "How is it going?": call `get_board_summary`. Give the share that is done, what is stuck, and what is late.
- Before you explain why something is stuck, call `get_item` and read its updates. The reason is usually there.
- Use the names of boards, groups and labels exactly as the board has them. `get_board_info` lists them.

## Change something

1. Find the item first, so you change the right one.
2. Say what will change, from what to what, and wait for the person to agree.
3. Call `change_item_column_values`, `move_item_to_group` or `create_item`.
4. If others should know, offer to post an update with `create_update`. Write it as the person would: short, with the
   next step.

## How to answer

- Lead with the answer. Then list at most seven items, each with its owner, status and date.
- Say "two days late" instead of only giving the date.
- If a name matches several items, ask which one is meant.""",
    ),
    tones={
        "Done": "ok",
        "Live": "ok",
        "Running": "ok",
        "Working on it": "warn",
        "Stuck": "stop",
        "Critical": "stop",
        "High": "warn",
        "Medium": "info",
        "Low": "calm",
        "Waiting for review": "info",
        "Not started": "calm",
    },
)

STATUS = ["Not started", "Working on it", "Waiting for review", "Stuck", "Done"]
PRIORITY = ["Critical", "High", "Medium", "Low"]


def _column(title: str, kind: str, labels: list[str] | None = None) -> Record:
    return {"title": title, "type": kind, **({"labels": labels} if labels else {})}


BOARDS = (
    (
        LAUNCH,
        "Everything that has to happen before the second Room Bar goes on sale.",
        SEAT,
        ["This sprint", "Next up", "Done"],
        [
            _column("Owner", "people"),
            _column("Status", "status", STATUS),
            _column("Priority", "status", PRIORITY),
            _column("Due date", "date"),
            _column("Hours", "numbers"),
        ],
    ),
    (
        CAMPAIGNS,
        "What we run, where, and what it costs.",
        "Megan Bowen",
        ["Running", "Planned", "Ideas"],
        [
            _column("Owner", "people"),
            _column("Status", "status", STATUS),
            _column("Channel", "text"),
            _column("Budget", "numbers"),
            _column("Launch date", "date"),
        ],
    ),
    (
        ONBOARDING,
        "New customers, from the signed order to the first meeting in every room.",
        "Lidia Holloway",
        ["New", "Setting up", "Live"],
        [
            _column("Owner", "people"),
            _column("Status", "status", STATUS),
            _column("Go-live date", "date"),
            _column("Rooms", "numbers"),
        ],
    ),
    (
        MOVE,
        "Moving the London office two streets further in one weekend.",
        "Carla Mendes",
        ["Before the move", "Move week", "Afterwards"],
        [
            _column("Owner", "people"),
            _column("Status", "status", STATUS),
            _column("Due date", "date"),
            _column("Cost", "numbers"),
        ],
    ),
)

# Board, group, item, owner, status, then the other columns of that board in their order. Dates are days from today.
ITEMS = (
    (LAUNCH, "This sprint", "Certification samples to Trey Research", "Irvin Sayers", "Stuck", "Critical", -2, 12),
    (LAUNCH, "This sprint", "Firmware 2.1 release candidate", "Henrietta Mueller", "Working on it", "Critical", 6, 40),
    (LAUNCH, "This sprint", "Sign off the final design", "Grady Archie", "Waiting for review", "High", 3, 8),
    (LAUNCH, "This sprint", "Decide the launch colors", SEAT, "Not started", "High", 2, 3),
    (LAUNCH, "This sprint", "Price list and bundles", "Lidia Holloway", "Working on it", "High", 5, 10),
    (LAUNCH, "This sprint", "Installer guide, first draft", "Nina Okafor", "Working on it", "Medium", 9, 16),
    (LAUNCH, "Next up", "Approve the launch budget", SEAT, "Not started", "High", 10, 1),
    (LAUNCH, "Next up", "Packaging artwork", "Grady Archie", "Not started", "Medium", 17, 14),
    (LAUNCH, "Next up", "Demo units for ten customers", "Priya Raman", "Not started", "High", 20, 6),
    (LAUNCH, "Next up", "Train the service desk", "Samira Nasser", "Not started", "Medium", 24, 12),
    (LAUNCH, "Next up", "Press kit", "Alex Wilber", "Not started", "Medium", 31, 20),
    (LAUNCH, "Next up", "Launch event in Seattle", "Megan Bowen", "Working on it", "High", world.LAUNCH, 60),
    (LAUNCH, "Done", "Supplier contract with Litware", "Daniel Osei", "Done", "High", -14, 9),
    (LAUNCH, "Done", "Beta test with Woodgrove Bank", "Lidia Holloway", "Done", "High", -9, 35),
    (LAUNCH, "Done", "Drop test report", "Rosalind Meyer", "Done", "Medium", -20, 8),
    (CAMPAIGNS, "Running", "Quiet offices", "Megan Bowen", "Working on it", "LinkedIn", 18000, -12),
    (CAMPAIGNS, "Running", "Desk Dock back in stock", "Alex Wilber", "Stuck", "Email", 2500, -3),
    (CAMPAIGNS, "Running", "Webinar: rooms people like", "Nina Okafor", "Working on it", "Webinar", 6400, 8),
    (CAMPAIGNS, "Planned", "Room Bar 2 teaser", "Megan Bowen", "Not started", "Video", 32000, 27),
    (CAMPAIGNS, "Planned", "Air Monitor for schools", "Alex Wilber", "Waiting for review", "Events", 14500, 40),
    (CAMPAIGNS, "Planned", "Spring price offer", "Adele Vance", "Not started", "Stores", 9000, 66),
    (CAMPAIGNS, "Ideas", "Customer stories from three continents", "Nina Okafor", "Not started", "Website", 7000, 90),
    (CAMPAIGNS, "Ideas", "Trade-in for old headsets", "Adele Vance", "Not started", "Stores", 12000, 110),
    (ONBOARDING, "New", "Humongous Insurance", "Marcus Lee", "Not started", 38, 64),
    (ONBOARDING, "New", "Bellows College", "Isaiah Langer", "Working on it", 30, 42),
    (ONBOARDING, "Setting up", "Woodgrove Bank", "Lidia Holloway", "Working on it", 12, 120),
    (ONBOARDING, "Setting up", world.CITY_POWER, "Priya Raman", "Stuck", -4, 28),
    (ONBOARDING, "Setting up", "Alpine Ski House", "Sofia Keller", "Waiting for review", 5, 9),
    (ONBOARDING, "Live", "Northwind Traders", "Priya Raman", "Done", -33, 51),
    (ONBOARDING, "Live", "Relecloud", "Priya Raman", "Done", -61, 88),
    (MOVE, "Before the move", "Tell the landlord", "Carla Mendes", "Done", -25, 0),
    (MOVE, "Before the move", "Network in the new building", "Kenji Mori", "Working on it", 11, 24800),
    (MOVE, "Before the move", "Seating plan", "Emma Clarke", "Waiting for review", 7, 0),
    (MOVE, "Before the move", "Badge readers", "Felix Andersson", "Stuck", 1, 9100),
    (MOVE, "Move week", "Moving company", "Carla Mendes", "Working on it", world.LONDON_MOVE, 15600),
    (MOVE, "Move week", "Pack the demo room", "Nina Okafor", "Not started", world.LONDON_MOVE - 2, 400),
    (MOVE, "Afterwards", "Hand back the old keys", "Carla Mendes", "Not started", world.LONDON_MOVE + 8, 0),
    (MOVE, "Afterwards", "Welcome breakfast", "Emma Clarke", "Not started", world.LONDON_MOVE + 3, 850),
)

# Item, days ago, time, by, text
UPDATES = (
    ("Certification samples to Trey Research", 1, "15:20", "Irvin Sayers",
     "Trey Research never got the second parcel. They can still start on time if two more units leave today."),
    ("Certification samples to Trey Research", 0, "08:05", "Rosalind Meyer",
     "I have two units from the pilot run ready. Somebody has to approve the courier, about 180 dollars."),
    ("Firmware 2.1 release candidate", 2, "16:42", "Henrietta Mueller",
     "The echo in long rooms is gone. Two bugs are left, both about waking up from standby."),
    ("Sign off the final design", 3, "11:15", "Grady Archie",
     "New pictures are in the folder. The seam at the back is gone. I need a decision on the two colors by Friday."),
    ("Price list and bundles", 4, "09:30", "Lidia Holloway",
     "Finance agreed to 1,399 for the bar alone. The bundle with two speakers still needs a price."),
    ("Launch event in Seattle", 6, "14:00", "Megan Bowen",
     "The venue holds 180 people. They keep the date for us until the end of the month."),
    ("Desk Dock back in stock", 2, "10:10", "Alex Wilber",
     "On hold. The warehouse has only 38 docks, and the next delivery is three weeks away."),
    ("Quiet offices", 5, "13:25", "Megan Bowen",
     "412 leads so far at 31 dollars each. The film works better than the pictures."),
    (world.CITY_POWER, 1, "12:40", "Priya Raman",
     "Their security team wants the penetration test before anything goes on the network. Felix has the report."),
    ("Woodgrove Bank", 3, "17:05", "Lidia Holloway",
     "Two floors are done, three to go. Their feedback on the door displays is very good."),
    ("Badge readers", 2, "09:50", "Felix Andersson",
     "The supplier sent the wrong model. The right ones come next week."),
    ("Seating plan", 1, "16:30", "Emma Clarke",
     "Version 3 is ready for review. Sales would like to sit closer to the windows."),
)  # fmt: skip


@system.seed
def seed(db: Db) -> None:
    boards = []
    for n, (name, about, owner, groups, columns) in enumerate(BOARDS):
        boards.append(
            {
                "id": str(8412066110 + n * 7919),
                "name": name,
                "description": about,
                "workspace": "Contoso",
                "owner": owner,
                "groups": groups,
                "columns": columns,
            }
        )
    db.fill("boards", boards, key="id")
    items = []
    for n, (board, group, name, owner, status, *others) in enumerate(ITEMS):
        found = next(b for b in boards if b["name"] == board)
        values = dict(zip([c["title"] for c in found["columns"]], [owner, status, *others], strict=True))
        for column in found["columns"]:
            if column["type"] == "date":
                values[column["title"]] = db.workday(values[column["title"]])
        items.append(
            {
                "id": str(9120447308 + n * 1361),
                "name": name,
                "board": board,
                "group": group,
                **values,
                "created_at": db.moment(-40 + n % 17, "10:00"),
                "updated_at": db.moment(-(n * 5 % 11), f"{9 + n % 8:02}:{n * 7 % 60:02}"),
            }
        )
    db.fill("items", items, key="id")
    updates = []
    for n, (item, ago, clock, by, body) in enumerate(UPDATES):
        found = next(i for i in items if i["name"] == item)
        updates.append(
            {
                "id": str(3300518874 + n * 977),
                "item_id": found["id"],
                "item": item,
                "by": by,
                "at": db.moment(-ago, clock),
                "body": body,
            }
        )
        found["updated_at"] = max(found["updated_at"], db.moment(-ago, clock))
    db.fill("updates", updates, key="id")


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _board(db: Db, name: str) -> Record:
    return db.need("boards", name, "name", noun="board")


def _due(db: Db, item: Record) -> str | None:
    """The date that counts for an item. Boards name this column differently."""
    board = db.rows("boards", name=item["board"])[0]
    return next((item.get(c["title"]) for c in board["columns"] if c["type"] == "date"), None)


def _late(db: Db, item: Record) -> int:
    """Days past its date. Zero when it is done or still has time."""
    due = _due(db, item)
    return max(0, (db.today - date.fromisoformat(due)).days) if due and item["Status"] != "Done" else 0


def _shown(db: Db, item: Record) -> Record:
    late = _late(db, item)
    return {**without(item, "board", "created_at", "updated_at"), **({"days_late": late} if late else {})}


def _checked(db: Db, board: Record, values: Record) -> Record:
    """Column values as the board stores them. Refuses columns and labels that it doesn't have."""
    columns = {c["title"].casefold(): c for c in board["columns"]}
    checked: Record = {}
    for title, value in values.items():
        column = columns.get(title.strip().casefold())
        if not column:
            raise not_found(f"{board['name']} has no column '{title}'.", [c["title"] for c in board["columns"]])
        text = str(value).strip()
        if column["type"] == "people":
            checked[column["title"]] = db.person(text).name
        elif column["type"] == "status":
            label = next((x for x in column["labels"] if x.casefold() == text.casefold()), None)
            if not label:
                raise not_found(f"'{text}' is not a label of {column['title']}.", column["labels"])
            checked[column["title"]] = label
        elif column["type"] == "date":
            try:
                checked[column["title"]] = date.fromisoformat(text).isoformat()
            except ValueError:
                raise refuse(f"{column['title']} needs a date such as {db.today.isoformat()}.") from None
        elif column["type"] == "numbers":
            try:
                number = float(text.replace(",", ""))
            except ValueError:
                raise refuse(f"{column['title']} needs a number.") from None
            checked[column["title"]] = int(number) if number.is_integer() else number
        else:
            checked[column["title"]] = text
    return checked


def _group(board: Record, name: str) -> str:
    group = next((g for g in board["groups"] if g.casefold() == name.strip().casefold()), None)
    if not group:
        raise not_found(f"{board['name']} has no group '{name}'.", board["groups"])
    return group


# ---- Tools -----------------------------------------------------------------------------------------------------------


@system.read("List boards")
def list_boards(db: Db) -> Record:
    """List the boards in the workspace, with what each one is for, its owner and how many items it has. Use this first
    when the user names a project but not a board."""
    boards = [
        {**pick(b, "id", "name", "description", "owner"), "items": len(db.rows("items", board=b["name"]))}
        for b in db.rows("boards")
    ]
    return {"workspace": "Contoso", "boards": boards}


@system.read("Get board info")
def get_board_info(db: Db, board: Annotated[str, "Name or ID of the board."]) -> Record:
    """Get how a board is set up: its groups, its columns and the labels that each status column accepts. Use this
    before you create or change an item, so the names match."""
    return _board(db, board)


@system.read("Get board items")
def get_board_items(
    db: Db,
    board: Annotated[str, "Name or ID of the board."],
    group: Annotated[str, "Only items in this group. Leave empty for all groups."] = "",
    status: Annotated[str, "Only items with this status label, for example Stuck."] = "",
    owner: Annotated[str, 'Only items of this person. "me" means the signed-in person.'] = "",
    limit: Annotated[int, "How many items to return at most."] = 25,
) -> Record:
    """List the items on a board with the value of every column. Can be narrowed to a group, a status or an owner. Items
    past their date say how many days late they are."""
    found = _board(db, board)
    items = db.rows("items", board=found["name"])
    if group:
        items = [i for i in items if i["group"] == _group(found, group)]
    if status:
        label = _checked(db, found, {"Status": status})["Status"]
        items = [i for i in items if i["Status"] == label]
    if owner:
        name = db.person(owner).name
        items = [i for i in items if i["Owner"] == name]
    items.sort(key=lambda i: (found["groups"].index(i["group"]), _due(db, i) or "9999"))
    return {"board": found["name"], "total": len(items), "items": [_shown(db, i) for i in items[: max(1, limit)]]}


@system.read("Get an item")
def get_item(db: Db, item: Annotated[str, "Name or ID of the item."]) -> Record:
    """Get one item with all its column values and the updates that people wrote on it, newest first. Use this to find
    out why something is stuck or what was agreed."""
    found = db.need("items", item, "name", noun="item")
    updates = sorted(db.rows("updates", item_id=found["id"]), key=lambda u: u["at"], reverse=True)
    return {
        "board": found["board"],
        "item": {**_shown(db, found), **pick(found, "created_at", "updated_at")},
        "updates": [pick(u, "by", "at", "body") for u in updates],
    }


@system.read("Get my work")
def get_my_work(
    db: Db, person: Annotated[str, 'Whose work to show. "me" means the signed-in person.'] = "me"
) -> Record:
    """List a person's open items across all boards, sorted into late, due in the next seven days, and later. Answers
    questions such as "what do I have to do this week?"."""
    who = db.person(person)
    work: dict[str, list[Record]] = {"late": [], "next_seven_days": [], "later": []}
    mine = [i for i in db.rows("items", Owner=who.name) if i["Status"] != "Done"]
    for item in sorted(mine, key=lambda i: _due(db, i) or "9999"):
        due = _due(db, item)
        entry = {**pick(item, "id", "name", "board", "group", "Status", "Priority"), "due": due}
        if late := _late(db, item):
            work["late"].append({**entry, "days_late": late})
        elif due and date.fromisoformat(due) <= db.today + timedelta(days=7):
            work["next_seven_days"].append(entry)
        else:
            work["later"].append(entry)
    return {"person": who.name, "today": db.today.isoformat(), "open_items": len(mine), **work}


@system.read("Get board summary")
def get_board_summary(db: Db, board: Annotated[str, "Name or ID of the board."]) -> Record:
    """Summarize a board: how many items have each status, the share that is done, what is stuck, what is late, and how
    the open work is spread across people. Use this for "how is it going?"."""
    found = _board(db, board)
    items = db.rows("items", board=found["name"])
    by_status: dict[str, int] = {}
    by_owner: dict[str, int] = {}
    for item in items:
        by_status[item["Status"]] = by_status.get(item["Status"], 0) + 1
        if item["Status"] != "Done":
            by_owner[item["Owner"]] = by_owner.get(item["Owner"], 0) + 1
    late = sorted((i for i in items if _late(db, i)), key=lambda i: -_late(db, i))
    return {
        "board": found["name"],
        "items": len(items),
        "percent_done": round(100 * by_status.get("Done", 0) / max(1, len(items))),
        "by_status": by_status,
        "stuck": [pick(i, "id", "name", "Owner", "group") for i in items if i["Status"] == "Stuck"],
        "late": [{**pick(i, "id", "name", "Owner", "Status"), "days_late": _late(db, i)} for i in late],
        "open_items_by_owner": dict(sorted(by_owner.items(), key=lambda x: -x[1])),
    }


@system.read("Get board activity")
def get_board_activity(
    db: Db,
    board: Annotated[str, "Name or ID of the board."],
    days: Annotated[int, "How many days to look back."] = 7,
) -> Record:
    """List what happened on a board lately: items that changed and updates that people wrote, newest first."""
    found = _board(db, board)
    since = (db.today - timedelta(days=max(1, days))).isoformat()
    items = db.rows("items", board=found["name"])
    names = {i["id"] for i in items}
    events = [
        {"at": i["updated_at"], "what": "Item changed", "item": i["name"], "Status": i["Status"]}
        for i in items
        if i["updated_at"] >= since
    ]
    events += [
        {"at": u["at"], "what": "Update", "item": u["item"], "by": u["by"], "body": u["body"]}
        for u in db.rows("updates")
        if u["item_id"] in names and u["at"] >= since
    ]
    return {"board": found["name"], "since": since, "events": sorted(events, key=lambda e: e["at"], reverse=True)[:30]}


@system.read("Search monday.com")
def search(db: Db, text: Annotated[str, "Words to look for."]) -> Record:
    """Search boards, items and updates for words. Use this when the user remembers what something was about, but not
    where it is."""
    words = text.casefold().split()

    def matches(*parts: object) -> bool:
        line = " ".join(str(p) for p in parts).casefold()
        return bool(words) and all(w in line for w in words)

    return {
        "boards": [pick(b, "id", "name") for b in db.rows("boards") if matches(b["name"], b["description"])],
        "items": [
            pick(i, "id", "name", "board", "group", "Owner", "Status")
            for i in db.rows("items")
            if matches(i["name"], i["Owner"], i["board"])
        ][:15],
        "updates": [
            pick(u, "item_id", "item", "by", "at", "body") for u in db.rows("updates") if matches(u["body"], u["item"])
        ][:10],
    }


@system.read("List users")
def list_users(
    db: Db,
    name: Annotated[str, "Only people whose name contains this. Leave empty for everyone."] = "",
    with_open_items: Annotated[bool, "Only people who have open items, busiest first."] = False,
) -> Record:
    """List the people in the account with their job, team and number of open items. Use this to find the right owner or
    to see who has the most to do."""
    open_items: dict[str, int] = {}
    for item in db.rows("items"):
        if item["Status"] != "Done":
            open_items[item["Owner"]] = open_items.get(item["Owner"], 0) + 1
    people = [
        {"name": p.name, "email": p.email, "job": p.job, "team": p.department, "open_items": open_items.get(p.name, 0)}
        for p in db.people
        if name.casefold() in p.name.casefold()
    ]
    if with_open_items:
        people = sorted((p for p in people if p["open_items"]), key=lambda p: -p["open_items"])
    return {"total": len(people), "users": people[:40]}


@system.write("Create item")
def create_item(
    db: Db,
    board: Annotated[str, "Name or ID of the board."],
    name: Annotated[str, "Name of the item, as short as a task on a list."],
    group: Annotated[str, "Group to put it in. Leave empty for the first group of the board."] = "",
    column_values: Annotated[
        dict[str, str | float] | None,
        'Values by column title, for example {"Owner": "Alex Wilber", "Status": "Not started"}.',
    ] = None,
) -> Record:
    """Create an item on a board. Columns that you leave out start empty, the owner is the signed-in person and the
    status is "Not started"."""
    found = _board(db, board)
    if not name.strip():
        raise refuse("The item needs a name.")
    values = {"Owner": db.me.name, "Status": "Not started", **(column_values or {})}
    number = db.next_number("items")
    item = {
        "id": str(number),
        "name": name.strip()[:255],
        "board": found["name"],
        "group": _group(found, group) if group else found["groups"][0],
        **{c["title"]: None for c in found["columns"]},
        **_checked(db, found, values),
        "created_at": db.now,
        "updated_at": db.now,
    }
    return {"message": f"Created '{item['name']}' on {found['name']}.", "item": db.add("items", number, item)}


@system.write("Change column values", idempotent=True)
def change_item_column_values(
    db: Db,
    item: Annotated[str, "Name or ID of the item."],
    column_values: Annotated[
        dict[str, str | float],
        'New values by column title, for example {"Status": "Done", "Due date": "2027-01-15"}.',
    ],
) -> Record:
    """Change the values of an item, such as its status, owner, date, priority or budget. Only the columns that you name
    change."""
    found = db.need("items", item, "name", noun="item")
    values = _checked(db, _board(db, found["board"]), column_values)
    before = pick(found, *values)
    changed = db.change("items", found["id"], **values, updated_at=db.now)
    return {"message": f"Changed '{found['name']}'.", "before": before, "item": _shown(db, changed)}


@system.write("Move item to group", idempotent=True)
def move_item_to_group(
    db: Db,
    item: Annotated[str, "Name or ID of the item."],
    group: Annotated[str, "Name of the group on the same board."],
) -> Record:
    """Move an item to another group of its board, for example from "Next up" to "This sprint"."""
    found = db.need("items", item, "name", noun="item")
    to = _group(_board(db, found["board"]), group)
    changed = db.change("items", found["id"], group=to, updated_at=db.now)
    return {"message": f"Moved '{found['name']}' from {found['group']} to {to}.", "item": _shown(db, changed)}


@system.write("Post an update")
def create_update(
    db: Db,
    item: Annotated[str, "Name or ID of the item."],
    body: Annotated[str, "What to say. Everyone who follows the item sees it."],
) -> Record:
    """Post an update on an item in the name of the signed-in person. Use this to share progress, a decision or a
    question with the team."""
    found = db.need("items", item, "name", noun="item")
    if not body.strip():
        raise refuse("The update is empty.")
    number = db.next_number("updates")
    update = {
        "id": str(number),
        "item_id": found["id"],
        "item": found["name"],
        "by": db.me.name,
        "at": db.now,
        "body": body.strip()[:2000],
    }
    db.add("updates", number, update)
    return {"message": f"Posted on '{found['name']}'.", "update": update}


@system.write("Archive item", destructive=True)
def archive_item(db: Db, item: Annotated[str, "Name or ID of the item."]) -> Record:
    """Archive an item, which takes it off its board. Use this only when the user asks for it."""
    found = db.need("items", item, "name", noun="item")
    db.remove("items", found["id"])
    return {"message": f"Archived '{found['name']}'. It is no longer on {found['board']}."}
