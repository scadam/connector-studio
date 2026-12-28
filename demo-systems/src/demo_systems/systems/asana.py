"""Asana, as a demo: projects with tasks that wait for each other, My Tasks, status updates, portfolios and goals."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, timedelta
from typing import Annotated, Any

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT

ONBOARDING = f"Onboarding: {world.NEW_HIRE}"
MOVE = "London move: people and paperwork"
HIRING = "Hiring"
REVIEW = "Quarterly business review"

FIRST_DAY = world.NEW_HIRE_START
MOVING = world.LONDON_MOVE
REVIEW_DAY = 19

MY_SECTIONS = ("Recently assigned", "Today", "Upcoming", "Later")
STATUS = {
    "on_track": "On track",
    "at_risk": "At risk",
    "off_track": "Off track",
    "on_hold": "On hold",
    "complete": "Complete",
}
DECISIONS = ("approved", "changes_requested", "rejected")

TASK = Column("Task", "name")
ASSIGNEE = Column("Assignee", "assignee", "person")
DUE = Column("Due date", "due_on", "date")
STATE = Column("State", "state", "status")
BLOCKED = Column("Blocked by", "blocked_by")

system = System(
    id="asana",
    product="Asana",
    vendor="Asana, Inc.",
    area="Projects and teamwork",
    segment="both",
    about="See who does what by when, what waits for what, and whether projects and goals are on track.",
    terms=(
        "Teams have projects, a project has sections, and a section has tasks. A task has one assignee and a due date, "
        "can have subtasks, and is either completed or not. It can be blocked by other tasks. A milestone marks a "
        "moment, an approval needs a decision. Projects get status updates: on track, at risk or off track. "
        "Portfolios group projects, goals say what they are for, and My Tasks is everybody's own list."
    ),
    screens=(
        Screen(
            "My Tasks",
            "tasks",
            (
                Column("Task", "name", under="project"),
                DUE,
                STATE,
                Column("Assigned by", "assigned_by", "person"),
                BLOCKED,
            ),
            group="assignee_section",
            order=MY_SECTIONS,
            sort="due_on",
            only={"in_my_tasks": True},
        ),
        Screen(
            ONBOARDING,
            "tasks",
            (TASK, ASSIGNEE, DUE, STATE, Column("Area", "Area"), BLOCKED),
            group="section",
            order=("Before day one", "Day one", "First week", "First 90 days"),
            only={"project": ONBOARDING},
        ),
        Screen(
            HIRING,
            "tasks",
            (TASK, ASSIGNEE, DUE, STATE, Column("Location", "Location"), BLOCKED),
            group="section",
            order=("Job ad", "Looking", "Interviews", "Offer", "Hired"),
            board=True,
            only={"project": HIRING},
        ),
        Screen(
            "Portfolio",
            "projects",
            (
                Column("Project", "name", under="team"),
                Column("Status", "status", "status"),
                Column("Task progress", "percent_complete", "percent"),
                Column("Owner", "owner", "person"),
                DUE,
            ),
        ),
        Screen(
            "Goals",
            "goals",
            (
                Column("Goal", "name", under="time_period"),
                Column("Status", "status", "status"),
                Column("Progress", "percent_complete", "percent"),
                Column("Owner", "owner", "person"),
                DUE,
            ),
        ),
    ),
    asks=(
        Ask("Is everything ready for Maya's first day?", "get_status_overview", {"keywords": "Maya"}),
        Ask("What's on my list, and what just came in?", "get_my_tasks"),
        Ask("Why hasn't anybody ordered Maya's laptop?", "get_task", {"task": "Order the laptop"}),
        Ask("How are the projects in my portfolio doing?", "get_items_for_portfolio"),
        Ask("What is late or blocked in the London move?", "search_tasks", {"project": "London", "stuck_only": True}),
        Ask("Which of our goals are in trouble, and why?", "get_goals"),
        Ask(
            "Yes to Maya's laptop. Approve it.",
            "complete_task",
            {"task": "Approve Maya's laptop", "approval_status": "approved"},
        ),
        Ask(
            "I need another week for my two slides. Who does that hold up?",
            "update_task",
            lambda db: {
                "task": "Workplace Products: two slides",
                "due_on": max(db.workday(16), (db.today + timedelta(days=7)).isoformat()),
            },
        ),
        Ask(
            "Tell everybody that Maya's onboarding is on track again, now that the laptop is approved.",
            "create_project_status_update",
            {
                "project": ONBOARDING,
                "status_type": "on_track",
                "title": "The laptop is on its way",
                "text": "The laptop is approved, and Samira Nasser orders it today. It takes seven working days, so it "
                "is here before Maya. Next: a name for the buddy, and then the welcome letter goes out.",
            },
        ),
        Ask(
            "Give Oliver a subtask for Maya's desk: get a lamp, by next week.",
            "create_subtask",
            lambda db: {
                "parent_task": "Prepare her desk in Munich",
                "name": "Get a desk lamp",
                "assignee": "Oliver Brandt",
                "due_on": (db.today + timedelta(days=7)).isoformat(),
            },
        ),
    ),
    skill=Skill(
        name="tasks-and-goals",
        description=(
            "Use when the user asks about Asana: their tasks, what is due or overdue, who does what, what a task waits "
            "for, how a project, portfolio or goal is doing, or when they want to add, complete, reassign, move or "
            "comment on a task, or post a project status."
        ),
        body="""Help the person see what to do next in Asana, and keep it true.

## Find out

- "What do I have to do?": call `get_my_tasks`. Start with what is overdue in Today, then Recently assigned.
- "How is it going?": call `get_status_overview` for one project, or `get_items_for_portfolio` for several. Say the
  status color in words, then the reason from the latest status update, then what is overdue or blocked.
- "Why isn't this done?": call `get_task`. Look at what blocks it first, then at the comments. Follow the chain to the
  first open task, because that is where somebody has to act.
- For anything across projects use `search_tasks`. For the purpose behind the work use `get_goals`.

## Change something

1. Find the task first. Names repeat, so say the project as well.
2. Say what you are about to do and wait for the person to agree.
3. Complete with `complete_task`. If it warns that the task is blocked, tell the person by what. Only complete it anyway
   when they say so. An approval needs their decision: approved, changes requested or rejected.
4. Change a date or an assignee with `update_task`. A date can't be in the past. Mention what is due too early now.
5. Write comments and status updates in the person's voice: what happened, what is next, who does it. Show the text
   before you call `add_comment` or `create_project_status_update`.

## How to answer

- Friendly and short, in full sentences. No tables for fewer than four tasks.
- Give each task with its assignee and its date, such as "Samira, due yesterday".
- When something waits for the person, say that first.""",
    ),
    tones={
        "On track": "ok",
        "At risk": "warn",
        "Off track": "stop",
        "On hold": "info",
        "Complete": "ok",
        "Completed": "ok",
        "Overdue": "stop",
        "Blocked": "warn",
        "Open": "calm",
    },
)

# Name, what it is for, members
TEAMS = (
    ("Workplace Products", "Room products, from the first idea to the shelf.",
     (SEAT, "Lidia", "Irvin", "Grady", "Henrietta")),
    ("People", "Hiring, onboarding and everything around work.", ("Diego", "Emma", "Yusuf")),
    ("London office", "Everyone who works in London.", ("Carla", "Emma", "Nina", "Priya", "Felix", "Diego")),
    ("Leadership", "The president, the directors and their reviews.",
     ("Patti", "Debra", SEAT, "Miriam", "Nestor", "Lee", "Diego", "Amira", "Allan")),
)  # fmt: skip

# Name, team, owner, first and last day, its own field with the options, what it is for
PROJECTS = (
    (ONBOARDING, "Workplace Products", "Emma", -21, FIRST_DAY + 90, "Area",
     ("Paperwork", "Equipment", "Team", "Learning"),
     "Everything that Maya needs, from the signed contract to the talk after 90 days."),
    (MOVE, "London office", "Carla", -40, MOVING + 14, "For", ("London team", "Customers and suppliers", "Authorities"),
     "The part of the move that isn't boxes and cables: people, addresses and safety."),
    (HIRING, "People", "Yusuf", -78, 60, "Location", ("Seattle", "San Diego", "Louisville", "London", "Munich"),
     "All open roles. A role is a milestone, and it moves to the right until somebody has signed."),
    (REVIEW, "Leadership", "Debra", -14, REVIEW_DAY + 1, "Slides", (),
     "One afternoon, twelve people, twelve slides. Everybody brings numbers and leaves with decisions."),
)  # fmt: skip

# By project and section: name, assignee, due day, day of completion, value of the project's own field, kind of task
TASKS = {
    (ONBOARDING, "Before day one"): (
        ("File the signed contract", "Yusuf", -10, -11, "Paperwork"),
        ("Tell the Munich office about her", "Oliver", -5, -6, "Team"),
        ("Approve Maya's laptop", SEAT, -2, None, "Equipment", "approval"),
        ("Order the laptop", "Samira", -1, None, "Equipment"),
        ("Get a photo for her badge", "Yusuf", 1, None, "Paperwork"),
        ("Choose a buddy in Munich", SEAT, 3, None, "Team"),
        ("Write the plan for the first 90 days", SEAT, 6, None, "Learning"),
        ("Send the welcome letter", "Emma", 7, None, "Paperwork"),
        ("Prepare her desk in Munich", "Oliver", 10, None, "Equipment"),
        ("Set up her accounts", "Samira", 11, None, "Equipment"),
    ),
    (ONBOARDING, "Day one"): (
        ("Maya's first day", "Emma", FIRST_DAY, None, None, "milestone"),
        ("Open the door at nine and show her around", "Oliver", FIRST_DAY, None, "Team"),
        ("Hand over laptop, badge and keys", "Oliver", FIRST_DAY, None, "Equipment"),
        ("Lunch with everyone in Munich", "Henrietta", FIRST_DAY, None, "Team"),
    ),
    (ONBOARDING, "First week"): (
        ("Say hello to Seattle and San Diego by video", "Irvin", FIRST_DAY + 1, None, "Team"),
        ("Security training", "Felix", FIRST_DAY + 3, None, "Learning"),
        ("First small fix, from code to release", "Henrietta", FIRST_DAY + 4, None, "Learning"),
    ),
    (ONBOARDING, "First 90 days"): (
        ("30-day talk", SEAT, FIRST_DAY + 30, None, "Team"),
        ("Two days at the plant in Louisville", "Walt", FIRST_DAY + 46, None, "Learning"),
        ("90-day talk with feedback from the team", SEAT, FIRST_DAY + 90, None, "Team"),
    ),
    (MOVE, "People"): (
        ("Ask everyone how they will get to work", "Emma", -13, -12, "London team"),
        ("Tell everyone the date and what to pack", "Nina", -4, -5, "London team"),
        ("Answer the most asked questions on one page", "Nina", 8, None, "London team"),
        ("Publish who sits where", "Emma", 14, None, "London team"),
        ("Announce a Friday at home for the move", "Emma", MOVING - 14, None, "London team"),
    ),
    (MOVE, "New address"): (
        ("Redirect the mail for twelve months", "Carla", 4, None, "Customers and suppliers"),
        ("Register the new address", "Joni", 11, None, "Authorities"),
        ("Tell customers, suppliers and banks", "Priya", MOVING - 13, None, "Customers and suppliers"),
        ("New address on letters, invoices and signatures", "Nina", MOVING - 7, None, "Customers and suppliers"),
    ),
    (MOVE, "Safety"): (
        ("Walk through the building with the landlord", "Carla", -6, -6, "Authorities"),
        ("Insurance for the new building", "Carla", -2, None, "Authorities"),
        ("Name two fire wardens per floor", "Emma", 12, None, "London team"),
        ("Escape plans and first aid kits on every floor", "Carla", MOVING - 4, None, "London team"),
    ),
    (MOVE, "First week there"): (
        ("Moving weekend", "Carla", MOVING, None, None, "milestone"),
        ("Help desk at the door for three days", "Kenji", MOVING + 3, None, "London team"),
        ("Thank the neighbors for their patience", "Nina", MOVING + 3, None, None),
        ("Ask people what doesn't work yet", "Emma", MOVING + 10, None, "London team"),
    ),
    (HIRING, "Job ad"): (
        ("Project Coordinator, Seattle", "Yusuf", 60, None, "Seattle", "milestone"),
        ("Approve the job ad for the Project Coordinator", SEAT, 1, None, "Seattle", "approval"),
        ("Publish the ad on three job boards", "Yusuf", 4, None, "Seattle"),
    ),
    (HIRING, "Looking"): (
        ("Quality Engineer, Louisville", "Yusuf", 58, None, "Louisville", "milestone"),
        ("Ask two technical schools near the plant", "Yusuf", 9, None, "Louisville"),
    ),
    (HIRING, "Interviews"): (
        ("Account Executive, London", "Yusuf", 45, None, "London", "milestone"),
        ("Call Mateo Quiroga back", "Yusuf", -3, None, "San Diego"),
        ("Reach the second reference for Rory Kessler", "Yusuf", 1, None, "London"),
        ("Second interview with Beate Hollerbach", "Priya", 3, None, "London"),
    ),
    (HIRING, "Offer"): (
        ("UX Researcher, San Diego", "Yusuf", 34, None, "San Diego", "milestone"),
        ("Get an answer from Tessa Lindholm", "Yusuf", 6, None, "San Diego"),
        ("Facilities Coordinator, London", "Yusuf", MOVING - 5, None, "London", "milestone"),
        ("Finish the background check for Grace Tilley", "Emma", 4, None, "London"),
    ),
    (HIRING, "Hired"): (
        ("Software Developer, Munich", "Yusuf", -15, -16, "Munich", "milestone"),
    ),
    (REVIEW, "Numbers"): (
        ("Answer the questions from last time", "Debra", -3, -4, None),
        ("Send sales, cost and cash to all directors", "Pradeep", 5, None, None),
    ),
    (REVIEW, "Slides"): (
        ("Workplace Products: two slides", SEAT, 9, None, 2),
        ("Sales: the ten biggest deals", "Priya", 9, None, 3),
        ("Operations: stock and suppliers", "Nestor", 9, None, 3),
        ("Marketing: what the quiet offices campaign brought", "Megan", 9, None, 2),
        ("Manufacturing: output, returns and overtime", "Lee", 9, None, 3),
        ("People: who joined, who left, who is missing", "Diego", 9, None, 2),
        ("Finance: the quarter in one picture", "Amira", 10, None, 1),
        ("Put all slides into one deck", "Debra", 12, None, None),
    ),
    (REVIEW, "Get ready"): (
        ("Book the big room and lunch for twelve", "Debra", -5, -6, None),
        ("Choose three questions for the open hour", SEAT, 13, None, None),
        ("Cut the deck to twelve slides", "Patti", 14, None, None),
        ("Rehearse once, with a clock", "Debra", 16, None, None),
    ),
    (REVIEW, "The day"): (
        ("Quarterly business review", "Debra", REVIEW_DAY, None, None, "milestone"),
        ("Send decisions and who does what", "Debra", REVIEW_DAY + 1, None, None),
    ),
    # Private tasks, which nobody else sees
    (None, None): (
        ("Ask the hotel in Munich for the receipt", SEAT, -1, None, None),
        ("Sign the birthday card for Irvin", SEAT, 8, None, None),
    ),
}  # fmt: skip

# By task: name, assignee, due day, day of completion
SUBTASKS = {
    "Prepare her desk in Munich": (
        ("Swap the chair that squeaks", "Oliver", 4, None),
        ("Connect the display", "Oliver", 8, None),
        ("Put a plant and a card on it", "Sofia", 10, None),
    ),
    "Tell customers, suppliers and banks": (
        ("Write one paragraph that everybody can copy", "Nina", 6, None),
        ("Banks and tax advisor", "Lena", 13, None),
        ("Suppliers", "Daniel", 16, None),
        ("Customers in the UK and Ireland", "Priya", MOVING - 13, None),
    ),
    "Book the big room and lunch for twelve": (
        ("Ask who doesn't eat what", "Debra", -7, -7),
        ("Order lunch at Best For You Organics", "Debra", -6, -6),
    ),
    "Quality Engineer, Louisville": (
        ("Look at the measuring task of Freya Nilsen", "Rosalind", 5, None),
        ("Read the application of Davor Lukanic", "Rosalind", 2, None),
    ),
}

# Task, and the tasks that it waits for
WAITS = {
    "Order the laptop": ("Approve Maya's laptop",),
    "Set up her accounts": ("Order the laptop",),
    "Send the welcome letter": ("Choose a buddy in Munich",),
    "Hand over laptop, badge and keys": ("Order the laptop", "Get a photo for her badge", "Prepare her desk in Munich"),
    "First small fix, from code to release": ("Set up her accounts", "Security training"),
    "Tell customers, suppliers and banks": ("Register the new address",),
    "New address on letters, invoices and signatures": ("Register the new address",),
    "Escape plans and first aid kits on every floor": ("Name two fire wardens per floor",),
    "Moving weekend": ("Insurance for the new building",),
    "Publish the ad on three job boards": ("Approve the job ad for the Project Coordinator",),
    "UX Researcher, San Diego": ("Get an answer from Tessa Lindholm",),
    "Facilities Coordinator, London": ("Finish the background check for Grace Tilley",),
    "Account Executive, London": (
        "Reach the second reference for Rory Kessler",
        "Second interview with Beate Hollerbach",
    ),
    "Workplace Products: two slides": ("Send sales, cost and cash to all directors",),
    "Sales: the ten biggest deals": ("Send sales, cost and cash to all directors",),
    "Finance: the quarter in one picture": ("Send sales, cost and cash to all directors",),
    "Put all slides into one deck": (
        "Workplace Products: two slides",
        "Sales: the ten biggest deals",
        "Operations: stock and suppliers",
        "Marketing: what the quiet offices campaign brought",
        "Manufacturing: output, returns and overtime",
        "People: who joined, who left, who is missing",
        "Finance: the quarter in one picture",
    ),
    "Cut the deck to twelve slides": ("Put all slides into one deck",),
    "Rehearse once, with a clock": ("Cut the deck to twelve slides",),
}

NOTES = {
    "Approve Maya's laptop": "The developer model. IT keeps one for her, but needs seven working days after your yes.",
    "Get a photo for her badge": "Any friendly picture with a plain wall behind it.",
    "Choose a buddy in Munich": "Somebody with an hour a day in the first two weeks.",
    "Write the plan for the first 90 days": "One page: what she learns, what she builds, and how we both see progress.",
    "Send the welcome letter": "When to come, where to ring, who the buddy is, and that there is lunch.",
    "Set up her accounts": "Mail, calendar and groups. Kenji Mori adds the code and signing rights, that's SEC-54.",
    "Lunch with everyone in Munich": "Table for eight. Maya eats no meat.",
    "First small fix, from code to release": "Henrietta Mueller picks three small ones before that, see RB-156.",
    "Two days at the plant in Louisville": "On the line with Walt Perkins and Johanna Lorenz. Book the flight early.",
    "Tell everyone the date and what to pack": "One box each. Plants travel with their owners.",
    "Answer the most asked questions on one page": "23 so far, from parking to dogs.",
    "Publish who sits where": "Starts as soon as the seating plan is approved.",
    "Announce a Friday at home for the move": "The movers pack on that day, and nobody should stand in their way.",
    "Redirect the mail for twelve months": "It costs little and saves a lot of apologies.",
    "Register the new address": "Tax office, company register, data protection. Each wants its own form.",
    "Walk through the building with the landlord": "17 small things on the list. The elevator is the only big one.",
    "Insurance for the new building": "Has to be in place before the movers carry the first box.",
    "Help desk at the door for three days": "Kenji Mori stays in London until the end of that week.",
    "Thank the neighbors for their patience": "The old ones and the new ones. Cake worked well last time.",
    "Project Coordinator, Seattle": "Reports to Irvin Sayers. New role, for the launch and two more projects.",
    "Quality Engineer, Louisville": "Reports to Lee Gu. For the second production line.",
    "Account Executive, London": "Reports to Priya Raman. More and more requests come from utilities and cities.",
    "Call Mateo Quiroga back": "For the UX Researcher. He has been waiting since last week.",
    "UX Researcher, San Diego": f"Reports to {SEAT}. Design decisions wait too long for answers from users.",
    "Get an answer from Tessa Lindholm": "Our offer is out. She has another one, so we stay close.",
    "Facilities Coordinator, London": "Reports to Carla Mendes, for twelve months. Should start before the move.",
    "Software Developer, Munich": f"{world.NEW_HIRE} signed. The rest is in her onboarding project.",
    "Answer the questions from last time": "Eleven questions. Four of them needed a second try.",
    "Send sales, cost and cash to all directors": "By product family, compared with the plan and with last year.",
    "Workplace Products: two slides": "Room Bar 2: what is late, what we do about it, and what we need from others.",
    "Sales: the ten biggest deals": f"With {world.CITY_POWER} and its 28 rooms, and what holds it up.",
    "Operations: stock and suppliers": "38 Desk Docks left. The next 600 come from Litware just after the review.",
    "Marketing: what the quiet offices campaign brought": "412 leads at 31 dollars each. What became of them?",
    "Choose three questions for the open hour": "Everybody in the company can send one. We answer three of them.",
    "Ask the hotel in Munich for the receipt": "The expense report waits for it.",
}

# Task, days ago, time, by, text
COMMENTS = (
    ("Approve Maya's laptop", 1, "10:20", "Emma", f"{SEAT}, if this waits another week, she starts on a loan laptop."),
    ("Order the laptop", 2, "16:50", "Samira", f"The order is ready. I only need a yes from {SEAT}."),
    ("Set up her accounts", 1, "17:05", "Samira", "The mailbox is there. Henrietta Mueller, which groups?"),
    ("Get a photo for her badge", 1, "09:10", "Yusuf", "Asked her twice. She says that she looks angry on every one."),
    ("Choose a buddy in Munich", 3, "10:40", "Emma",
     "Henrietta Mueller is the obvious one, but the firmware keeps her busy for another week."),
    ("Choose a buddy in Munich", 1, "13:05", "Oliver",
     "I'm happy to do it. I can't help with code, but I know trains, doctors and the coffee machine."),
    ("Prepare her desk in Munich", 2, "11:30", "Oliver", "By the window, next to Henrietta Mueller. Good light."),
    ("Publish who sits where", 1, "16:45", "Emma", "Version 3 is with the team leads. Next, everybody gets a map."),
    ("Answer the most asked questions on one page", 2, "14:25", "Nina", "Number one is parking. Number two is coffee."),
    ("Insurance for the new building", 2, "10:05", "Carla",
     "The insurer wants the last inspection of the sprinklers. The landlord promised me the paper for last week."),
    ("Insurance for the new building", 1, "18:30", "Joni",
     "The lease says that he owes us this paper. I have written to him, with a date in it."),
    ("Tell customers, suppliers and banks", 3, "12:10", "Priya",
     "Nina Okafor, can you write one paragraph for all of us? Otherwise we get twelve versions."),
    ("Call Mateo Quiroga back", 1, "15:10", "Yusuf", "Tried once, no answer. Next try in the evening, his time."),
    ("Approve the job ad for the Project Coordinator", 1, "15:55", "Yusuf",
     f"{SEAT}, one page and five bullets. If you say yes today, it goes out tomorrow."),
    ("Get an answer from Tessa Lindholm", 1, "17:40", "Grady", "We talked. It's between us and one other company."),
    ("Second interview with Beate Hollerbach", 2, "09:50", "Priya",
     "She knows public tenders inside out. This time I want to hear how she loses one."),
    ("Workplace Products: two slides", 2, "18:20", "Debra", f"{SEAT}, two slides, not five. Patti Fernandez counts."),
    ("Operations: stock and suppliers", 1, "19:10", "Nestor", "The docks go first. Better that we say it than Sales."),
    ("Send sales, cost and cash to all directors", 1, "18:00", "Pradeep",
     f"{world.BLOCKED_INVOICE} from Litware is still blocked, so the cost may move by 2,320 dollars."),
)  # fmt: skip

# What somebody handed over lately: task, days ago, time, by
HANDED = (
    ("Approve the job ad for the Project Coordinator", 1, "15:50", "Yusuf"),
    ("Choose three questions for the open hour", 1, "18:40", "Debra"),
)

# Project, days ago, time, by, status, title, text
UPDATES = (
    (ONBOARDING, 9, "10:15", "Emma", "on_track", "Three weeks to go",
     "The contract is filed, Munich knows, and everybody who has a task has seen it. Next: laptop, accounts, buddy."),
    (ONBOARDING, 1, "16:20", "Emma", "at_risk", "Two weeks left, three things open",
     "Laptop, accounts and a buddy are still open. The laptop worries me most: it takes seven working days after a "
     "yes, and the accounts wait for it. Next: that yes, and a name for the buddy this week."),
    (MOVE, 17, "09:30", "Carla", "on_track", "The date stands",
     "The landlord confirmed the weekend. From now on, everybody in London can plan with it."),
    (MOVE, 3, "11:10", "Carla", "on_track", "Five weeks to go",
     "Everybody knows the date and what to pack. The insurance is late, because the landlord owes us a report on the "
     "sprinklers. There is time, but no box moves without it. Next: the new address goes to the authorities."),
    (HIRING, 16, "14:40", "Yusuf", "on_track", "One down, five to go",
     "Maya Fischer signed today. For two more roles we have people that we would take at once."),
    (HIRING, 2, "15:05", "Yusuf", "off_track", "One of six, and too slow",
     "Only one of six roles is filled. Tessa Lindholm has our offer and another one, and Mateo Quiroga has waited too "
     "long for our call. That one is on me. Next: I call him, and Priya Raman sees Beate Hollerbach a second time."),
    (REVIEW, 2, "17:00", "Debra", "on_track", "Everybody has said yes",
     "All directors come, and the room and lunch are booked. Next: the numbers from Pradeep Gupta. Three teams can't "
     "start their slides without them."),
)  # fmt: skip

# Name, owner, projects
PORTFOLIOS = (
    ("My quarter", SEAT, (ONBOARDING, HIRING, REVIEW)),
    ("People and places", "Diego", (ONBOARDING, HIRING, MOVE)),
)

# Name, owner, team, status, where its progress comes from, percent so far (if somebody types it in), due day, the goal
# above it, projects behind it, what to know
STAY = "Contoso is a place where people stay"
GOALS = (
    (STAY, "Diego", "People", "on_track", "manual", 57, 95, None, (),
     "79 of 100 would recommend us to a friend. A year ago it was 71, and we want 85."),
    ("Everybody starts with a laptop, accounts and a buddy", "Emma", "People", "at_risk", "manual", 83, 40, STAY,
     (ONBOARDING,), "Five of the last six people had all three on day one. Maya Fischer is the next one."),
    ("Six roles filled", "Yusuf", "People", "off_track", "milestones", None, 60, STAY, (HIRING,),
     "Every role that stays open costs the others an evening a week."),
    ("Nobody in London loses a day of work to the move", "Carla", "London office", "on_track", "tasks", None,
     MOVING + 3, None, (MOVE,), "The first Monday in the new building is an ordinary Monday."),
    ("Room Bar 2 goes on sale on the day that we promised", SEAT, "Workplace Products", "at_risk", "manual", 58,
     world.LAUNCH, None, (), "The certification is late, and everything else waits for it. The firmware is close."),
)  # fmt: skip

NAMES = {None: None, SEAT: SEAT, **{p.first_name: p.name for p in world.PEOPLE}}


def _past(db: Db, offset: int, clock: str = "09:00") -> str:
    """A moment on a working day. A weekend moves back to Friday, so that nothing happens in the future."""
    day = db.start + timedelta(days=offset)
    return f"{day - timedelta(days=max(0, day.weekday() - 4))}T{clock}:00Z"


def _planned(db: Db, offset: int) -> str:
    return _past(db, offset)[:10] if offset < 0 else db.workday(offset)


@system.seed
def seed(db: Db) -> None:
    def fill(table: str, first: int, names: str, rows: Iterable[tuple]) -> None:
        """Adds a table from tuples. Asana numbers everything with 16 digits."""
        records = [dict(zip(names.split(), row, strict=True)) for row in rows]
        db.fill(table, [{"gid": str(first + n * 104_729), **r} for n, r in enumerate(records)], key="gid")

    teams = [(name, about, [NAMES[m] for m in members]) for name, about, members in TEAMS]
    fill("teams", 1209_3300_1184_0275, "name description members", teams)
    rows = [
        (
            name,
            team,
            NAMES[owner],
            _planned(db, first),
            _planned(db, last),
            about,
            [section for project, section in TASKS if project == name],
            {"name": field, "options": list(options)},
        )
        for name, team, owner, first, last, field, options, about in PROJECTS
    ]
    fill("projects", 1210_0417_5520_6631, "name team owner start_on due_on notes sections custom_field", rows)
    projects = {p["name"]: p for p in db.rows("projects")}
    handed = {task: (_past(db, -ago, clock), NAMES[by]) for task, ago, clock, by in HANDED}
    tasks: list[Record] = []

    def add(name: str, who: str, due: int, done: int | None, project: str | None, **more: Any) -> str:
        gid = str(1210_0418_0072_9310 + len(tasks) * 104_729)
        home = projects.get(project, {"owner": SEAT, "start_on": _planned(db, -9)})
        created = f"{home['start_on']}T10:{len(tasks) % 60:02}:00Z"
        task = {
            "gid": gid,
            "name": name,
            "resource_subtype": "default_task",
            "project": project,
            "section": None,
            "parent": None,
            "assignee": NAMES[who],
            "due_on": _planned(db, due),
            "completed": done is not None,
            "completed_at": None if done is None else _past(db, done, f"15:{len(tasks) % 60:02}"),
            "completed_by": None if done is None else NAMES[who],
            "approval_status": None,
            "notes": NOTES.get(name, ""),
            "dependencies": [],
            "created_by": home["owner"],
            "created_at": created,
            "assigned_at": handed.get(name, (created,))[0],
            "assigned_by": handed.get(name, (created, home["owner"]))[1],
            **more,
        }
        tasks.append(task)
        return gid

    for (project, section), rows in TASKS.items():
        for name, who, due, done, value, *kind in rows:
            own = {projects[project]["custom_field"]["name"]: value} if project else {}
            gid = add(name, who, due, done, project, section=section, **own)
            if kind:
                tasks[-1]["resource_subtype"] = kind[0]
                tasks[-1]["approval_status"] = "pending" if kind == ["approval"] else None
            for sub in SUBTASKS.get(name, ()):
                add(*sub, None, parent=gid, created_by=tasks[-1]["created_by"], assigned_by=tasks[-1]["created_by"])
    gids = {t["name"]: t["gid"] for t in tasks}
    for name, others in WAITS.items():
        next(t for t in tasks if t["name"] == name)["dependencies"] = [gids[other] for other in others]
    db.fill("tasks", tasks, key="gid")
    said = [(_past(db, -ago, clock), NAMES[by], "comment", task, text) for task, ago, clock, by, text in COMMENTS]
    ended = [t for t in tasks if t["completed"]]
    said += [(t["completed_at"], t["completed_by"], "system", t["name"], "completed this task") for t in ended]
    said += [(at, by, "system", task, f"assigned this task to {SEAT}") for task, (at, by) in handed.items()]
    stories = [(gids[task], kind, by, at, text) for at, by, kind, task, text in sorted(said)]
    fill("stories", 1210_0420_1178_4405, "task type created_by created_at text", stories)
    updates = [
        (project, status, title, text, NAMES[by], _past(db, -ago, clock))
        for project, ago, clock, by, status, title, text in UPDATES
    ]
    fill("status_updates", 1210_0423_0906_1187, "project status_type title text author created_at", updates)
    portfolios = [(name, NAMES[owner], list(items)) for name, owner, items in PORTFOLIOS]
    fill("portfolios", 1210_0425_3317_0062, "name owner items", portfolios)
    goals = [
        (name, NAMES[owner], team, STATUS[status], source, percent, db.workday(due), above, list(behind), about)
        for name, owner, team, status, source, percent, due, above, behind, about in GOALS
    ]
    names = "name owner team status progress_source percent_complete due_on parent_goal projects notes"
    fill("goals", 1210_0426_7741_9023, names, goals)
    _refresh(db)


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _task(db: Db, task: str) -> Record:
    return db.need("tasks", task, "name", noun="task")


def _project(db: Db, project: str) -> Record:
    return db.need("projects", project, "name", noun="project")


def _section(project: Record, section: str) -> str:
    found = next((s for s in project["sections"] if s.casefold() == section.strip().casefold()), None)
    if not found:
        raise not_found(f"{project['name']} has no section '{section}'.", project["sections"])
    return found


def _filled(record: Record) -> Record:
    return {name: value for name, value in record.items() if value not in (None, "", [])}


def _newest(records: list[Record]) -> list[Record]:
    return sorted(records, key=lambda r: (r["created_at"], r["gid"]), reverse=True)


def _blockers(db: Db, task: Record) -> list[Record]:
    """The open tasks that this one waits for."""
    return [t for t in (db.get("tasks", gid) for gid in task["dependencies"]) if t and not t["completed"]]


def _waiting(db: Db, task: Record) -> list[Record]:
    """The open tasks that wait for this one."""
    return [t for t in db.rows("tasks", completed=False) if task["gid"] in t["dependencies"]]


def _late(db: Db, task: Record) -> int:
    """Days past the due date of an open task."""
    if task["completed"] or not task["due_on"]:
        return 0
    return max(0, (db.today - date.fromisoformat(task["due_on"])).days)


def _is_new(db: Db, task: Record) -> bool:
    return (db.today - date.fromisoformat(task["assigned_at"][:10])).days <= 3


def _my_section(db: Db, task: Record) -> str:
    """Where a task is in My Tasks. Asana moves it up by itself when its date comes closer."""
    days = (date.fromisoformat(task["due_on"]) - db.today).days if task["due_on"] else 99
    return MY_SECTIONS[0 if _is_new(db, task) else 1 if days <= 0 else 2 if days <= 7 else 3]


def _row(db: Db, task: Record) -> Record:
    """A task as a line in a list."""
    kind = task["resource_subtype"]
    row = {
        **pick(task, "gid", "name", "assignee", "due_on", "project", "section"),
        "completed": task["completed"] or None,
        "resource_subtype": None if kind == "default_task" else kind,
        "approval_status": task["approval_status"],
        "subtask_of": task["parent"] and db.get("tasks", task["parent"])["name"],
        "days_overdue": _late(db, task) or None,
        "blocked_by": [] if task["completed"] else [t["name"] for t in _blockers(db, task)],
    }
    return {**_filled(row), "assignee": task["assignee"]}


def _refresh(db: Db) -> None:
    """Brings along what Asana works out by itself: what is blocked or late, My Tasks, all progress, the last status."""

    def share(tasks: list[Record]) -> int:
        return round(100 * sum(t["completed"] for t in tasks) / max(1, len(tasks)))

    seat = next(p.name for p in db.people if p.number == world.colleague(SEAT).number)
    for task in db.rows("tasks"):
        waits = [] if task["completed"] else _blockers(db, task)
        open_state = "Overdue" if _late(db, task) else "Blocked" if waits else "Open"
        db.change(
            "tasks",
            task["gid"],
            state="Completed" if task["completed"] else open_state,
            blocked_by=", ".join(t["name"] for t in waits) or None,
            in_my_tasks=task["assignee"] == seat and not task["completed"],
            assignee_section=_my_section(db, task),
        )
    for project in db.rows("projects"):
        inside = db.rows("tasks", project=project["name"])
        last = _newest(db.rows("status_updates", project=project["name"]))[0]
        done = sum(t["completed"] for t in inside)
        numbers = {"num_tasks": len(inside), "num_completed_tasks": done, "percent_complete": share(inside)}
        db.change("projects", project["gid"], status=STATUS[last["status_type"]], **numbers)
    for goal in db.rows("goals"):
        inside = [t for name in goal["projects"] for t in db.rows("tasks", project=name)]
        if goal["progress_source"] == "milestones":
            inside = [t for t in inside if t["resource_subtype"] == "milestone"]
        percent = goal["percent_complete"] if goal["progress_source"] == "manual" else share(inside)
        year, month, _ = goal["due_on"].split("-")
        period = f"Q{(int(month) + 2) // 3} FY{year[2:]}"
        db.change("goals", goal["gid"], percent_complete=percent, time_period=period)


def _tell(db: Db, task: Record, text: str, kind: str = "system") -> Record:
    """Adds a line to the activity of a task: a comment, or what Asana notes when somebody changes something."""
    number = db.next_number("stories")
    story = {"gid": str(number), "task": task["gid"], "type": kind}
    return db.add("stories", number, {**story, "created_by": db.me.name, "created_at": db.now, "text": text})


def _day(db: Db, text: str, past: bool = False) -> str:
    """A date as Asana stores it. A due date can't be in the past, but people may search there."""
    try:
        day = date.fromisoformat(text.strip())
    except ValueError:
        raise refuse(f"'{text}' is not a date. Write it like {db.today.isoformat()}.") from None
    if day < db.today and not past:
        raise refuse(f"A due date can't be in the past, and {day} is. Today is {db.today}.")
    return day.isoformat()


# ---- Tools -----------------------------------------------------------------------------------------------------------

Task = Annotated[str, "Name of the task, a part of it, or its gid."]
Project = Annotated[str, "Name of the project, or a part of it."]
DueOn = Annotated[str, "Date such as 2027-01-15. It can't be in the past."]


@system.read("Get my tasks")
def get_my_tasks(db: Db) -> Record:
    """List the open tasks of the signed-in person in the sections of My Tasks: Recently assigned (the last three days),
    Today (due today, and everything overdue), Upcoming (the next seven days) and Later. Use this for "what do I have to
    do?" and "what is new for me?"."""
    mine = sorted(db.rows("tasks", assignee=db.me.name, completed=False), key=lambda t: t["due_on"] or "9")
    sections: dict[str, list[Record]] = {name: [] for name in MY_SECTIONS}
    for task in mine:
        by = {"assigned_by": task["assigned_by"]} if _is_new(db, task) else {}
        sections[_my_section(db, task)].append({**without(_row(db, task), "assignee"), **by})
    return {"assignee": db.me.name, "today": db.today.isoformat(), "open_tasks": len(mine), **sections}


@system.read("Search tasks")
def search_tasks(
    db: Db,
    text: Annotated[str, "Words from the name, the description or a comment."] = "",
    assignee: Annotated[str, 'Whose tasks: a name or "me".'] = "",
    project: Annotated[str, "Only tasks in this project. A part of the name is enough."] = "",
    due_before: Annotated[str, "Only tasks that are due before this date, such as 2027-01-15."] = "",
    stuck_only: Annotated[bool, "Only tasks that are overdue or blocked by another one."] = False,
    include_completed: Annotated[bool, "Also show completed tasks."] = False,
    limit: Annotated[int, "How many tasks to return at most."] = 20,
) -> Record:
    """Find tasks across all projects by words, assignee, project or due date, the earliest first. Can show only what is
    overdue or blocked. Use this when the user asks about work of others, a topic, or everything that is late."""
    words = text.casefold().split()
    who = db.person(assignee).name if assignee else ""
    where = _project(db, project)["name"] if project else ""
    end = _day(db, due_before, past=True) if due_before else ""
    said: dict[str, str] = {}
    for story in db.rows("stories", type="comment"):
        said[story["task"]] = f"{said.get(story['task'], '')} {story['text']}"
    found = []
    for task in db.rows("tasks"):
        top = db.get("tasks", task["parent"]) if task["parent"] else task
        line = f"{task['name']} {task['notes']} {said.get(task['gid'], '')}".casefold()
        if (
            (include_completed or not task["completed"])
            and all(word in line for word in words)
            and who in ("", task["assignee"])
            and where in ("", top["project"])
            and (not end or (task["due_on"] or "9") < end)
            and (not stuck_only or _late(db, task) or _blockers(db, task))
            and (top["project"] or db.me.name in (task["assignee"], task["created_by"]))
        ):
            found.append(task)
    found.sort(key=lambda t: t["due_on"] or "9")
    return {"total": len(found), "tasks": [_row(db, t) for t in found[: max(1, limit)]]}


@system.read("Get a task")
def get_task(db: Db, task: Task) -> Record:
    """Get one task with its description, subtasks, the tasks that block it, the tasks that wait for it, and its latest
    comments. Use this to find out why something isn't done, who has to act, or what people said."""
    found = _task(db, task)
    parent = db.get("tasks", found["parent"]) if found["parent"] else found
    field = db.rows("projects", name=parent["project"])[0]["custom_field"]["name"] if parent["project"] else ""
    few = ("name", "assignee", "due_on", "completed")
    comments = _newest(db.rows("stories", task=found["gid"], type="comment"))
    blockers = [without(_row(db, t), "gid", "project") for t in _blockers(db, found)]
    return _filled(
        {
            **_row(db, found),
            **pick(found, "notes", "completed_at", "completed_by", "created_by", "assigned_by"),
            "custom_fields": _filled({field: found.get(field)}) or None,
            "blocked_by": [] if found["completed"] else blockers,
            "blocking": [pick(t, "name", "assignee", "due_on") for t in _waiting(db, found)],
            "subtasks": [pick(t, *few) for t in db.rows("tasks", parent=found["gid"])],
            "comments": [pick(c, "created_by", "created_at", "text") for c in comments[:8]],
        }
    )


@system.read("Get task activity")
def get_task_stories(db: Db, task: Task) -> Record:
    """List the activity of a task, oldest first: comments, and who assigned, moved, changed or completed it and when.
    Use this for "what happened with this task?"."""
    found = _task(db, task)
    stories = _newest(db.rows("stories", task=found["gid"]))[::-1]
    first = {"type": "system", "created_by": found["created_by"], "created_at": found["created_at"]}
    shown = [{**first, "text": "created this task"}, *stories]
    return {"task": found["name"], "stories": [pick(s, "type", "created_by", "created_at", "text") for s in shown]}


@system.read("Get project tasks")
def get_tasks(
    db: Db,
    project: Project,
    section: Annotated[str, "Only this section, for example Before day one. Leave empty for all."] = "",
    open_only: Annotated[bool, "Leave out completed tasks."] = False,
) -> Record:
    """List the tasks of a project, section by section, as in its list or board, and the custom field that it has. Use
    this for "show me the project" and before you add a task to a section."""
    found = _project(db, project)
    wanted = [_section(found, section)] if section else found["sections"]
    tasks = [t for t in db.rows("tasks", project=found["name"]) if not (open_only and t["completed"])]
    field = found["custom_field"]
    lists: dict[str, list[Record]] = {name: [] for name in wanted}
    for task in tasks:
        if task["section"] in lists:
            row = {**without(_row(db, task), "project", "section"), field["name"]: task[field["name"]]}
            lists[task["section"]].append(_filled(row))
    return {**pick(found, "name", "team", "owner", "status", "custom_field"), "sections": lists}


@system.read("Get projects")
def get_projects(
    db: Db,
    team: Annotated[str, "Only projects of this team, for example People."] = "",
    owner: Annotated[str, 'Only projects of this person. "me" is the signed-in person.'] = "",
) -> Record:
    """List the projects with their team, owner, status, dates and number of completed tasks. Use this when the user
    doesn't name a project, or asks what a team is working on."""
    rows = db.rows("projects")
    if team:
        name = db.need("teams", team, "name", noun="team")["name"]
        rows = [p for p in rows if p["team"] == name]
    if owner:
        who = db.person(owner).name
        rows = [p for p in rows if p["owner"] == who]
    fields = ("name", "team", "owner", "status", "start_on", "due_on", "num_tasks", "num_completed_tasks", "notes")
    return {"total": len(rows), "projects": [pick(p, *fields) for p in rows]}


def _overview(db: Db, project: Record) -> Record:
    """How a project is doing: its last status update, and the tasks that need somebody."""
    updates = _newest(db.rows("status_updates", project=project["name"]))
    tasks = sorted(db.rows("tasks", project=project["name"], completed=False), key=lambda t: t["due_on"] or "9")
    soon = (db.today + timedelta(days=7)).isoformat()
    late = [t for t in tasks if _late(db, t)]
    waits = [t for t in tasks if t not in late and _blockers(db, t)]
    rest = [t for t in tasks if t not in late + waits and (t["due_on"] or "9") <= soon]
    lists = {"overdue": late, "blocked": waits[:6], "due_in_seven_days": rest}
    few = ("name", "assignee", "due_on")
    return _filled(
        {
            **pick(project, "name", "owner", "status", "due_on", "num_tasks", "num_completed_tasks"),
            "latest_status_update": pick(updates[0], "title", "text", "author", "created_at"),
            "earlier": [f"{u['created_at'][:10]} {STATUS[u['status_type']]}: {u['title']}" for u in updates[1:4]],
            "next_milestone": next((pick(t, *few) for t in tasks if t["resource_subtype"] == "milestone"), None),
            **{name: [without(_row(db, t), "gid", "project") for t in some] for name, some in lists.items()},
        }
    )


@system.read("Get status overview")
def get_status_overview(
    db: Db, keywords: Annotated[str, "Words from the name of a project or portfolio, for example Maya or London."]
) -> Record:
    """Report how a project is doing: its status with the reason, what is overdue, what is blocked by what, what is due
    in the next seven days, and the next milestone. For a portfolio it reports on every project inside. Use this for
    "how is it going?" and "are we ready?"."""
    words = keywords.casefold().split()
    names = {n for p in db.rows("portfolios") if all(w in p["name"].casefold() for w in words) for n in p["items"]}
    rows = db.rows("projects")
    found = [p for p in rows if p["name"] in names or all(w in p["name"].casefold() for w in words)]
    if not found or not words:
        known = [r["name"] for table in ("projects", "portfolios") for r in db.rows(table)]
        raise not_found(f"No project or portfolio is called '{keywords}'.", known)
    return {"today": db.today.isoformat(), "projects": [_overview(db, p) for p in found]}


@system.read("Get portfolio items")
def get_items_for_portfolio(
    db: Db, portfolio: Annotated[str, "Name of the portfolio. Leave empty for the signed-in person's own."] = ""
) -> Record:
    """List the projects in a portfolio side by side: status, owner, due date, how many tasks are completed and how many
    are overdue, and the title of the latest status update. Use this for "how are my projects doing?"."""
    rows = db.rows("portfolios")
    mine = next((p for p in rows if p["owner"] == db.me.name), rows[0])
    found = db.need("portfolios", portfolio, "name", noun="portfolio") if portfolio else mine
    items = []
    for name in found["items"]:
        project = _overview(db, db.rows("projects", name=name)[0])
        items.append(
            {
                **pick(project, "name", "owner", "status", "due_on", "num_tasks", "num_completed_tasks"),
                "overdue_tasks": len(project.get("overdue", [])),
                "latest_status_update": project["latest_status_update"]["title"],
            }
        )
    others = [p["name"] for p in rows if p["name"] != found["name"]]
    return {**pick(found, "name", "owner"), "items": items, "other_portfolios": others}


@system.read("Get goals")
def get_goals(
    db: Db, owner: Annotated[str, 'Only goals of this person. "me" is the signed-in person. Empty for all.'] = ""
) -> Record:
    """List the goals with their owner, status, progress in percent, time period, the goal above, and the projects
    behind them. Use this for "are we on track?", "which goals are at risk?" and "why do we do this?"."""
    rows = db.rows("goals", **({"owner": db.person(owner).name} if owner else {}))
    how = {"manual": "typed in by the owner", "tasks": "completed tasks", "milestones": "completed milestones"}
    goals = [_filled({**without(g, "gid"), "progress_source": how[g["progress_source"]]}) for g in rows]
    return {"total": len(goals), "goals": goals}


@system.read("Get teams")
def get_teams(db: Db) -> Record:
    """List the teams with what they do, their members and their projects. Use this to find out who works together or
    where a new task belongs."""
    teams = db.rows("teams")
    for team in teams:
        team["projects"] = [p["name"] for p in db.rows("projects", team=team["name"])]
    return {"teams": [without(team, "gid") for team in teams]}


def _add(db: Db, name: str, who: str | None, due_on: str, **more: Any) -> Record:
    """Adds a task as somebody would in Asana, with everything that nobody filled in left empty."""
    if not name.strip():
        raise refuse("The task needs a name.")
    number = db.next_number("tasks")
    empty = ("project", "section", "parent", "completed_at", "completed_by", "approval_status")
    task = {
        "gid": str(number),
        "name": name.strip()[:255],
        "resource_subtype": "default_task",
        **dict.fromkeys(empty),
        "assignee": who,
        "due_on": _day(db, due_on) if due_on.strip() else None,
        "completed": False,
        "notes": "",
        "dependencies": [],
        "created_by": db.me.name,
        "created_at": db.now,
        "assigned_at": db.now,
        "assigned_by": db.me.name,
        **more,
    }
    db.add("tasks", number, task)
    if who:
        _tell(db, task, f"assigned this task to {who}")
    _refresh(db)
    return _row(db, task)


@system.write("Create a task")
def create_task(
    db: Db,
    name: Annotated[str, "What somebody has to do, starting with a verb."],
    project: Annotated[str, "Project to put it in. Without one it is a private task of the signed-in person."] = "",
    section: Annotated[str, "Section of the project. Without one it goes to the first."] = "",
    assignee: Annotated[str, 'Who does it: a name or "me". Leave empty if nobody has it yet.'] = "",
    due_on: DueOn = "",
    notes: Annotated[str, "Description: what it is about, and how to see that it is done."] = "",
) -> Record:
    """Create a task in a project and section, with an assignee and a due date. Without a project it goes to the
    signed-in person's own My Tasks, where only they see it. Use create_subtask for a step inside another task."""
    who = db.person(assignee).name if assignee else None
    if not project:
        task = _add(db, name, who or db.me.name, due_on, notes=notes.strip())
        return {"message": f"Created '{task['name']}', a private task.", "task": task}
    found = _project(db, project)
    place = {"project": found["name"], "section": _section(found, section) if section else found["sections"][0]}
    task = _add(db, name, who, due_on, **place, notes=notes.strip(), **{found["custom_field"]["name"]: None})
    return {"message": f"Created '{task['name']}' in {found['name']}, {place['section']}.", "task": task}


@system.write("Create a subtask")
def create_subtask(
    db: Db,
    parent_task: Annotated[str, "Name of the task that gets the subtask, or a part of it."],
    name: Annotated[str, "What somebody has to do, starting with a verb."],
    assignee: Annotated[str, 'Who does it: a name or "me". Leave empty if nobody has it yet.'] = "",
    due_on: DueOn = "",
) -> Record:
    """Add a subtask: a step inside another task, with an assignee and a due date of its own."""
    parent = _task(db, parent_task)
    if parent["completed"]:
        raise refuse(f"'{parent['name']}' is completed already. Create a new task instead.")
    task = _add(db, name, db.person(assignee).name if assignee else None, due_on, parent=parent["gid"])
    _tell(db, parent, f"added a subtask: {task['name']}")
    late = parent["due_on"] and task.get("due_on", "") > parent["due_on"]
    warning = f"'{parent['name']}' is due earlier, on {parent['due_on']}." if late else ""
    steps = [pick(t, "name", "assignee", "due_on", "completed") for t in db.rows("tasks", parent=parent["gid"])]
    return _filled({"message": f"Added to '{parent['name']}'.", "task": task, "warning": warning, "subtasks": steps})


@system.write("Update a task", idempotent=True)
def update_task(
    db: Db,
    task: Task,
    due_on: DueOn = "",
    assignee: Annotated[str, 'Who has it from now on: a name, "me" or "nobody".'] = "",
    section: Annotated[str, "Section of the same project to move it to."] = "",
    name: Annotated[str, "New name."] = "",
    notes: Annotated[str, "New description. It replaces the old one."] = "",
    custom_field: Annotated[str, "New value for the project's own field, for example Equipment for Area."] = "",
) -> Record:
    """Change a task: its due date, assignee, section, name, description or custom field. Only what you name changes.
    The answer warns when other tasks wait for this one and are due before it now. Use complete_task to complete it."""
    found = _task(db, task)
    new: Record = {}
    if due_on.strip():
        new["due_on"] = _day(db, due_on)
    if assignee.strip():
        new["assignee"] = None if assignee.strip().casefold() == "nobody" else db.person(assignee).name
    if name.strip() or notes.strip():
        new |= _filled({"name": name.strip()[:255], "notes": notes.strip()})
    if section.strip() or custom_field.strip():
        if not found["project"]:
            raise refuse(f"'{found['name']}' isn't in a project, so it has no section and no custom field.")
        project = _project(db, found["project"])
        field, options = project["custom_field"].values()
        if section.strip():
            new["section"] = _section(project, section)
        if custom_field.strip():
            text = custom_field.strip()
            new[field] = next((o for o in options if o.casefold() == text.casefold()), None)
            if options and not new[field]:
                raise not_found(f"{field} has no option '{text}'.", options)
            if not options:
                if not text.isdecimal():
                    raise refuse(f"{field} is a number.")
                new[field] = int(text)
    new = {key: value for key, value in new.items() if found.get(key) != value}
    if not new:
        raise refuse(f"Nothing to change in '{found['name']}'.", task=_row(db, found))
    before = pick(found, *new)
    if "assignee" in new:
        new |= {"assigned_at": db.now, "assigned_by": db.me.name}
        _tell(db, found, f"assigned this task to {new['assignee']}" if new["assignee"] else "removed the assignee")
    for key in before:
        if key != "assignee":
            words = f"from {before[key]} to {new[key]}" if key not in ("notes", "name") else ""
            _tell(db, found, f"changed the {key.replace('_', ' ').replace('due on', 'due date')} {words}".strip())
    changed = db.change("tasks", found["gid"], **new)
    _refresh(db)
    early = [t for t in _waiting(db, changed) if changed["due_on"] and (t["due_on"] or "9") < changed["due_on"]]
    warning = "These tasks wait for this one, but are due before it now." if "due_on" in new and early else ""
    return _filled(
        {
            "message": f"Updated '{changed['name']}'.",
            "before": before,
            "after": pick(changed, *before),
            "task": _row(db, changed),
            "warning": warning,
            "due_too_early": [pick(t, "name", "assignee", "due_on") for t in early] if warning else [],
        }
    )


@system.write("Complete a task")
def complete_task(
    db: Db,
    task: Task,
    approval_status: Annotated[str, "Only for an approval: approved, changes_requested or rejected."] = "",
    complete_anyway: Annotated[bool, "Complete it although it is blocked. Only after the person has said so."] = False,
) -> Record:
    """Mark a task as completed. When it still waits for an open task, this warns first and changes nothing. An approval
    needs a decision. The answer says which tasks aren't blocked any more, and who has them."""
    found = _task(db, task)
    name = found["name"]
    if found["completed"]:
        raise refuse(f"{found['completed_by']} completed '{name}' on {found['completed_at'][:10]}.")
    decision = approval_status.strip().casefold().replace(" ", "_")
    if found["resource_subtype"] == "approval" and decision not in DECISIONS:
        raise refuse(f"'{name}' is an approval. It needs a decision.", decisions=DECISIONS)
    if (waits := _blockers(db, found)) and not complete_anyway:
        first = " and ".join(f"'{t['name']}' ({t['assignee'] or 'nobody'})" for t in waits)
        ask = "Ask the person. If they still want it, call this again with complete_anyway set to true."
        raise refuse(f"'{name}' is still blocked by {first}.", blocked_by=[_row(db, t) for t in waits], next=ask)
    decided = decision if found["resource_subtype"] == "approval" else None
    done = {"completed": True, "completed_at": db.now, "completed_by": db.me.name, "approval_status": decided}
    changed = db.change("tasks", found["gid"], **done)
    _tell(db, found, f"completed this task: {decided.replace('_', ' ')}" if decided else "completed this task")
    _refresh(db)
    waiting = _waiting(db, changed)
    warning = "The answer wasn't a yes, but these tasks can go on now. Tell the people who have them."
    steps = [pick(t, "name", "assignee") for t in db.rows("tasks", parent=found["gid"], completed=False)]
    return _filled(
        {
            "message": f"Completed '{name}'." + (f" Decision: {decided.replace('_', ' ')}." if decided else ""),
            "task": _row(db, changed),
            "no_longer_blocked": [pick(t, "name", "assignee", "due_on") for t in waiting if not _blockers(db, t)],
            "still_blocked": [without(_row(db, t), "gid") for t in waiting if _blockers(db, t)],
            "warning": warning if waiting and decided in ("changes_requested", "rejected") else "",
            "open_subtasks": steps,
        }
    )


@system.write("Add a comment")
def add_comment(
    db: Db, task: Task, text: Annotated[str, "What to say. Everybody who follows the task gets it in their inbox."]
) -> Record:
    """Write a comment on a task in the name of the signed-in person: an answer, a question, or news. Name a colleague
    in full when the comment is for them."""
    found = _task(db, task)
    if not text.strip():
        raise refuse("The comment is empty.")
    story = _tell(db, found, text.strip()[:3000], "comment")
    others = [s["created_by"] for s in db.rows("stories", task=found["gid"], type="comment")]
    told = dict.fromkeys(who for who in (found["assignee"], found["created_by"], *others) if who and who != db.me.name)
    comment = pick(story, "created_by", "created_at", "text")
    return {"message": f"Commented on '{found['name']}'.", "comment": comment, "goes_to": list(told)}


@system.write("Post a project status")
def create_project_status_update(
    db: Db,
    project: Project,
    status_type: Annotated[str, "on_track, at_risk, off_track, on_hold or complete."],
    text: Annotated[str, "What happened, what is in the way, and what comes next. Two to five sentences."],
    title: Annotated[str, "A short headline. Without one it is the date."] = "",
) -> Record:
    """Post a status update on a project. It sets the color that everybody sees in the project, in portfolios and in
    reports, and goes to all members. Show the text to the person first."""
    found = _project(db, project)
    kind = status_type.strip().casefold().replace(" ", "_").replace("-", "_")
    if kind not in STATUS:
        raise not_found(f"'{status_type}' is not a project status.", STATUS)
    if not text.strip():
        raise refuse("A status update needs a text, or nobody knows why.")
    number = db.next_number("status_updates")
    update = {
        "gid": str(number),
        "project": found["name"],
        "status_type": kind,
        "title": title.strip()[:120] or f"Status update, {db.today:%B} {db.today.day}",
        "text": text.strip()[:3000],
        "author": db.me.name,
        "created_at": db.now,
    }
    db.add("status_updates", number, update)
    _refresh(db)
    now, before = STATUS[kind].lower(), found["status"].lower()
    message = f"{found['name']} is {now}" + (" as before." if now == before else f" now. Before, it was {before}.")
    return {"message": message, "status_update": without(update, "gid")}
