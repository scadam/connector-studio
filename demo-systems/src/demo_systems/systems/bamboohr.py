"""BambooHR, as a demo: the people directory, time off, hiring, onboarding, goals, training and how happy people are."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated, Any

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse
from ..world import NEW_HIRE, PEOPLE, SEAT

system = System(
    id="bamboohr",
    product="BambooHR",
    vendor="Bamboo HR LLC",
    area="People and HR",
    segment="smb",
    about="See who's who and who's out, ask for time off, welcome new people, hire, and keep goals and training going.",
    terms=(
        "Time off is requested, approved, denied or canceled. A job opening has a hiring lead, and its candidates have "
        "a status and a star rating. A new hire gets a New Hire Packet and a list of onboarding tasks. eNPS says how "
        "likely people are to recommend working here."
    ),
    screens=(
        Screen(
            "Time Off",
            "time_off",
            (
                Column("Employee", "name", "person"),
                Column("Type", "type", under="employeeNote"),
                Column("From", "start", "date"),
                Column("To", "end", "date"),
                Column("Days", "amount", "number"),
                Column("Status", "status", "status"),
            ),
            sort="-start",
            only={"department": "Product"},
        ),
        Screen(
            "My Team",
            "employees",
            (
                Column("Name", "displayName", under="jobTitle"),
                Column("Location", "location"),
                Column("Reports to", "supervisor", "person"),
                Column("Hire date", "hireDate", "date"),
                Column("Birthday", "birthday"),
                Column("Vacation left", "vacationLeft", "number"),
            ),
            only={"department": "Product"},
        ),
        Screen(
            "Hiring",
            "candidates",
            (
                Column("Candidate", "applicant", under="source"),
                Column("Status", "status", "status"),
                Column("Rating", "rating", "number"),
                Column("Applied", "appliedDate", "date"),
            ),
            group="job",
        ),
        Screen(
            "Onboarding",
            "onboarding_tasks",
            (
                Column("Task", "task", under="note"),
                Column("Assigned to", "assignedTo"),
                Column("Due", "dueDate", "date"),
                Column("Status", "status", "status"),
            ),
            group="list",
            order=("Paperwork", "IT", "Team"),
        ),
        Screen(
            "Goals",
            "goals",
            (
                Column("Goal", "title"),
                Column("Employee", "employee", "person"),
                Column("Progress", "percentComplete", "percent"),
                Column("Due", "dueDate", "date"),
                Column("Status", "status", "status"),
            ),
            only={"department": "Product"},
        ),
    ),
    asks=(
        Ask("What's happening at Contoso today?", "get_whats_happening"),
        Ask("Who's out in the next two weeks?", "list_whos_out"),
        Ask("Which time off requests are waiting for me?", "list_time_off_requests", {"action": "approve"}),
        Ask(
            "Approve Irvin's days off and wish him luck with the move.",
            "update_time_off_request_status",
            {"request": "Irvin Sayers", "status": "approved", "note": "Good luck with the move!"},
        ),
        Ask("What's still open for Maya, and what has she told us about herself?", "get_new_hire_packet"),
        Ask(
            "Henrietta said yes to being Maya's buddy. Check that off.",
            "complete_onboarding_task",
            {"task": "Pick a buddy", "note": "Henrietta Mueller"},
        ),
        Ask("Who are the best candidates for the UX Researcher job?", "get_applications", {"job": "UX Researcher"}),
        Ask(
            "I'd like to take my volunteer day on Friday in two weeks.",
            "create_time_off_request",
            lambda db: _friday(db),
        ),
        Ask("Is anybody on my team behind on training?", "list_employee_trainings", {"employee": "my team"}),
        Ask("Are people happy here, and what do they wish for?", "get_employee_satisfaction"),
    ),
    skill=Skill(
        name="people-and-time-off",
        description=(
            "Use when the user asks about BambooHR: who somebody is, who's out, company news and celebrations, time "
            "off and balances, a new hire's packet and onboarding, job openings and candidates, goals, training or "
            "employee satisfaction, and when they want to request, approve, check off, rate or record something."
        ),
        body="""Help the person with the people side of work in BambooHR. Keep it warm and short.

## Find out

- "What's going on?": call `get_whats_happening`. Start with what needs them, then news, then birthdays.
- "Who's out?": call `list_whos_out`. Name the days, and say when a company holiday is among them.
- "Who is...?": call `get_employees_directory` for contact details, and `get_employee` for one person's record.
- Before they decide on time off, call `list_time_off_requests` with the action "approve". Tell them who else is out
  and what the note says. A wedding is not a day at the beach.
- For a new hire, call `get_new_hire_packet`. Say what is late, who has it, and one nice thing about the person.

## Change something

1. Look first, so that the right person, request or goal is meant.
2. Say in one sentence what you will do, and wait for a yes.
3. `create_time_off_request` asks for days off. `update_time_off_request_status` approves, denies or cancels. Offer a
   short, kind note, above all with a no.
4. `complete_onboarding_task` checks a task off, and `create_employee_training_record` records a training.
5. `update_applicant_status` moves a candidate on. Never tell a candidate anything yourself.
6. A goal with milestones moves when a milestone is done. Use `update_goal_progress` with the milestone's name.

## How to answer

- Lead with the answer, in everyday words. "Lidia is back on Thursday" beats a table.
- Comments about satisfaction are anonymous. Never guess who wrote one.""",
    ),
    tones={
        "requested": "warn",
        "approved": "ok",
        "denied": "stop",
        "canceled": "calm",
        "open": "warn",
        "complete": "ok",
        "in_progress": "info",
        "completed": "ok",
        "closed": "calm",
        "New": "info",
        "Reviewed": "info",
        "Schedule Phone Screen": "warn",
        "Phone Screened": "info",
        "Schedule Interview": "warn",
        "Interviewed": "info",
        "Checking References": "info",
        "Offer Sent": "warn",
        "Hired": "ok",
        "Not a Fit": "calm",
        "Hired Elsewhere": "calm",
    },
)

STATUSES = (
    "New", "Reviewed", "Schedule Phone Screen", "Phone Screened", "Schedule Interview", "Interviewed",
    "Checking References", "Offer Sent", "Hired", "Not a Fit", "Hired Elsewhere",
)  # fmt: skip
OVER = ("Hired", "Not a Fit", "Hired Elsewhere")

# Name, month, day, weekday. With a weekday (0 is Monday), it is the first such day from that date on.
HOLIDAYS = (
    ("New Year's Day", 1, 1, None), ("Memorial Day", 5, 25, 0), ("Independence Day", 7, 4, None),
    ("Labor Day", 9, 1, 0), ("Thanksgiving Day", 11, 22, 3), ("Day after Thanksgiving", 11, 23, 4),
    ("Christmas Eve", 12, 24, None), ("Christmas Day", 12, 25, None),
)  # fmt: skip

# In all lists below, dates are days from today.

# Employee, type, first day, working days, status, note from the employee, note from the manager
TIME_OFF = (
    (SEAT, "Vacation", -34, 4, "approved", "Long weekend, the whole family is coming.", ""),
    (SEAT, "Vacation", 19, 2, "denied", "There's a concert I would love to see.",
     "The board meets that day and wants to hear about the launch. Any other week is fine."),
    (SEAT, "Vacation", world.LAUNCH + 12, 6, "requested", "Recovering from the launch.", ""),
    ("Grady Archie", "Vacation", world.LAUNCH - 1, 4, "requested",
     "My brother is getting married and I'm the best man, so I can't move this one.", ""),
    ("Grady Archie", "Sick", -17, 2, "approved", "", "Get well soon!"),
    ("Irvin Sayers", "Vacation", 9, 2, "requested", "Moving into my new apartment.", ""),
    ("Irvin Sayers", "Vacation", -61, 5, "approved", "Off to see my parents.", ""),
    ("Lidia Holloway", "Vacation", 2, 3, "approved", "Three days without a screen.", "Enjoy! We'll manage."),
    ("Henrietta Mueller", "Vacation", 30, 5, "approved", "Hiking with my sister.", ""),
    ("Patti Fernandez", "Vacation", 13, 4, "approved", "", ""),
    ("Oliver Brandt", "Vacation", 0, 3, "approved", "", ""),
    ("Alex Wilber", "Vacation", 5, 2, "approved", "Seeing a band in Portland.", "Bring me a shirt!"),
    ("Nina Okafor", "Volunteer Day", 11, 1, "approved", "Reading hour at the library.", "Love this."),
    ("Walt Perkins", "Vacation", 4, 5, "approved", "Fishing with my brother.", ""),
    ("Samira Nasser", "Sick", -4, 1, "approved", "", ""),
    ("Kenji Mori", "Vacation", world.LONDON_MOVE + 6, 5, "approved", "After the network in London runs.", ""),
    ("Carla Mendes", "Vacation", world.LONDON_MOVE + 9, 5, "approved", "Once everybody has a desk again.", ""),
    ("Christie Cline", "Vacation", 16, 5, "requested", "Visiting family. Lynne covers the open orders.", ""),
    ("Megan Bowen", "Vacation", 23, 4, "requested", "My sister's wedding.", ""),
    ("Emma Clarke", "Vacation", 6, 2, "requested", "Moving my son into his first apartment.", ""),
)  # fmt: skip

# Title, posted by, day, text
NEWS = (
    ("Say hello to Maya", "Emma Clarke", -2,
     "Maya Fischer joins the product team in Munich on {hire}. She writes firmware, rides her bike in any weather and "
     "never says no to salted licorice. Drop her a note!"),
    ("We're moving in London", "Carla Mendes", -5,
     "Two streets further, over the weekend of {move}. Please pack your desk by Friday noon. The coffee machine "
     "comes with us, I promise."),
    ("Please hand in spare Desk Docks", "Daniel Osei", -7,
     "We sell them faster than we get them, and only 38 are left. If one sits in a drawer, bring it back. New ones "
     "arrive around {dock}."),
    ("Thank you for your answers", "Diego Siciliani", -12,
     "31 of 38 people took part in the satisfaction survey, and our eNPS went from 29 to 39. You asked most for fewer "
     "meetings on Fridays. We'll try that from next month."),
    ("Room Bar 2 has a date", "Megan Bowen", -15,
     "It goes on sale on {launch}. We celebrate in Seattle, and every other office gets the stream and a cake."),
    ("No, HR didn't write that mail", "Felix Andersson", -19,
     "A mail about pay slips is going around, and it isn't ours. We never ask for your password. Report it, then "
     "delete it."),
    ("A day to help out", "Diego Siciliani", -40,
     "From now on everybody has one paid Volunteer Day a year. Request it like any other time off."),
)  # fmt: skip

# Job, status, hiring lead, department, location, posted
JOBS = (
    (world.NEW_HIRE_JOB, "Filled", SEAT, "Product", world.NEW_HIRE_CITY, -78),
    ("UX Researcher", "Open", SEAT, "Product", "San Diego", -46),
    ("Account Executive", "Open", "Priya Raman", "Sales", "London", -38),
    ("Quality Engineer", "Open", "Lee Gu", "Manufacturing", "Louisville", -29),
    ("Facilities Coordinator", "Open", "Carla Mendes", "Operations", "London", -17),
    ("Retail Buyer", "On Hold", "Adele Vance", "Retail", "Seattle", -61),
    ("Project Coordinator", "Draft", SEAT, "Product", "Seattle", None),
)

# Job, candidate, status, stars, source, applied, last change, comments
CANDIDATES = (
    ("UX Researcher", "Tessa Lindholm", "Offer Sent", 5, "Referral: Grady Archie", -40, -1,
     (("Grady Archie", "We worked together before. She makes shy people talk."),
      (SEAT, "Best interview so far. She has another offer, so let's be quick."))),
    ("UX Researcher", "Caleb Norwood", "Interviewed", 4, "Careers page", -33, -3,
     (("Lidia Holloway", "Asked better questions than we did. New to hardware, but learns fast."),)),
    ("UX Researcher", "Mina Takase", "Interviewed", 3, "Careers page", -30, -6,
     (("Grady Archie", "Beautiful portfolio. I missed examples from real homes and offices."),)),
    ("UX Researcher", "Mateo Quiroga", "Schedule Phone Screen", 4, "Agency", -21, -9,
     (("Yusuf Demir", "Has been waiting for our call for over a week."),)),
    ("UX Researcher", "Hannah Thorsby", "New", None, "Careers page", -2, -2, ()),
    ("UX Researcher", "Dev Rastogi", "New", None, "Job board", -4, -4, ()),
    ("UX Researcher", "Ines Caldeira", "Hired Elsewhere", 4, "Job board", -36, -12, ()),
    ("Account Executive", "Rory Kessler", "Checking References", 5, "Referral: Priya Raman", -29, -4,
     (("Priya Raman", "One reference called back within the hour, and couldn't stop talking."),)),
    ("Account Executive", "Beate Hollerbach", "Schedule Interview", 4, "Agency", -25, -5, ()),
    ("Account Executive", "Emeka Sowande", "Reviewed", 3, "Careers page", -9, -2, ()),
    ("Quality Engineer", "Freya Nilsen", "Phone Screened", 4, "Job board", -18, -3,
     (("Rosalind Meyer", "Knows our measuring tools. Would need help with the move to Louisville."),)),
    ("Quality Engineer", "Davor Lukanic", "New", None, "Careers page", -1, -1, ()),
    ("Facilities Coordinator", "Grace Tilley", "Offer Sent", 4, "Agency", -15, -2,
     (("Carla Mendes", "Could start before the move. That would save my month."),)),
    ("Facilities Coordinator", "Owen Radcliffe", "Interviewed", 3, "Careers page", -14, -6, ()),
    (world.NEW_HIRE_JOB, NEW_HIRE, "Hired", 5, "Careers page", -70, -18,
     ((SEAT, "Took a speaker apart in the interview, and put it back together. Yes, please."),)),
    (world.NEW_HIRE_JOB, "Stefan Ziegert", "Not a Fit", 3, "Agency", -66, -31,
     (("Yusuf Demir", "Good engineer, but he wants to work from Hamburg only."),)),
)  # fmt: skip

# List, task, who, due, done, note
ONBOARDING = (
    ("Paperwork", "Sign the contract", NEW_HIRE, -12, -15, "Signed on her phone, on a train."),
    ("Paperwork", "Fill in the New Hire Packet", NEW_HIRE, -3, -4, ""),
    ("Paperwork", "Tell payroll about the start date", "Emma Clarke", 3, -2, ""),
    ("Paperwork", "Upload a photo for the badge", NEW_HIRE, 7, None, ""),
    ("IT", "Order a laptop", "Samira Nasser", -1, None, "Chosen, but not ordered yet."),
    ("IT", "Set up mail and accounts", "Samira Nasser", 9, None, ""),
    ("Team", "Pick a buddy", SEAT, 3, None, "Somebody in Munich would be best."),
    ("Team", "Plan the first week", SEAT, 10, None, ""),
    ("Team", "Put a plant and a card on the desk", "Sofia Keller", 13, None, ""),
    ("Team", "Lunch with the Munich office", "Henrietta Mueller", 14, None, "Table for eight, Maya eats no meat."),
)  # fmt: skip
KNOW_YOU = {
    "What should we call you?": "Maya. My grandmother is the only one who says Maja.",
    "What do you do on a free Saturday?": "I ride my bike along the river, or repair it.",
    "What should always be in the kitchen?": "Salted licorice. I know, I know.",
    "Something nobody would guess?": "I once fixed a cash register in the middle of a flea market.",
}

# Employee, goal, percent, due, status, milestones that are done or not, comments with who and when
GOALS = (
    (SEAT, "Get Room Bar 2 out the door", 0, world.LAUNCH, "in_progress",
     {"Beta test with Woodgrove Bank": True, "Final design signed off": False, "Certification passed": False,
      "Launch event in Seattle": False},
     (("Patti Fernandez", -8, "Two weeks before the date I'd like a clear yes or no from you."),)),
    (SEAT, "Everybody on the team takes a real vacation", 60, 90, "in_progress", {},
     ((SEAT, -20, "Three of five so far. Grady, you're next."),)),
    (SEAT, "Hire a second developer in Munich", 100, -10, "completed", {}, (("Diego Siciliani", -17, "Well done!"),)),
    ("Lidia Holloway", "Bring Woodgrove Bank live on five floors", 0, 12, "in_progress",
     {"Floor 3": True, "Floor 4": True, "Floor 5": False, "Floor 8": False, "Floor 9": False},
     (("Lidia Holloway", -3, "They love the door displays. Floor 5 is up next."),)),
    ("Lidia Holloway", "Ten orders before the launch", 40, world.LAUNCH, "in_progress", {}, ()),
    ("Irvin Sayers", "Keep the launch plan on time", 50, world.LAUNCH, "in_progress", {},
     (("Irvin Sayers", -1, "Two days behind, because a parcel got lost in the mail."),)),
    ("Irvin Sayers", "Pass the project management exam", 45, 96, "in_progress", {}, ()),
    ("Grady Archie", "One look for all our packaging", 0, 40, "in_progress",
     {"Pick two colors": True, "New box for the headset": False, "New box for Room Bar 2": False}, ()),
    ("Grady Archie", "Learn motion design", 10, 120, "in_progress", {}, ()),
    ("Henrietta Mueller", "Firmware 2.1 without the echo", 80, 6, "in_progress", {},
     (("Samira Nasser", -6, "The service desk says thank you already."),)),
    ("Henrietta Mueller", "Give a talk at a meetup", 0, 75, "in_progress", {}, ()),
    ("Megan Bowen", "180 guests at the launch event", 25, world.LAUNCH, "in_progress", {}, ()),
    ("Alex Wilber", "500 leads from Quiet offices", 82, 20, "in_progress", {}, ()),
    ("Carla Mendes", "Move London in one weekend", 0, world.LONDON_MOVE, "in_progress",
     {"Tell the landlord": True, "Book the movers": True, "Badge readers work": False, "Everybody has a seat": False},
     ()),
    ("Adele Vance", "Two store corners for meeting rooms", 50, 70, "in_progress", {}, ()),
    ("Diego Siciliani", "eNPS above 40", 90, 170, "in_progress", {},
     (("Diego Siciliani", -12, "39 after the last survey."),)),
)  # fmt: skip

# Training, category, required, months until it has to be renewed, may people mark it as done themselves
TRAININGS = (
    ("Security basics", "Company", True, 12, True),
    ("Respect at work", "Company", True, 24, False),
    ("Fair interviews", "Managers", False, 0, True),
    ("First aid", "Safety", False, 24, False),
    ("Presenting to customers", "Skills", False, 0, True),
)
# Employee, training, day, note
TRAINED = (
    (SEAT, "Fair interviews", -210, "Changed how I ask about gaps in a resume."),
    ("Lidia Holloway", "Presenting to customers", -88, ""),
    ("Irvin Sayers", "First aid", -300, "First aider for the third floor."),
    ("Walt Perkins", "First aid", -420, "First aider for the night shift."),
    ("Carla Mendes", "First aid", -150, "First aider in London."),
    ("Priya Raman", "Presenting to customers", -365, ""),
)
# Day, promoters, passives, detractors, invited, comments
SURVEYS = (
    (-12, 17, 9, 5, 38, (
        "Fewer meetings on Fridays, please.", "I hope the new London office has quiet rooms.",
        "Tell us earlier when priorities change.", "I can say what I think here, and nobody rolls their eyes.",
        "I finish my week on Saturday, because Friday is full of calls.",
    )),
    (-194, 15, 10, 6, 37, ("The Volunteer Day idea is great. Do it!", "Too many tools for the same thing.")),
    (-376, 13, 9, 7, 34, ("Onboarding was a bit lonely.",)),
    (-558, 12, 10, 9, 33, ("More room to try things out.",)),
)  # fmt: skip

# ---- Seed and helpers ------------------------------------------------------------------------------------------------


def _friday(db: Db) -> Record:
    """A volunteer day on Friday in two weeks."""
    friday = db.today + timedelta(days=18 - db.today.weekday())
    return {"start": friday.isoformat(), "type": "Volunteer Day", "note": "Planting trees with the neighbors."}


def _short(day: str) -> str:
    return f"{date.fromisoformat(day):%B} {date.fromisoformat(day).day}"


def _age(db: Db, day: str) -> int:
    """Days since a day. Below zero, it is still to come."""
    return (db.today - date.fromisoformat(day)).days


def _date(db: Db, text: str, otherwise: date) -> date:
    try:
        day = date.fromisoformat(text.strip()) if text.strip() else otherwise
        if abs((day - db.today).days) < 1000:
            return day
    except ValueError:
        pass
    raise refuse(f"I need a date in this or the next years, such as {db.today.isoformat()}.")


def _workdays(db: Db, first: date, last: date) -> list[str]:
    """The days that count as time off. Weekends and company holidays are free anyway."""
    free = {h["start"] for h in db.rows("holidays")}
    days = (first + timedelta(days=n) for n in range((last - first).days + 1))
    return [d.isoformat() for d in days if d.weekday() < 5 and d.isoformat() not in free]


def _workday(db: Db, offset: int) -> str:
    """A working day that many days from today. It moves away from weekends and holidays, but never across today."""
    day, some = db.start + timedelta(days=offset), timedelta(days=9)
    return _workdays(db, day - some, day)[-1] if offset < 0 else _workdays(db, day, day + some)[0]


def _filled(record: Record) -> Record:
    return {name: value for name, value in record.items() if value not in ("", None, [], {})}


def _employee(db: Db, who: str) -> Record:
    """An employee by name, email, ID or employee number. Unlike the colleagues, this includes the new hire."""
    text = str(db.me.number) if who.strip().casefold() in ("", "me", "myself") else who
    return db.need("employees", text, "displayName", "workEmail", "employeeNumber", noun="employee")


def _visible(db: Db, who: str, what: str) -> Record:
    """One employee, if the signed-in person may see this about them: their own, their team's, or as HR."""
    employee = _employee(db, who)
    if db.me.name not in (employee["displayName"], employee["supervisor"]) and db.me.department != "Human Resources":
        raise refuse(f"You can see {what} for yourself and for your own team, but not for {employee['displayName']}.")
    return employee


def _several(db: Db, who: str, what: str) -> list[Record]:
    team = who.strip().casefold() in ("my team", "team")
    return db.rows("employees", supervisor=db.me.name) if team else [_visible(db, who, what)]


def _off(db: Db, first: str, last: str, **equal: Any) -> list[Record]:
    """Requests between two days, unless they were denied or canceled."""
    return [
        r
        for r in sorted(db.rows("time_off", **equal), key=lambda r: r["start"])
        if r["status"] in ("requested", "approved") and r["start"] <= last and r["end"] >= first
    ]


def _balance(db: Db, employee: Record, kind: str) -> Record:
    """Days of one type: what is there, what is planned, and what somebody can still ask for."""
    days = {"scheduled": 0, "requested": 0, "taken": 0, "usedYearToDate": 0}
    for r in _off(db, "0", "9", name=employee["displayName"], type=kind):
        over = r["status"] == "approved" and r["start"] <= db.today.isoformat()
        days["taken" if over else "scheduled" if r["status"] == "approved" else "requested"] += r["amount"]
        days["usedYearToDate"] += r["amount"] if over and r["start"][:4] == str(db.today.year) else 0
    balance = employee["allowance"][kind] - days.pop("taken")
    left = balance - days["scheduled"] - days["requested"]
    return {"name": kind, "units": "days", "balance": balance, "left": left, **days}


def _settle(db: Db, name: str) -> None:
    """Keeps the vacation days on the team page in step with the requests."""
    employee = _employee(db, name)
    db.change("employees", employee["id"], vacationLeft=_balance(db, employee, "Vacation")["left"])


def _percent(goal: Record) -> int:
    """How far a goal is. With milestones, that is the share of them that is done."""
    done = list(goal["milestones"].values())
    return round(100 * sum(done) / len(done)) if done else goal["percentComplete"]


def _fill(db: Db, table: str, first: int, fields: str, rows: Any) -> list[Record]:
    """Fills a table from tuples, with IDs from the first one on. A star marks a day."""
    records = []
    for n, row in enumerate(rows):
        record = {"id": str(first + n)}
        for field, value in zip(fields.split(), row, strict=True):
            starred = field.endswith("*") and value is not None
            record[field.rstrip("*")] = _workday(db, value) if starred else value
        records.append(record)
    db.fill(table, records, key="id")
    return records


def _people(db: Db) -> dict[str, Record]:
    divisions = {"US": "North America", "GB": "Europe", "DE": "Europe", "SG": "Asia Pacific"}
    number, job, city = PEOPLE[-1].number + 1, world.NEW_HIRE_JOB, world.NEW_HIRE_CITY
    maya = world.Colleague(number, NEW_HIRE, job, "Product", city, SEAT, -world.NEW_HIRE_START, 3)
    employees = [
        {
            "id": str(p.number - 20900),
            "employeeNumber": str(p.number),
            "displayName": p.name,
            "jobTitle": p.job,
            "department": p.department,
            "division": divisions[p.site.code],
            "location": p.city,
            "supervisor": p.manager,
            "hireDate": db.workday(-p.joined) if p is maya else db.day(-p.joined),
            "employmentStatus": "Full-Time",
            "workEmail": p.email,
            "workPhone": "" if p is maya else f"555-01{p.number % 100:02}",
            "birthday": _short(db.day(p.number * 89 % 365)),
            "allowance": {"Vacation": 9 + p.number * 3 % 8 + p.number % 2 / 2, "Sick": 6, "Volunteer Day": 1},
        }
        for p in (*PEOPLE, maya)
    ]
    db.fill("employees", employees, key="id")
    return {e["displayName"]: e for e in employees}


@system.seed
def seed(db: Db) -> None:
    people = _people(db)
    holidays: dict[str, str] = {}
    for year in (db.start.year - 1, db.start.year, db.start.year + 1):
        for name, month, number, weekday in HOLIDAYS:
            day = date(year, month, number)
            day += timedelta(days=0 if weekday is None else (weekday - day.weekday()) % 7)
            while day.weekday() > 4 or day.isoformat() in holidays:
                day += timedelta(days=1)
            holidays[day.isoformat()] = name
    _fill(db, "holidays", 901, "start name", [(day, name) for day, name in holidays.items() if day > db.day(-120)])

    fields = "name type start amount status employeeNote managerNote"
    for n, r in enumerate(_fill(db, "time_off", 1348, fields, TIME_OFF)):
        first = date.fromisoformat(db.workday(r["start"]))
        days = _workdays(db, first, first + timedelta(days=30))[: r["amount"]]
        asked = min(first, db.start) - timedelta(days=9 + n % 6)
        if r["status"] == "requested" or r["type"] == "Sick":
            asked = first if r["type"] == "Sick" else db.start - timedelta(days=2 + n % 5)
        r |= {"start": days[0], "end": days[-1], "created": asked.isoformat()}
        r |= {"department": people[r["name"]]["department"], "approver": people[r["name"]]["supervisor"]}
    for name in people:
        _settle(db, name)

    move = db.start + timedelta(days=world.LONDON_MOVE)
    dates = {"move": (move + timedelta(days=5 - move.weekday())).isoformat(), "launch": db.day(world.LAUNCH)}
    dates |= {"dock": _workday(db, world.DOCK_DELIVERY), "hire": people[NEW_HIRE]["hireDate"]}
    for a in _fill(db, "announcements", 55, "title postedBy date* text", NEWS):
        a["text"] = a["text"].format(**{name: _short(day) for name, day in dates.items()})
    _fill(db, "job_openings", 31, "title status hiringLead department location postedDate*", JOBS)
    fields = "job applicant status rating source appliedDate* lastUpdated* comments"
    for c in _fill(db, "candidates", 512, fields, CANDIDATES):
        c["comments"] = [{"by": by, "comment": text} for by, text in c["comments"]]
    for task in _fill(db, "onboarding_tasks", 740, "list task assignedTo dueDate* completedDate* note", ONBOARDING):
        task |= {"employee": NEW_HIRE, "status": "complete" if task["completedDate"] else "open"}
    packet = {"status": "completed", "contact": "Emma Clarke", "location": "Munich office", "arriveByTime": "9:30 AM"}
    packet |= {"sentDate": _workday(db, -14), "completedDate": _workday(db, -4), "getToKnowYou": KNOW_YOU}
    db.fill("new_hire_packets", [{"id": "27", "employee": NEW_HIRE, **packet}], key="id")
    for g in _fill(db, "goals", 204, "employee title percentComplete dueDate* status milestones comments", GOALS):
        g |= {"department": people[g["employee"]]["department"], "percentComplete": _percent(g)}
        g["comments"] = [{"by": by, "date": db.day(day), "comment": text} for by, day, text in g["comments"]]

    fields = "name category required monthsUntilRenewal employeesCanMarkComplete"
    _fill(db, "training_types", 11, fields, TRAININGS)
    late = {SEAT: -371, "Grady Archie": -392}
    done = [(p.name, "Security basics", late.get(p.name, -10 - p.number * 47 % 345), "") for p in PEOPLE]
    done += [(p.name, "Respect at work", -15 - p.number * 31 % 690, "") for p in PEOPLE]
    joined = {p.name: 7 - p.joined for p in PEOPLE}
    rows = [(name, training, max(day, joined[name]), note) for name, training, day, note in (*done, *TRAINED)]
    _fill(db, "training_records", 3001, "employee training completed* notes", rows)
    for s in _fill(db, "surveys", 5, "date* promoters passives detractors invited comments", SURVEYS):
        answers = s["promoters"] + s["passives"] + s["detractors"]
        s |= {"answers": answers, "eNPS": round(100 * (s["promoters"] - s["detractors"]) / answers)}


def _days(amount: float) -> str:
    return f"{amount:g} day{'' if amount == 1 else 's'}"


def _line(request: Record) -> str:
    until = "" if request["end"] == request["start"] else f" to {_short(request['end'])}"
    return f"{request['name']}, {request['type']}, {_days(request['amount'])}, {_short(request['start'])}{until}"


def _shown(db: Db, request: Record) -> Record:
    """A request with its notes. While it waits, it also says who else is out and how many days would be left."""
    shown = pick(request, "id", "name", "type", "start", "end", "amount", "status", "created", "approver")
    shown["notes"] = _filled({"employee": request["employeeNote"], "manager": request["managerNote"]})
    if request["status"] == "requested":
        others = _off(db, request["start"], request["end"], department=request["department"])
        shown["alsoOut"] = [_line(r) for r in others if r["id"] != request["id"]] or "Nobody else in the department"
        shown["daysLeftAfterwards"] = _balance(db, _employee(db, request["name"]), request["type"])["left"]
    return _filled(shown)


def _trainings(db: Db, name: str) -> Record:
    """Somebody's trainings: what is past due, what has to be renewed within two months, and what is done."""
    found: Record = {"employee": name, "pastDue": [], "dueSoon": [], "completed": []}
    for kind in db.rows("training_types"):
        records = db.rows("training_records", employee=name, training=kind["name"])
        if records:
            last = max(records, key=lambda r: r["completed"])
            entry, late = _filled(pick(last, "training", "completed", "notes")), -999
            if kind["required"]:
                renew = date.fromisoformat(last["completed"]) + timedelta(
                    days=round(kind["monthsUntilRenewal"] * 30.44)
                )
                entry["renewBy"], late = renew.isoformat(), (db.today - renew).days
            if late > 0:
                entry["daysLate"] = late
            found["pastDue" if late > 0 else "dueSoon" if late > -60 else "completed"].append(entry)
    return _filled(found)


# ---- Tools that read -------------------------------------------------------------------------------------------------


@system.read("See what's happening")
def get_whats_happening(db: Db) -> Record:
    """Show the home page of the signed-in person: what needs them, such as requests, onboarding tasks and trainings,
    who's out today, the latest company news, and birthdays and work anniversaries of the next two weeks."""
    me, today = db.me.name, db.today.isoformat()
    needs = [f"Time off to decide: {_line(r)}" for r in db.rows("time_off", approver=me, status="requested")]
    tasks = db.rows("onboarding_tasks", assignedTo=me, status="open")
    needs += [f"Onboarding of {t['employee']}: {t['task']}, due {_short(t['dueDate'])}" for t in tasks]
    late = _trainings(db, me).get("pastDue", [])
    needs += [f"Training past due: {t['training']}, {t['daysLate']} days late" for t in late]
    parties = []
    for day in [(db.today + timedelta(days=n)).isoformat() for n in range(15)]:
        for e in db.rows("employees"):
            years = int(day[:4]) - int(e["hireDate"][:4])
            if e["birthday"] == _short(day):
                parties.append(f"{_short(day)}: {e['displayName']}'s birthday")
            if years > 0 and e["hireDate"][5:] == day[5:]:
                parties.append(f"{_short(day)}: {e['displayName']}, {years} years at Contoso")
    news = sorted(db.rows("announcements"), key=lambda a: a["date"], reverse=True)
    return {
        "today": today,
        "needsYou": needs or "Nothing. You're all caught up.",
        "outToday": [r["name"] for r in _off(db, today, today, status="approved")] or "Nobody",
        "news": [pick(a, "date", "title", "postedBy", "text") for a in news[:5]],
        "celebrations": parties,
    }


@system.read("Search the directory")
def get_employees_directory(
    db: Db,
    search: Annotated[str, "A name, job title, email or phone number, or a part of it. Leave empty for everyone."] = "",
    department: Annotated[str, "Only this department, for example Marketing."] = "",
    location: Annotated[str, "Only this city, for example London."] = "",
) -> Record:
    """Look people up in the company directory: name, job title, department, location, email, phone and who they report
    to. Use this for "who is", "who works in" and "how do I reach" questions."""
    words = search.casefold().split()
    found = [
        e
        for e in db.rows("employees")
        if all(w in f"{e['displayName']} {e['jobTitle']} {e['workEmail']} {e['workPhone']}".casefold() for w in words)
        and department.strip().casefold() in e["department"].casefold()
        and location.strip().casefold() in f"{e['location']} {e['division']}".casefold()
    ]
    if search.strip() and not found:
        _employee(db, search)
    fields = ("id", "displayName", "jobTitle", "department", "location", "workEmail", "workPhone", "supervisor")
    return {"total": len(found), "employees": [_filled(pick(e, *fields)) for e in found[:25]]}


@system.read("Open an employee record")
def get_employee(db: Db, employee: Annotated[str, 'Name, email or ID. "me" is the signed-in person.'] = "me") -> Record:
    """Get one person's record: job, department, division, manager, hire date, time with the company, birthday, direct
    reports and whether they're out today. Pay isn't part of it."""
    e, today = _employee(db, employee), db.today.isoformat()
    days = _age(db, e["hireDate"])
    out = _off(db, today, today, name=e["displayName"], status="approved")
    team = db.rows("employees", supervisor=e["displayName"])
    return {
        **_filled({name: value for name, value in e.items() if name not in ("allowance", "vacationLeft")}),
        "timeWithUs": f"{days // 365} years, {days % 365 // 30} months" if days >= 0 else f"Starts in {-days} days",
        "directReports": [f"{r['displayName']}, {r['jobTitle']}" for r in team],
        **({"outUntil": out[0]["end"]} if out else {}),
    }


@system.read("See who's out")
def list_whos_out(
    db: Db,
    start: Annotated[str, "First day, such as 2027-01-11. Leave empty for today."] = "",
    end: Annotated[str, "Last day. Leave empty for two weeks after the first day."] = "",
    my_team_only: Annotated[bool, "Only the signed-in person's direct reports."] = False,
) -> Record:
    """See who's out of the office between two days, and which company holidays fall in that time. Only approved time
    off counts. Use this before you plan a meeting or a visit."""
    first = _date(db, start, db.today)
    last = _date(db, end, first + timedelta(days=14)).isoformat()
    team = {e["displayName"] for e in db.rows("employees", supervisor=db.me.name)}
    out = [
        {"type": "timeOff", **pick(r, "name", "start", "end")}
        for r in _off(db, first.isoformat(), last, status="approved")
        if not my_team_only or r["name"] in team
    ]
    free = [h for h in db.rows("holidays") if first.isoformat() <= h["start"] <= last]
    out += [{"type": "holiday", "name": h["name"], "start": h["start"], "end": h["start"]} for h in free]
    return {"start": first.isoformat(), "end": last, "whosOut": sorted(out, key=lambda entry: entry["start"])[:60]}


@system.read("List time off requests")
def list_time_off_requests(
    db: Db,
    action: Annotated[str, '"approve" for what waits for the signed-in person, or "view" for all requests.'] = "view",
    employee: Annotated[str, 'Whose requests to view: "me", somebody on your team, or "my team".'] = "me",
    status: Annotated[str, "Only requested, approved, denied or canceled. Leave empty for all."] = "",
) -> Record:
    """List time off requests with dates, notes and status. With the action "approve", it lists what the signed-in
    person has to decide, with who else is out then and how many days would be left."""
    if action == "approve":
        rows = db.rows("time_off", approver=db.me.name, status="requested")
    else:
        names = {e["displayName"] for e in _several(db, employee, "requests")}
        rows = [r for r in db.rows("time_off") if r["name"] in names and status.strip().casefold() in r["status"]]
    rows.sort(key=lambda r: r["start"], reverse=action != "approve")
    return {"total": len(rows), "requests": [_shown(db, r) for r in rows[:20]]}


@system.read("Check time off balance")
def get_time_off_balance(
    db: Db, employee: Annotated[str, 'Whose balance: "me", somebody on your team, or "my team".'] = "me"
) -> Record:
    """Check how many days of vacation, sick time and volunteer time somebody has. "left" is what they can still ask
    for, after everything that is scheduled or requested."""
    people = _several(db, employee, "balances")
    return {
        "employees": [
            {"employee": e["displayName"], "balances": [_balance(db, e, kind) for kind in e["allowance"]]}
            for e in people
        ]
    }


@system.read("List goals")
def list_goals(
    db: Db,
    employee: Annotated[str, 'Whose goals: "me", somebody on your team, or "my team".'] = "me",
    status: Annotated[str, "in_progress, completed or closed. Leave empty for all."] = "",
) -> Record:
    """List goals with progress, due date, milestones and comments. Use this for "how are my goals going?" or before a
    conversation with somebody on the team."""
    names = {e["displayName"] for e in _several(db, employee, "goals")}
    goals = [g for g in db.rows("goals") if g["employee"] in names and status.strip().casefold() in g["status"]]
    for g in goals:
        late = _age(db, g["dueDate"]) if g["status"] == "in_progress" else 0
        g |= {"department": "", **({"daysLate": late} if late > 0 else {})}
    goals.sort(key=lambda g: (g["status"] != "in_progress", g["dueDate"]))
    return {"total": len(goals), "goals": [_filled(g) for g in goals]}


@system.read("List job openings")
def get_job_summaries(
    db: Db, status: Annotated[str, "Draft, Open, On Hold or Filled. Leave empty for all."] = ""
) -> Record:
    """List job openings with status, hiring lead, location, how long they have been open, and how many candidates are
    new, active and in total. Use this for "what are we hiring for?"."""
    jobs = [j for j in db.rows("job_openings") if status.strip().casefold() in j["status"].casefold()]
    for job in jobs:
        people = [c["status"] for c in db.rows("candidates", job=job["title"])]
        job["newApplicantsCount"] = people.count("New")
        job["activeApplicantsCount"] = sum(s not in OVER for s in people)
        job["totalApplicantsCount"] = len(people)
        if job["status"] == "Open":
            job["daysOpen"] = _age(db, job["postedDate"])
    return {"total": len(jobs), "jobOpenings": [_filled(j) for j in jobs]}


def _hiring_team(db: Db, title: str) -> bool:
    """Whether the signed-in person hires for a job: as hiring lead, as their manager, or as HR."""
    lead = _employee(db, db.rows("job_openings", title=title)[0]["hiringLead"])
    return db.me.name in (lead["displayName"], lead["supervisor"]) or db.me.department == "Human Resources"


@system.read("List candidates")
def get_applications(
    db: Db,
    job: Annotated[str, "Job title, for example UX Researcher. Leave empty for all jobs you hire for."] = "",
    candidate: Annotated[str, "Only this candidate, by name."] = "",
    active_only: Annotated[bool, "Leave out who was hired or turned down."] = False,
) -> Record:
    """List the candidates for a job with status, star rating, source and what the team said about them, best ones
    first. Only the hiring team can see them."""
    people = [c for c in db.rows("candidates") if _hiring_team(db, c["job"])]
    if job.strip():
        opening = db.need("job_openings", job, "title", noun="job opening")
        if not _hiring_team(db, opening["title"]):
            raise refuse(f"Only {opening['hiringLead']}'s hiring team can see who applied for {opening['title']}.")
        people = [c for c in people if c["job"] == opening["title"]]
    if candidate.strip():
        name = db.need("candidates", candidate, "applicant", noun="candidate")["applicant"]
        people = [c for c in people if c["applicant"] == name]
    people = [c for c in people if not active_only or c["status"] not in OVER]
    people.sort(key=lambda c: (c["status"] in OVER, -(c["rating"] or 0), c["appliedDate"]))
    shown = [{**_filled(c), "daysInStatus": _age(db, c["lastUpdated"])} for c in people[:20]]
    return {"total": len(people), "candidates": shown}


@system.read("Open New Hire Packet")
def get_new_hire_packet(
    db: Db, employee: Annotated[str, "Name of the new hire. Leave empty for whoever starts next."] = ""
) -> Record:
    """Show a new hire's packet and onboarding: first day, what they told about themselves in "Get to know you", and
    which onboarding tasks are done, open or late, with who has them."""
    hire = _employee(db, employee.strip() or NEW_HIRE)
    packet = next(iter(db.rows("new_hire_packets", employee=hire["displayName"])), None)
    if not packet:
        raise not_found(f"{hire['displayName']} has no New Hire Packet.", [NEW_HIRE])
    tasks = sorted(db.rows("onboarding_tasks", employee=hire["displayName"]), key=lambda t: t["dueDate"])
    waiting = []
    for t in tasks:
        if t["status"] == "open":
            late = _age(db, t["dueDate"])
            waiting.append(_filled(pick(t, "list", "task", "assignedTo", "dueDate", "note")))
            waiting[-1] |= {"daysLate": late} if late > 0 else {}
    done = [f"{t['task']} ({t['assignedTo']}, {t['completedDate']})" for t in tasks if t["status"] == "complete"]
    return {
        "newHire": _filled(pick(hire, "displayName", "jobTitle", "location", "supervisor", "hireDate", "buddy")),
        "daysUntilFirstDay": max(0, -_age(db, hire["hireDate"])),
        "packet": {name: value for name, value in packet.items() if name not in ("id", "employee")},
        "tasksDone": f"{len(done)} of {len(tasks)}",
        "openTasks": waiting,
        "completedTasks": done,
    }


@system.read("Check training")
def list_employee_trainings(
    db: Db, employee: Annotated[str, 'Whose training: "me", somebody on your team, or "my team".'] = "me"
) -> Record:
    """Check which trainings somebody has done, which required ones are past due, and which have to be renewed within
    two months. With "my team", it covers every direct report."""
    people = [e["displayName"] for e in _several(db, employee, "training") if _age(db, e["hireDate"]) >= 0]
    if not people:
        raise not_found("There is nobody to show. Training starts with the first day at work.")
    trainings = [_trainings(db, name) for name in people]
    late = [f"{t['employee']}: {x['training']}" for t in trainings for x in t.get("pastDue", [])]
    return {"pastDue": late or "Everybody is up to date.", "trainings": trainings}


@system.read("See employee satisfaction")
def get_employee_satisfaction(db: Db) -> Record:
    """Show how likely people are to recommend Contoso as a place to work: the eNPS of the latest survey, who took part,
    how it changed over the last surveys, and anonymous comments."""
    latest, *before = sorted(db.rows("surveys"), key=lambda s: s["date"], reverse=True)
    return {
        **pick(latest, "eNPS", "date", "promoters", "passives", "detractors"),
        "participation": f"{latest['answers']} of {latest['invited']} people",
        "changeSinceLastTime": latest["eNPS"] - before[0]["eNPS"],
        "earlier": [pick(s, "date", "eNPS") for s in before],
        "anonymousComments": [*latest["comments"], *before[0]["comments"]],
    }


# ---- Tools that change something -------------------------------------------------------------------------------------


@system.write("Request time off")
def create_time_off_request(
    db: Db,
    start: Annotated[str, "First day off, such as 2027-01-14."],
    end: Annotated[str, "Last day off. Leave empty for a single day."] = "",
    type: Annotated[str, "Vacation, Sick or Volunteer Day."] = "Vacation",
    half_day: Annotated[bool, "True for half days."] = False,
    note: Annotated[str, "A note to the manager. Optional."] = "",
) -> Record:
    """Ask for time off for the signed-in person. Their manager gets the request. Weekends and company holidays don't
    count, and it says so when days overlap or not enough are left."""
    me = _employee(db, "me")
    first = _date(db, start, db.today)
    last = _date(db, end, first)
    kind = next((k for k in me["allowance"] if k.casefold() == type.strip().casefold()), None)
    if not kind:
        raise not_found(f"There is no time off called '{type}'.", me["allowance"])
    if last < first or first < db.today - timedelta(days=7 if kind == "Sick" else 0):
        raise refuse("The days should be in the right order and still to come. Only sick days can be a week back.")
    amount = len(_workdays(db, first, last)) * (0.5 if half_day else 1)
    if not amount:
        raise refuse("Good news: you're off then anyway, because of a weekend or a company holiday.")
    if taken := _off(db, first.isoformat(), last.isoformat(), name=me["displayName"]):
        raise refuse(f"You already have time off then: {_line(taken[0])}. Pick other days, or cancel that one first.")
    left = _balance(db, me, kind)["left"]
    if amount > left:
        raise refuse(
            f"That takes {_days(amount)} of {kind}, and you have {_days(left)} left. Try less or another type."
        )
    boss, number = me["supervisor"], str(db.next_number("time_off"))
    request = {"id": number, "name": me["displayName"], "type": kind, "amount": amount, "approver": boss}
    request |= {"start": first.isoformat(), "end": last.isoformat(), "created": db.today.isoformat()}
    request |= {"status": "requested" if boss else "approved", "department": me["department"]}
    request |= {"employeeNote": note.strip(), "managerNote": ""}
    db.add("time_off", number, request)
    _settle(db, me["displayName"])
    sent = f"It's with {boss} now." if boss else "Nobody has to approve it. Enjoy!"
    return {"message": f"Asked for {_line(request)}. {sent}", "request": _shown(db, request)}


@system.write("Decide on time off", idempotent=True)
def update_time_off_request_status(
    db: Db,
    request: Annotated[str, 'Number of the request, or the name of who asked. "me" for your own.'],
    status: Annotated[str, "approved, denied or canceled."],
    note: Annotated[str, "A short note to the person. Kind, above all with a no."] = "",
) -> Record:
    """Approve or deny a team member's time off request, or cancel one of the signed-in person's own. Nobody can
    approve their own request. Days of a denied or canceled request can be used again."""
    words = {"app": "approved", "den": "denied", "dec": "denied", "can": "canceled"}
    new = words.get(status.strip().casefold()[:3])
    if not new:
        raise not_found(f"'{status}' isn't a status for time off.", ["approved", "denied", "canceled"])
    found = db.get("time_off", request.strip())
    if not found:
        name = _employee(db, request)["displayName"]
        rows = db.rows("time_off", name=name, status="requested")
        rows = _off(db, db.today.isoformat(), "9", name=name) if new == "canceled" else rows
        if len(rows) != 1:
            few = f"{name} has {len(rows)} requests that fit. Which one?" if rows else f"{name} has no open request."
            rows = rows or db.rows("time_off", name=name)
            raise not_found(few, [f"{r['id']}: {_line(r)}, {r['status']}" for r in rows])
        found = rows[0]
    own = found["name"] == db.me.name
    if own and new != "canceled":
        raise refuse(f"You can't decide on your own request. {found['approver']} does that.")
    if not own and (new == "canceled" or found["approver"] != db.me.name):
        who = found["name"] if new == "canceled" else found["approver"]
        raise refuse(f"Only {who} can do that with this request.")
    if found["status"] != "requested" and not (own and found["status"] == "approved"):
        raise refuse(f"This request was {found['status']} already.")
    if own and found["start"] <= db.today.isoformat():
        raise refuse("It's too late to cancel this one, because it has begun.")
    notes = {"employeeNote" if own else "managerNote": note.strip()} if note.strip() else {}
    changed = db.change("time_off", found["id"], status=new, **notes)
    _settle(db, found["name"])
    left = _balance(db, _employee(db, found["name"]), found["type"])["left"]
    days = f"{found['name']} has {_days(left)} of {found['type']} left."
    return {"message": f"{new.capitalize()}: {_line(changed)}. {days}", "request": _shown(db, changed)}


@system.write("Update goal progress")
def update_goal_progress(
    db: Db,
    goal: Annotated[str, "Title of the goal, or a part of it."],
    percent_complete: Annotated[int | None, "Progress from 0 to 100. Only for goals without milestones."] = None,
    milestone: Annotated[str, "The milestone that is done now. Only for goals with milestones."] = "",
    comment: Annotated[str, "A comment for everybody who follows the goal. Optional."] = "",
) -> Record:
    """Move a goal forward, for the signed-in person or somebody on their team. A goal without milestones takes a
    percentage. A goal with milestones moves when you name the milestone that is done."""
    found = db.need("goals", goal, "title", noun="goal")
    _visible(db, found["employee"], "goals")
    if found["status"] != "in_progress":
        raise refuse(f"'{found['title']}' is already {found['status']}.")
    steps, comments = dict(found["milestones"]), list(found["comments"])
    if steps and percent_complete is not None:
        still = [name for name, done in steps.items() if not done]
        raise refuse("This goal has milestones, so its progress follows from them. Which one is done?", stillOpen=still)
    if milestone.strip():
        named = [name for name in steps if milestone.strip().casefold() in name.casefold()]
        if len(named) != 1:
            raise not_found(f"'{found['title']}' has no single milestone called '{milestone}'.", steps)
        steps[named[0]] = True
    if comment.strip():
        comments.append({"by": db.me.name, "date": db.today.isoformat(), "comment": comment.strip()[:1000]})
    percent = _percent({**found, "milestones": steps}) if percent_complete is None else percent_complete
    fields = {"percentComplete": percent, "milestones": steps, "comments": comments}
    if not 0 <= percent <= 100 or all(found[name] == value for name, value in fields.items()):
        raise refuse("Give a new percentage from 0 to 100, a milestone that is done, or a comment.")
    fields["status"] = "completed" if percent == 100 else "in_progress"
    changed = db.change("goals", found["id"], **fields)
    cheer = " That's a goal done!" if percent == 100 else ""
    moved = f"'{found['title']}' went from {found['percentComplete']} to {percent} percent.{cheer}"
    return {"message": moved, "goal": _filled({**changed, "department": ""})}


@system.write("Check off onboarding task", idempotent=True)
def complete_onboarding_task(
    db: Db,
    task: Annotated[str, "The onboarding task, for example Pick a buddy."],
    note: Annotated[str, "What was decided or done. For the buddy, the name of the colleague."] = "",
) -> Record:
    """Check off an onboarding task on the signed-in person's own list. To pick a buddy, put the colleague's name in
    the note. Everybody who helps with the onboarding sees it."""
    found = db.need("onboarding_tasks", task, "task", noun="onboarding task")
    if found["status"] == "complete":
        raise refuse(f"'{found['task']}' is done already, since {found['completedDate']}.")
    if found["assignedTo"] != db.me.name:
        raise refuse(f"'{found['task']}' is on the list of {found['assignedTo']}. Only they can check it off.")
    more = {}
    if "buddy" in found["task"]:
        words = note.casefold().replace(",", " ").replace(".", " ").split()
        buddy = next((p.name for p in db.people if p.first_name.casefold() in words), "")
        if not buddy:
            raise refuse("Who is it? Put the name of the buddy in the note.")
        hire = _employee(db, found["employee"])
        db.change("employees", hire["id"], buddy=buddy)
        away = _off(db, hire["hireDate"], hire["hireDate"], name=buddy)
        more = {"headsUp": f"Out on the first day: {_line(away[0])}"} if away else {}
    fields = {"status": "complete", "completedDate": db.today.isoformat(), "note": note.strip() or found["note"]}
    changed = db.change("onboarding_tasks", found["id"], **fields)
    left = len(db.rows("onboarding_tasks", employee=found["employee"], status="open"))
    message = f"Checked off '{found['task']}'. {left} tasks are still open for {found['employee']}."
    return {"message": message, "task": changed, **more}


@system.write("Move a candidate")
def update_applicant_status(
    db: Db,
    candidate: Annotated[str, "Name of the candidate."],
    status: Annotated[str, "The new status, for example Schedule Interview, Offer Sent or Not a Fit."],
    comment: Annotated[str, "A comment for the hiring team. Optional."] = "",
) -> Record:
    """Give a candidate a new status, and leave a comment for the hiring team. It doesn't write to the candidate. Only
    the hiring lead, their manager and HR can do this."""
    found = db.need("candidates", candidate, "applicant", noun="candidate")
    label = next((s for s in STATUSES if s.casefold() == status.strip().casefold()), "")
    if not label:
        raise not_found(f"There is no status '{status}'.", STATUSES)
    if not _hiring_team(db, found["job"]):
        raise refuse(f"Only the hiring team can move candidates for {found['job']}.")
    if found["status"] == "Hired" or label == "Hired":
        raise refuse("Hiring happens in BambooHR itself, because it also creates the record and the New Hire Packet.")
    said = [{"by": db.me.name, "comment": comment.strip()[:1000]}] if comment.strip() else []
    fields = {"status": label, "lastUpdated": db.today.isoformat(), "comments": [*found["comments"], *said]}
    changed = db.change("candidates", found["id"], **fields)
    return {"message": f"{found['applicant']} went from {found['status']} to {label}.", "candidate": _filled(changed)}


@system.write("Record a training")
def create_employee_training_record(
    db: Db,
    training: Annotated[str, "Name of the training, for example Security basics."],
    completed: Annotated[str, "The day it was done. Leave empty for today."] = "",
    employee: Annotated[str, 'Who did it: "me", or somebody on your team.'] = "me",
    notes: Annotated[str, "A note about it. Optional."] = "",
) -> Record:
    """Record that the signed-in person or somebody on their team has done a training. If it has to be renewed, the
    next date starts from there. Some trainings can only be recorded by HR."""
    name = db.need("training_types", training, "name", noun="training")["name"]
    person, day = _visible(db, employee, "training"), _date(db, completed, db.today).isoformat()
    if (
        db.me.department != "Human Resources"
        and not db.rows("training_types", name=name)[0]["employeesCanMarkComplete"]
    ):
        raise refuse(f"HR records '{name}' after the session. Ask Emma Clarke.")
    if not person["hireDate"] <= day <= db.today.isoformat():
        raise refuse("The day should be after the first day at work, and not in the future.")
    record = {"employee": person["displayName"], "training": name, "completed": day}
    if db.rows("training_records", **record):
        raise refuse(f"'{name}' is already recorded for that day.")
    number = str(db.next_number("training_records"))
    db.add("training_records", number, {"id": number, **record, "notes": notes.strip()})
    return {"message": f"Recorded '{name}' for {person['displayName']}.", **_trainings(db, person["displayName"])}
