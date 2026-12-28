"""SAP SuccessFactors, as a demo: job information, time off, goals, learning, hiring, onboarding and succession."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from datetime import date, timedelta
from itertools import islice, takewhile
from typing import Annotated

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import CITY_POWER, DOCK_DELIVERY, LAUNCH, LONDON_MOVE, NEW_HIRE, NEW_HIRE_START, PEOPLE, SEAT

STAGES = ("New Application", "Phone Screen", "Interview", "Offer", "Hired")
OUT = ("Not Selected", "Withdrawn by Candidate", "Requisition Closed")
GOAL_STATES = ("Not Started", "On Track", "Behind Schedule", "Completed", "Postponed")


def _in_four_weeks(db: Db) -> Record:
    wednesday = db.today + timedelta(days=30 - db.today.weekday())
    return {
        "time_type": "Vacation",
        "start_date": wednesday.isoformat(),
        "end_date": (wednesday + timedelta(days=2)).isoformat(),
    }


system = System(
    id="successfactors",
    product="SAP SuccessFactors",
    vendor="SAP SE",
    area="People and HR",
    segment="enterprise",
    about="Look after people from their first day on: records, time off, goals, learning, hiring and succession.",
    terms=(
        "Everyone has a user ID, a position and job information. Time off is an absence that counts against a time "
        "account. What waits for a person is a To-Do. Goals sit in the goal plan of the year, each with a weight and "
        "a percentage. Applicants move through the statuses of a job requisition. A new hire has an onboarding process "
        "with tasks. Managers see their own team, HR sees everyone."
    ),
    screens=(
        Screen(
            "To-Dos",
            "todos",
            (
                Column("To-Do", "todoEntryName", under="note"),
                Column("Business task", "categoryLabel"),
                Column("Responsible", "user"),
                Column("Due", "dueDate", "date"),
                Column("Status", "status", "status"),
            ),
            group="productArea",
            order=("Time Management", "Onboarding", "Recruiting"),
            sort="dueDate",
        ),
        Screen(
            "Time Off",
            "employee_time",
            (
                Column("Employee", "employee", "person"),
                Column("Time type", "timeType", under="comment"),
                Column("From", "startDate", "date"),
                Column("To", "endDate", "date"),
                Column("Days", "quantityInDays", "number"),
                Column("Status", "approvalStatus", "status"),
            ),
            group="approvalStatus",
            order=("PENDING", "APPROVED", "REJECTED", "CANCELLED"),
            sort="startDate",
        ),
        Screen(
            "Performance Goals",
            "goals",
            (
                Column("Goal", "name", under="metric"),
                Column("Weight", "weight", "percent"),
                Column("% Complete", "done", "percent"),
                Column("Due", "due", "date"),
                Column("Status", "state", "status"),
            ),
            group="user",
        ),
        Screen(
            "Learning Assignments",
            "learning_assignments",
            (
                Column("Item", "title", under="componentID"),
                Column("Learner", "user"),
                Column("Assignment type", "assignmentType"),
                Column("Required by", "requiredDate", "date"),
                Column("Status", "completionStatus", "status"),
            ),
            sort="requiredDate",
        ),
        Screen(
            "Candidate Pipeline",
            "applications",
            (
                Column("Candidate", "candidate", under="currentTitle"),
                Column("Requisition", "jobTitle", under="jobReqId"),
                Column("Rating", "averageRating", "number"),
                Column("Source", "source"),
                Column("Applied", "applicationDate", "date"),
            ),
            group="status",
            order=(*STAGES, *OUT),
            board=True,
        ),
    ),
    asks=(
        Ask("What is waiting for me in SuccessFactors?", "get_my_todos"),
        Ask("How far along is Maya Fischer's onboarding?", "get_onboarding_process", {"new_hire": NEW_HIRE}),
        Ask(
            "Make Henrietta Mueller the buddy of Maya Fischer.",
            "assign_buddy",
            {"new_hire": NEW_HIRE, "buddy": "Henrietta Mueller"},
        ),
        Ask(
            "Approve Henrietta's time off.",
            "approve_or_decline_todo",
            {"todo": "Approve Time Off: Henrietta Mueller", "decision": "approve"},
        ),
        Ask("How many vacation days do I have left?", "get_time_account_balances", {"employee": "me"}),
        Ask("Request vacation for me from Wednesday to Friday in four weeks.", "create_employee_time", _in_four_weeks),
        Ask("How is my team doing with its goals?", "list_goals", {"employee": "my team"}),
        Ask(
            "Set my launch goal to 65 percent and note that the launch colors are decided.",
            "update_goal",
            {"goal": "Launch Room Bar 2 on time", "percent_complete": 65, "achievement": "Decided the launch colors"},
        ),
        Ask(
            "Who in my team has overdue training?",
            "list_learning_assignments",
            {"employee": "my team", "overdue_only": True},
        ),
        Ask(
            "Where do the applicants for the UX Researcher stand?",
            "get_candidate_pipeline",
            {"requisition": "UX Researcher"},
        ),
    ),
    skill=Skill(
        name="people-and-talent",
        description=(
            "Use when the user asks about time off, days left, approvals or To-Dos in SAP SuccessFactors, about "
            "goals, feedback, training, applicants, successors or the onboarding of a new hire, or wants to request, "
            "approve, assign or update any of these."
        ),
        body="""Help employees and managers get things done in SAP SuccessFactors.

## Find out

- "What is waiting for me?": call `get_my_todos`. Start with what is overdue. If a request clashes with a goal or with
  somebody else's time off, say so before you talk about approving it.
- Days off that are left: `get_time_account_balances`. Who is away and when: `list_employee_times` with "my team".
- A new hire: `get_onboarding_process`. Name what is open, who has it, and how many days are left until the start.
- Goals: `list_goals`. Give the overall progress first, then the goals that are behind.
- Applicants: `get_candidate_pipeline`. Without a requisition it lists the open ones.

## Change something

1. Look the record up first, so that you change the right one.
2. Say what will change, with names and dates, and wait for the person to agree.
3. Then call `create_employee_time`, `approve_or_decline_todo`, `update_goal`, `assign_learning_item`,
   `give_feedback`, `move_applicant` or `assign_buddy`.
4. Say what happens next, such as who has to approve.

If the person declines a request or turns an applicant down, ask for the reason and never make one up. Show feedback
before you send it.

## Keep it private

People see their own data and that of the people below them. If SuccessFactors says no, explain why and don't look for a
way around it. Talk about successors only with the manager of that team.

## How to answer

- Lead with the answer, then at most seven lines of detail.
- Say "six days overdue" instead of only giving the date.
- Give time off in days, such as 11.5 days.""",
    ),
    tones={
        **dict.fromkeys(("Completed", "APPROVED", "On Track", "Hired"), "ok"),
        **dict.fromkeys(("Open", "PENDING", "Postponed", "Offer"), "warn"),
        **dict.fromkeys(("REJECTED", "Behind Schedule", "Not Selected"), "stop"),
        **dict.fromkeys(("In Progress", "Phone Screen", "Interview"), "info"),
        **dict.fromkeys(("CANCELLED", "Not Started", "New Application", "Withdrawn by Candidate"), "calm"),
        "Requisition Closed": "calm",
    },
)

# ---- Records. A date is a number of days from today. -----------------------------------------------------------------

# Department: business unit, division, number in the cost center
ORGS = {
    "Executive": ("Corporate", "Executive Office", 1000),
    "Legal": ("Corporate", "Legal", 1100),
    "Product": ("Products", "Workplace Products", 2100),
    "Marketing": ("Commercial", "Marketing and Sales", 3100),
    "Sales": ("Commercial", "Marketing and Sales", 3200),
    "Retail": ("Commercial", "Retail", 3300),
    "Operations": ("Operations", "Supply Chain and Facilities", 4100),
    "Manufacturing": ("Operations", "Louisville Plant", 4200),
    "Human Resources": ("Corporate", "People", 5100),
    "Finance": ("Corporate", "Finance", 5200),
    "IT": ("Corporate", "IT and Security", 5300),
}
# Country: company, hours a week, vacation days a year
COUNTRIES = {
    "US": ("Contoso Inc. (1710)", 40, 20),
    "GB": ("Contoso UK Ltd. (1110)", 37.5, 25),
    "DE": ("Contoso Deutschland GmbH (1010)", 40, 30),
    "SG": ("Contoso Singapore Pte. Ltd. (2310)", 40, 18),
}
# Public holidays. 11-4Thu is the fourth Thursday in November, 05-LMon the last Monday in May, E+1 the day after Easter.
HOLIDAYS = {
    "US": "01-01 01-3Mon 05-LMon 06-19 07-04 09-1Mon 11-4Thu 12-25",
    "GB": "01-01 E-2 E+1 05-1Mon 05-LMon 08-LMon 12-25 12-26",
    "DE": "01-01 01-06 E-2 E+1 05-01 E+39 E+50 E+60 08-15 10-03 11-01 12-25 12-26",
    "SG": "01-01 E-2 05-01 08-09 12-25",
}
CALENDARS = {"Seattle": "US_WA", "Louisville": "US_KY", "San Diego": "US_CA", "London": "GB_ENG", "Munich": "DE_BY"}
SICK = "Sick Leave"
TIME_TYPES = ("Vacation", "Floating Holiday", "Volunteer Day", "Parental Leave", "Business Trip", SICK)
COUNTS = ("PENDING", "APPROVED")

# Who, time type, first day, working days, status, requested, comment
ABSENCES = (
    (SEAT, "Vacation", -58, 3, "APPROVED", -82, "Long weekend at the coast"),
    (SEAT, "Vacation", 96, 5, "APPROVED", -9, "Family visit"),
    ("Lidia Holloway", "Vacation", 8, 2, "APPROVED", -11, "Moving to a new apartment"),
    ("Lidia Holloway", SICK, -19, 1, "APPROVED", -19, ""),
    ("Irvin Sayers", "Vacation", LAUNCH - 1, 4, "PENDING", -6, "My sister's wedding. I can take calls on launch day."),
    ("Irvin Sayers", "Vacation", -61, 5, "APPROVED", -90, "Hiking with friends"),
    ("Grady Archie", "Volunteer Day", 17, 1, "APPROVED", -5, "Repair day at the library"),
    ("Grady Archie", SICK, -5, 2, "APPROVED", -5, ""),
    ("Henrietta Mueller", "Vacation", 28, 5, "PENDING", -3, "Visiting my parents. The firmware is frozen by then."),
    ("Henrietta Mueller", "Vacation", -33, 4, "APPROVED", -60, "Four days without a screen"),
    ("Megan Bowen", "Vacation", 22, 3, "PENDING", -2, "Long weekend with the kids"),
    ("Alex Wilber", "Vacation", 5, 2, "APPROVED", -14, "Concert in Portland"),
    ("Nina Okafor", "Vacation", LONDON_MOVE + 8, 5, "PENDING", -4, "Right after the office move"),
    ("Priya Raman", "Vacation", -27, 4, "APPROVED", -50, "Time with the family"),
    ("Isaiah Langer", "Parental Leave", -150, 30, "APPROVED", -200, ""),
    ("Isaiah Langer", "Vacation", 12, 5, "PENDING", -1, "First trip with the baby"),
    ("Marcus Lee", "Vacation", 10, 3, "CANCELLED", -21, "The trip is off"),
    ("Sofia Keller", "Vacation", -25, 3, "APPROVED", -48, "Friends from Vienna are here"),
    ("Christie Cline", "Vacation", 9, 4, "APPROVED", -20, "Painting the house"),
    ("Lynne Robbins", "Floating Holiday", 25, 1, "PENDING", -2, "My daughter's recital"),
    ("Nestor Wilke", "Vacation", 40, 8, "APPROVED", -35, "Almost two weeks off the grid"),
    ("Daniel Osei", "Vacation", DOCK_DELIVERY + 12, 3, "PENDING", -5, "As soon as the docks are here"),
    ("Hana Suzuki", "Vacation", 45, 6, "APPROVED", -16, "Visiting family in Osaka"),
    ("Oliver Brandt", "Vacation", -6, 3, "APPROVED", -25, "Helping my brother move"),
    ("Carla Mendes", "Vacation", LONDON_MOVE + 11, 5, "PENDING", -3, "A week off once everybody has a desk again"),
    ("Kenji Mori", "Business Trip", LONDON_MOVE - 3, 6, "APPROVED", -12, "London, network for the new office"),
    ("Johanna Lorenz", "Vacation", 3, 2, "APPROVED", -13, "Wine and cheese in Indiana"),
    ("Walt Perkins", "Vacation", 18, 5, "APPROVED", -30, "Fishing with my father"),
    ("Yusuf Demir", "Vacation", -31, 5, "APPROVED", -64, "Wedding in Izmir"),
    ("Lena Hoffmann", "Vacation", 16, 5, "PENDING", -2, "After the month is closed"),
    ("Samira Nasser", "Vacation", 26, 2, "APPROVED", -6, "Parents in town"),
    ("Felix Andersson", "Vacation", 2, 4, "REJECTED", -9, "First free week since the audit"),
)

CUSTOMER, FINANCE, PROCESS, GROWTH = "Customer", "Financial", "Internal Business Process", "Learning and Growth"
WAITING, FINE, BEHIND, DONE, _ = GOAL_STATES
# Whose, category, goal, metric, weight, percent complete, status, due
GOALS = (
    (SEAT, CUSTOMER, "Launch Room Bar 2 on time", "On sale in every country on day one", 40, 55, BEHIND, LAUNCH),
    (SEAT, FINANCE, "Grow meeting room revenue by 15 percent", "4.2 million dollars booked", 25, 71, FINE, 110),
    (SEAT, CUSTOMER, "Lift the rating of our room devices to 4.5", "All reviews, now 4.3", 20, 80, FINE, 130),
    (SEAT, GROWTH, "Get a second developer going in Munich", "First fix in 60 days", 15, 40, FINE, NEW_HIRE_START + 60),
    ("Lidia Holloway", FINANCE, "Agree on prices for Room Bar 2", "Yes from Finance and Sales", 50, 70, FINE, 5),
    ("Lidia Holloway", CUSTOMER, "Close the beta with Woodgrove Bank", "No open points", 30, 100, DONE, -9),
    ("Lidia Holloway", CUSTOMER, "Win two references for the Door Display", "Quotes we may use", 20, 25, BEHIND, 34),
    ("Irvin Sayers", PROCESS, "Get Room Bar 2 certified by Trey Research", "No open findings", 45, 35, BEHIND, 24),
    ("Irvin Sayers", PROCESS, "Run the Room Bar 2 plan to the day", "No milestone is late", 35, 60, FINE, LAUNCH),
    ("Irvin Sayers", FINANCE, "Stay within the Room Bar 2 budget", "At most 5 percent over", 20, 62, FINE, LAUNCH + 20),
    ("Grady Archie", CUSTOMER, "Finish the design of Room Bar 2", "Signed off by Manufacturing", 60, 90, FINE, 3),
    ("Grady Archie", PROCESS, "Use a third less packaging", "Grams for each room device", 40, 20, BEHIND, 75),
    ("Henrietta Mueller", CUSTOMER, "Bring firmware 2.1 to production", "No critical bug left", 50, 85, FINE, 6),
    ("Henrietta Mueller", CUSTOMER, "No echo in long rooms", "Measured in three buildings", 30, 100, DONE, -2),
    ("Henrietta Mueller", GROWTH, "Earn the secure coding certificate", "Exam passed", 20, 0, WAITING, 80),
    ("Miriam Graham", FINANCE, "Grow sales by 12 percent", "Orders against last year", 60, 64, FINE, 120),
    ("Miriam Graham", CUSTOMER, "Sell in two new countries", "Ten orders in each", 40, 30, BEHIND, 90),
    ("Megan Bowen", CUSTOMER, "Bring in 1,000 leads with Quiet offices", "412 so far", 60, 41, FINE, 60),
    ("Megan Bowen", CUSTOMER, "Fill the launch event in Seattle", "150 guests, 20 journalists", 40, 35, FINE, LAUNCH),
    ("Alex Wilber", CUSTOMER, "Press kit for Room Bar 2", "Ready in four languages", 100, 20, FINE, 31),
    ("Adele Vance", FINANCE, "Grow store sales by 8 percent", "5.1 percent so far", 60, 64, FINE, 130),
    ("Adele Vance", CUSTOMER, "Room Bar 2 on display in every store", "On launch day", 40, 30, FINE, LAUNCH),
    ("Priya Raman", FINANCE, f"Win {CITY_POWER}", "28 rooms, about 86,000 pounds", 55, 50, BEHIND, 20),
    ("Priya Raman", CUSTOMER, "Renew Northwind Traders and Relecloud", "Both for two years", 45, 100, DONE, -30),
    ("Nestor Wilke", CUSTOMER, "Deliver 97 percent of orders on time", "93.4 percent so far", 60, 66, FINE, 130),
    ("Nestor Wilke", PROCESS, "Get the Desk Dock back in stock", "600 from Litware", 40, 45, BEHIND, DOCK_DELIVERY),
    ("Daniel Osei", FINANCE, "Save 400,000 dollars on components", "231,000 so far", 70, 58, FINE, 140),
    ("Daniel Osei", PROCESS, "Every invoice matches its order", "One from Litware is blocked", 30, 75, FINE, 45),
    ("Carla Mendes", PROCESS, "London office moved in a weekend", "At work on Monday", 100, 60, FINE, LONDON_MOVE + 3),
    ("Felix Andersson", CUSTOMER, "Answer security questions in five days", "Two of nine late", 100, 40, BEHIND, 40),
    ("Samira Nasser", CUSTOMER, "Solve nine of ten tickets on day one", "84 percent so far", 100, 72, FINE, 100),
)

# Whose, activity, status, goal, latest update, updated
ACTIVITIES = (
    (SEAT, "Decide on the two launch colors", "Working on", "Launch Room Bar 2 on time",
     "Grady needs the answer this week.", -2),
    (SEAT, "Find Maya a mentor outside the team", "On Hold", "Get a second developer going in Munich",
     "Emma sends me three names next week.", -8),
    ("Irvin Sayers", "Get two more units to Trey Research", "Need Help", "Get Room Bar 2 certified by Trey Research",
     "The second parcel never arrived. I need a yes for the courier.", -1),
    ("Irvin Sayers", "Launch call in 20 minutes instead of 60", "Complete", "Run the Room Bar 2 plan to the day",
     "Works since week two. Nobody misses the old one.", -12),
    ("Lidia Holloway", "Price for the bundle with two speakers", "Working on", "Agree on prices for Room Bar 2",
     "Finance agreed to 1,399 for the bar alone.", -4),
    ("Grady Archie", "Try both launch colors in real rooms", "Working on", "Finish the design of Room Bar 2",
     "San Diego is done, Seattle follows.", -3),
    ("Henrietta Mueller", "Two bugs about waking up from standby", "Working on", "Bring firmware 2.1 to production",
     "One of them only happens after a power cut.", -2),
    ("Priya Raman", f"Penetration test for {CITY_POWER}", "Need Help", f"Win {CITY_POWER}",
     "Felix has the report. Their security team asks for it every week.", -1),
)  # fmt: skip
# Whose, achievement, goal, date
ACHIEVEMENTS = (
    (SEAT, "Signed the contract with Litware for the new speaker drivers", "Launch Room Bar 2 on time", -14),
    ("Lidia Holloway", "Closed 17 of 17 open points from the beta", "Close the beta with Woodgrove Bank", -9),
    ("Henrietta Mueller", "Removed the echo in long rooms", "No echo in long rooms", -2),
    ("Grady Archie", "Got rid of the seam at the back of the housing", "Finish the design of Room Bar 2", -3),
    ("Irvin Sayers", "All ten units survived a drop from two meters", "Get Room Bar 2 certified by Trey Research", -20),
    ("Priya Raman", "Relecloud signed for two more years", "Renew Northwind Traders and Relecloud", -30),
)
# About whom, from whom, topic, message, date, whether the manager may read it
FEEDBACK = (
    ("Henrietta Mueller", SEAT, "Munich visit",
     "Thank you for the demo in the long room. You made a hard problem easy to follow, also for Sales.", -9, True),
    ("Irvin Sayers", "Rosalind Meyer", "Certification",
     "You told us early that the parcel was late. Next time, please send the tracking number along.", -6, True),
    ("Lidia Holloway", "Priya Raman", "Woodgrove Bank beta",
     "Customers trust you in these calls. Let them finish before you answer.", -11, True),
    ("Grady Archie", "Megan Bowen", "Launch pictures", "The drawings were great and a day early.", -5, True),
    (SEAT, "Patti Fernandez", "Launch plan",
     "Clear priorities, and you say no when you have to. Give Irvin more room to decide.", -18, True),
    (SEAT, "Henrietta Mueller", "Munich visit", "It helped that you came. Twice a year is not enough.", -8, False),
    ("Megan Bowen", "Alex Wilber", "Campaigns",
     "I would like to hear the goal of a campaign before we talk about channels.", -15, False),
)  # fmt: skip

# Item ID, item type, title, hours, what it is about
ITEMS = (
    ("SEC-101", "ONLINE", "Information Security Basics", 0.75, "Passwords, devices, what to report. Once a year."),
    ("SEC-140", "ONLINE", "Spot and Report Phishing", 0.5, "Twelve real messages. Which ones would you open?"),
    ("COC-100", "ONLINE", "Code of Conduct", 1.0, "Gifts, conflicts of interest and where to ask."),
    ("PRV-110", "ONLINE", "Data Privacy at Work", 0.75, "What counts as personal data, and how long we keep it."),
    ("EHS-205", "ONLINE", "Safe on the Production Line", 1.5, "Lockout, hearing protection and first aid."),
    ("EHS-230", "CLASSROOM", "Forklift Refresher", 4.0, "Two hours of theory, two hours of driving."),
    ("LDR-310", "VIRTUAL CLASS", "Feedback That Helps", 3.0, "Say it so that something changes. Groups of eight."),
    ("LDR-325", "VIRTUAL CLASS", "Welcome a New Team Member", 1.5, "For managers and buddies: the first 90 days."),
    ("PRD-410", "ONLINE", "Room Bar 2 in 30 Minutes", 0.5, "What is new, and how it compares with the first one."),
    ("DEV-220", "ONLINE", "Secure Coding for Devices", 6.0, "Memory, updates and keys. Leads to the certificate."),
    ("DSG-215", "ONLINE", "Design That Everyone Can Use", 3.0, "Contrast, touch targets and sound."),
    ("NEG-300", "CLASSROOM", "Negotiate with Suppliers", 7.0, "One day with practice rounds."),
    ("TRV-050", "DOCUMENT", "Travel and Expense Policy", 0.25, "Read and confirm."),
)
# Who, item, assigned by, assigned, required by, type, status
ASSIGNMENTS = (
    (SEAT, "SEC-101", "Felix Andersson", -36, -6, "Required", "Not Started"),
    (SEAT, "LDR-325", "Emma Clarke", -10, 12, "Optional", "In Progress"),
    (SEAT, "TRV-050", "Pradeep Gupta", -60, -25, "Required", "Completed"),
    ("Lidia Holloway", "SEC-101", "Felix Andersson", -36, -6, "Required", "Completed"),
    ("Lidia Holloway", "NEG-300", SEAT, -21, 48, "Optional", "Not Started"),
    ("Irvin Sayers", "SEC-101", "Felix Andersson", -36, -6, "Required", "In Progress"),
    ("Irvin Sayers", "LDR-310", SEAT, -20, 26, "Optional", "Not Started"),
    ("Grady Archie", "PRV-110", "Emma Clarke", -52, -15, "Required", "Not Started"),
    ("Grady Archie", "SEC-101", "Felix Andersson", -36, -6, "Required", "Completed"),
    ("Henrietta Mueller", "SEC-101", "Felix Andersson", -36, -6, "Required", "Completed"),
    ("Henrietta Mueller", "PRV-110", "Emma Clarke", -14, 9, "Required", "Not Started"),
    ("Henrietta Mueller", "DEV-220", SEAT, -25, 70, "Optional", "In Progress"),
    (NEW_HIRE, "COC-100", "Emma Clarke", -5, NEW_HIRE_START + 7, "Required", "Not Started"),
    (NEW_HIRE, "SEC-101", "Emma Clarke", -5, NEW_HIRE_START + 14, "Required", "Not Started"),
    ("Megan Bowen", "SEC-101", "Felix Andersson", -36, -6, "Required", "Completed"),
    ("Alex Wilber", "PRV-110", "Emma Clarke", -14, 5, "Required", "In Progress"),
    ("Isaiah Langer", "COC-100", "Emma Clarke", -55, -21, "Required", "Not Started"),
    ("Marcus Lee", "PRD-410", "Priya Raman", -4, 40, "Required", "Not Started"),
    ("Sofia Keller", "PRD-410", "Priya Raman", -4, 40, "Required", "In Progress"),
    ("Hana Suzuki", "NEG-300", "Daniel Osei", -12, 47, "Optional", "Not Started"),
    ("Walt Perkins", "EHS-230", "Lee Gu", -22, 10, "Required", "Not Started"),
    ("Rosalind Meyer", "EHS-205", "Lee Gu", -40, -3, "Required", "In Progress"),
    ("Lena Hoffmann", "SEC-140", "Felix Andersson", -18, 3, "Required", "In Progress"),
    ("Adele Vance", "SEC-140", "Felix Andersson", -18, 3, "Required", "Not Started"),
    ("Nestor Wilke", "LDR-310", "Emma Clarke", -35, 14, "Optional", "Not Started"),
)

# Requisition ID, job, department, city, hiring manager, recruiter, status, openings, filled, opened
REQUISITIONS = (
    ("1042", world.NEW_HIRE_JOB, "Product", world.NEW_HIRE_CITY, SEAT, "Yusuf Demir", "Closed", 1, 1, -96),
    ("1047", "Public Sector Sales Lead", "Sales", "London", "Priya Raman", "Yusuf Demir", "Approved", 1, 0, -58),
    ("1051", "UX Researcher", "Product", "San Diego", SEAT, "Yusuf Demir", "Approved", 1, 0, -41),
    ("1055", "Plant Technician", "Manufacturing", "Louisville", "Rosalind Meyer", "Emma Clarke", "Approved", 2, 0, -27),
    ("1058", "Supply Planner", "Operations", "Seattle", "Daniel Osei", "Yusuf Demir", "Pre-Approved", 1, 0, -6),
)
# Requisition ID, applicant, current job, status, rating, source, applied, last moved, comment
NEW = "New Application"
APPLICATIONS = (
    ("1042", NEW_HIRE, "Embedded Developer", "Hired", 4.7, "Referral", -88, -16, "Signed on the first day."),
    ("1042", "Dominik Sauer", "Firmware Developer", "Not Selected", 3.6, "Careers site", -85, -30, "Works best alone."),
    ("1042", "Marta Nowak", "Developer", "Withdrawn by Candidate", 4.1, "Job board", -79, -34, "Took a job nearby."),
    ("1047", "Lucy Harwood", "Key Account Manager", "Offer", 4.6, "Referral", -44, -3, "Three months of notice."),
    ("1047", "Paul Renner", "Sales Consultant", "Interview", 3.9, "Careers site", -37, -8, "Second talk is booked."),
    ("1047", "Aisha Karim", "Bid Manager", "Interview", 4.2, "Agency", -33, -5, "Knows public tenders inside out."),
    ("1047", "Joel Brandstetter", "Account Manager", NEW, None, "Careers site", -4, -4, ""),
    ("1051", "Ines Carvalho", "Senior UX Researcher", "Interview", 4.5, "Agency", -28, -2, "Best so far. Expensive."),
    ("1051", "Caleb Morris", "UX Researcher", "Interview", 3.8, "Referral", -31, -6, "Owes us one more study."),
    ("1051", "Hannah Whitlock", "Design Researcher", "Phone Screen", 4.4, "Careers site", -19, -4,
     "Ran room studies in eight hospitals. Can start in six weeks."),
    ("1051", "Mateo Fuentes", "Service Designer", "Phone Screen", 3.5, "Job board", -15, -7, "Few studies of his own."),
    ("1051", "Clara Lindholm", "Research Assistant", NEW, None, "Careers site", -3, -3, ""),
    ("1051", "Rekha Pillai", "Market Researcher", NEW, None, "Careers site", -2, -2, ""),
    ("1051", "Tobias Kern", "Product Owner", "Not Selected", 2.7, "Job board", -35, -20, "No research background."),
    ("1055", "Colin Mabry", "Quality Inspector", "Interview", 4.3, "Careers site", -18, -5, "Asks good questions."),
    ("1055", "Erin Castellano", "Machine Operator", "Phone Screen", 3.9, "Referral", -12, -3, "Night shift is fine."),
    ("1055", "Gina Petrosky", "Lab Assistant", NEW, None, "Job board", -6, -6, ""),
)  # fmt: skip

# To-Do categories of the product: business task and product area
TIME_OFF, ACTIVITY = 18, 53
CATEGORIES = {
    5: ("Approve Job Requisition", "Recruiting"),
    10: ("Provide Interview Feedback", "Recruiting"),
    TIME_OFF: ("Approve Time Off", "Time Management"),
    ACTIVITY: ("Manager Activities", "Onboarding"),
    54: ("Personal Data Collection", "Onboarding"),
    61: ("Review New Hire Data", "Onboarding"),
    66: ("Compliance Forms", "Onboarding"),
    69: ("E-Signature", "Onboarding"),
}
# To-Do, about whom or what, category, who has to do it, due, completed, note
TODOS = (
    ("Sign the Employment Contract", NEW_HIRE, 69, NEW_HIRE, -14, -16, ""),
    ("Fill In Personal Data", NEW_HIRE, 54, NEW_HIRE, -9, -11, ""),
    ("Review New Hire Data", NEW_HIRE, 61, "Emma Clarke", -6, -8, "The tax class was missing. Complete now."),
    ("Write Welcome Message", NEW_HIRE, ACTIVITY, SEAT, -5, -6, ""),
    ("Schedule Meetings", NEW_HIRE, ACTIVITY, SEAT, -3, -4, "Six in the first week, the first with the whole team."),
    ("Assign a Buddy", NEW_HIRE, ACTIVITY, SEAT, -2, None, "Nobody is assigned yet."),
    ("Furnish Laptop", NEW_HIRE, ACTIVITY, "Samira Nasser", 5, None, "Requested from IT. No delivery date yet."),
    ("Furnish Accounts and Badge", NEW_HIRE, ACTIVITY, "Samira Nasser", 9, None, "Starts when the laptop is here."),
    ("Send Tax and Social Security Forms", NEW_HIRE, 66, NEW_HIRE, 12, None, ""),
    ("Set Goals", NEW_HIRE, ACTIVITY, SEAT, NEW_HIRE_START + 21, None, "Three goals for the first 90 days."),
    ("Provide Interview Feedback", "Ines Carvalho", 10, "Lidia Holloway", 1, None, ""),
    ("Provide Interview Feedback", "Colin Mabry", 10, "Walt Perkins", -1, None, ""),
    ("Approve Job Requisition", "Supply Planner", 5, "Amira Haddad", 4, None, "One new position in the budget."),
)

READINESS = {3: "Ready Now", 2: "Ready in 1 to 2 Years", 1: "Ready in 3 to 5 Years"}
# Who holds the position, who could follow, readiness, rank, emergency cover, status, note
NOMINATIONS = (
    ("Lidia Holloway", "Irvin Sayers", 2, 1, True, "Approved", "Knows every product. Has not set prices yet."),
    ("Lidia Holloway", "Grady Archie", 1, 2, False, "Approved", "Strong with customers. Has not led a product."),
    ("Irvin Sayers", "Lidia Holloway", 3, 1, True, "Approved", "Could take over the plan tomorrow."),
    (SEAT, "Lidia Holloway", 2, 1, False, "Approved", "Next step is a budget of her own."),
    (SEAT, "Megan Bowen", 1, 2, False, "Pending", "Would need time in Product first."),
    ("Amira Haddad", "Pradeep Gupta", 2, 1, True, "Approved", "Closes the month without help."),
    ("Allan Deyoung", "Samira Nasser", 2, 1, True, "Approved", "Good with people. Security is the gap."),
    ("Nestor Wilke", "Daniel Osei", 3, 1, True, "Approved", "Has covered twice already."),
    ("Daniel Osei", "Hana Suzuki", 1, 1, False, "Approved", "Great with suppliers in Asia."),
    ("Megan Bowen", "Nina Okafor", 2, 1, False, "Approved", "Should run one campaign from start to end."),
    ("Priya Raman", "Isaiah Langer", 2, 1, True, "Pending", "Wants to lead. Coaching has started."),
)


def _easter(year: int) -> date:
    moon = (19 * (year % 19) + 24) % 30
    return date(year, 3, 22) + timedelta(days=moon + (2 * (year % 4) + 4 * (year % 7) + 6 * moon + 5) % 7)


def _workdays(day: date, country: str) -> Iterator[date]:
    """Working days from this one on, without weekends and public holidays."""
    while True:
        later = day + timedelta(days=7)
        which = [f"{(day.day + 6) // 7}", *("L" if later.month != day.month else "")]
        names = {f"{day:%m-%d}", f"E{(day - _easter(day.year)).days:+}", *(f"{day:%m}-{n}{day:%a}" for n in which)}
        if day.weekday() < 5 and names.isdisjoint(HOLIDAYS[country].split()):
            yield day
        day += timedelta(days=1)


def _job_info(db: Db, n: int, p: world.Colleague) -> Record:
    country = p.site.code
    company, hours, vacation = COUNTRIES[country]
    unit, division, number = ORGS[p.department]
    # Days earned, and days taken before the absences that are listed above
    accounts = {"Vacation": (vacation + n % 4 * 1.5, 2 + n * 3 % 8), "Volunteer Day": (2, n * 5 % 3)}
    if country == "US":
        accounts["Floating Holiday"] = (2, n % 2)
    return {
        "userId": str(p.number),
        "defaultFullName": p.name,
        "email": p.email,
        "jobTitle": p.job,
        "jobCode": f"JC{number // 100}{p.level}0",
        "position": str(1000100 + n),
        "manager": p.manager,
        "managerId": str(world.colleague(p.manager).number) if p.manager else "",
        "company": company,
        "businessUnit": unit,
        "division": division,
        "department": p.department,
        "costCenter": f"{company[-5:-1]}-{number}",
        "location": p.city,
        "payGrade": f"GR-{p.level * 2 + 1:02}",
        "emplStatus": "Active" if p.joined > 0 else "Onboardee",
        "hireDate": db.workday(-p.joined),
        "standardHours": hours,
        "holidayCalendarCode": CALENDARS.get(p.city, "SG"),
        "timeTypeProfileCode": f"{country}_SALARIED",
        "timeAccounts": accounts if p.joined > 0 else {},
    }


def _absence(
    number: int, employee: Record, kind: str, first: date, last: date, days: float, status: str, **more
) -> Record:
    return {
        "externalCode": str(number),
        "employee": employee["defaultFullName"],
        "timeType": kind,
        "startDate": first.isoformat(),
        "endDate": last.isoformat(),
        "quantityInDays": days,
        "approvalStatus": status,
        "approver": "" if kind == SICK else employee["manager"],
        "approverComment": "",
        **more,
    }


def _todo(number: int, name: str, about: str, category: int, user: str, due: str, note: str, **more) -> Record:
    task, area = CATEGORIES[category]
    return {
        "todoEntryId": str(number),
        "todoEntryName": f"{name}: {about}",
        "subject": about,
        "categoryId": category,
        "categoryLabel": task,
        "productArea": area,
        "user": user,
        "dueDate": due,
        "status": "Open",
        "completedDate": None,
        "note": note,
        "employeeTime": "",
        **more,
    }


@system.seed
def seed(db: Db) -> None:
    def fill(table: str, fields: str, rows: Iterable[tuple], first: int = 0) -> list[Record]:
        """Adds records from tuples. Numbers them if they have no ID yet, and turns days from today into dates."""

        def dated(name: str, value: object) -> object:
            is_date = isinstance(value, int) and (name == "due" or "date" in name.lower())
            return (db.workday if value > 0 else db.day)(value) if is_date else value

        names = fields.split()
        rows = [(str(first + n), *row) for n, row in enumerate(rows)] if first else rows
        records = [{k: dated(k, v) for k, v in zip(names, row, strict=True)} for row in rows]
        db.fill(table, records, key=names[0])
        return records

    job, city = world.NEW_HIRE_JOB, world.NEW_HIRE_CITY
    email = f"{NEW_HIRE.lower().replace(' ', '.')}@{world.DOMAIN}"
    hire = world.Colleague(PEOPLE[-1].number + 1, NEW_HIRE, job, "Product", city, SEAT, -NEW_HIRE_START, 3, email)
    everyone = [_job_info(db, n, p) for n, p in enumerate((*PEOPLE, hire))]
    db.fill("employees", everyone, key="userId")
    employees = {e["defaultFullName"]: e for e in everyone}

    times, todos = [], []
    for n, (who, kind, first, days, status, asked, comment) in enumerate(ABSENCES):
        employee = employees[who]
        country = employee["holidayCalendarCode"][:2]
        span = list(islice(_workdays(date.fromisoformat(db.day(first)), country), days))
        more = {"comment": comment, "createdDate": db.day(asked)}
        times.append(_absence(204101 + n, employee, kind, span[0], span[-1], days, status, **more))
        if status == "REJECTED":
            times[-1]["approverComment"] = f"{CITY_POWER} needs our answer that week. Please take the week after."
        if status == "PENDING":
            for_whom = (who, TIME_OFF, employee["manager"], db.day(asked + 7), comment)
            todos.append(_todo(36601 + len(todos), "Approve Time Off", *for_whom, employeeTime=str(204101 + n)))
    db.fill("employee_time", times, key="externalCode")
    for *task, due, done, note in TODOS:
        more = {} if done is None else {"status": "Completed", "completedDate": db.day(done)}
        todos.append(_todo(36601 + len(todos), *task, db.workday(due) if due > 0 else db.day(due), note, **more))
    db.fill("todos", todos, key="todoEntryId")
    process = (NEW_HIRE, SEAT, employees[NEW_HIRE]["hireDate"], None, "OPEN")
    fill("onboarding", "processId user manager startDate buddy processStatus", [process], 5103)

    fill("goals", "id user category name metric weight done state due", GOALS, 4101)
    fill("activities", "activityRecordId user name statusName goal latestUpdate lastModifiedDate", ACTIVITIES, 7301)
    fill("achievements", "achievementRecordId user name goal achievementDate", ACHIEVEMENTS, 7601)
    fill("feedback", "feedbackId user sender topic feedbackMessage dateReceived visibleToManager", FEEDBACK, 7801)
    fields = "assignmentId user componentID addUserName assignedDate requiredDate assignmentType completionStatus"
    items = fill("learning_items", "componentID componentTypeID title creditHours description", ITEMS)
    for a in fill("learning_assignments", fields, ASSIGNMENTS, 58201):
        a["title"] = next(i["title"] for i in items if i["componentID"] == a["componentID"])
    fields = (
        "jobReqId jobTitle department location hiringManager recruiter internalStatus numberOpenings openingsFilled"
    )
    jobs = fill("requisitions", f"{fields} createdDate", REQUISITIONS)
    fields = (
        "applicationId jobReqId candidate currentTitle status averageRating source applicationDate statusDate comment"
    )
    for a in fill("applications", fields, APPLICATIONS, 88401):
        a["jobTitle"] = next(j["jobTitle"] for j in jobs if j["jobReqId"] == a["jobReqId"])
    fill("nominations", "id incumbent nominee readiness rank emergencyCover status note", NOMINATIONS, 3101)


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _among(db: Db, rows: list[Record], what: str, *fields: str, key: str, noun: str) -> Record:
    """Looks a record up like `db.need`, but only among these."""
    return Db({"rows": {r[key]: r for r in rows}}, db.start, db.today, db.me).need("rows", what, *fields, noun=noun)


def _option(options: Iterable[str], text: str, noun: str) -> str:
    wanted = text.strip().casefold()
    found = [o for o in options if o.casefold() == wanted] or [o for o in options if wanted and wanted in o.casefold()]
    if len(found) != 1:
        raise not_found(f"'{text}' doesn't say which {noun}.", found or options)
    return found[0]


def _date(db: Db, text: str) -> date:
    try:
        return date.fromisoformat(text.strip())
    except ValueError:
        raise refuse(f"'{text}' is not a date. Write it like {db.today.isoformat()}.") from None


def _left(db: Db, day: str) -> Record:
    days = (date.fromisoformat(day) - db.today).days
    return {"daysOverdue": -days} if days < 0 else {"daysRemaining": days}


def _employee(db: Db, who: str) -> Record:
    me = who.strip().casefold() in ("me", "myself")
    return db.need("employees", str(db.me.number) if me else who, "defaultFullName", "email", noun="employee")


def _may_see(db: Db, employee: Record | None) -> bool:
    """People see themselves and everyone below them, HR sees everyone."""
    while employee and employee["userId"] != str(db.me.number):
        employee = db.get("employees", employee["managerId"])
    return employee is not None or db.me.department == "Human Resources"


def _whose(db: Db, who: str, what: str) -> list[Record]:
    """The people that an input means: one person, or everyone who reports to the signed-in person."""
    if who.strip().casefold() in ("my team", "team"):
        team = db.rows("employees", managerId=str(db.me.number))
        if not team:
            raise refuse("Nobody reports to you, so there is no team to show.")
        return team
    employee = _employee(db, who)
    if not _may_see(db, employee):
        raise refuse(
            f"You can see {what} for yourself and the people below you, not for {employee['defaultFullName']}."
        )
    return [employee]


def _away(db: Db, who: str, first: str, last: str) -> list[Record]:
    """Absences of this person that touch these days, approved or requested."""
    times = [t for t in db.rows("employee_time", employee=who) if t["approvalStatus"] in COUNTS]
    return [t for t in times if t["startDate"] <= last and t["endDate"] >= first]


def _span(absence: Record) -> str:
    first, last = absence["startDate"], absence["endDate"]
    return f"on {first}" if first == last else f"from {first} to {last}"


def _clashes(db: Db, employee: Record, first: str, last: str) -> Record:
    """What a manager wants to know before saying yes: who else is away then, and which goals are due."""
    who = employee["defaultFullName"]
    team = [e["defaultFullName"] for e in db.rows("employees", managerId=employee["managerId"])]
    away = [t for name in team if name != who for t in _away(db, name, first, last)]
    goals = [g for g in db.rows("goals", user=who) if g["done"] < 100 and first <= g["due"] <= last]
    return {
        "alsoAwayInTheTeam": [f"{t['employee']} {_span(t)}" for t in away],
        "goalsDueInThoseDays": [f"{g['name']}, {g['due']}, {g['done']} percent complete" for g in goals],
    }


def _balances(db: Db, employee: Record) -> Record:
    """The time accounts with what is left. Planned means approved or requested, and not over yet."""
    today = db.today.isoformat()
    times = [t for t in db.rows("employee_time", employee=employee["defaultFullName"]) if t["approvalStatus"] in COUNTS]
    shown = {}
    for kind, (earned, taken) in employee["timeAccounts"].items():
        planned = sum(t["quantityInDays"] for t in times if t["timeType"] == kind and t["endDate"] >= today)
        taken += sum(t["quantityInDays"] for t in times if t["timeType"] == kind and t["endDate"] < today)
        shown[kind] = {"earned": earned, "taken": taken, "planned": planned, "available": earned - taken - planned}
    return shown


def _learning(db: Db, who: str) -> list[Record]:
    """Assignments of one person, open ones first, with the days that are left."""
    rows = sorted(
        db.rows("learning_assignments", user=who),
        key=lambda a: (a["completionStatus"] == "Completed", a["requiredDate"]),
    )
    return [{**a, **({} if a["completionStatus"] == "Completed" else _left(db, a["requiredDate"]))} for a in rows]


def _first_week(process: Record) -> tuple[str, str]:
    first = date.fromisoformat(process["startDate"])
    return first.isoformat(), (first + timedelta(days=4)).isoformat()


def _buddies(db: Db, process: Record) -> list[Record]:
    """Colleagues in the same office who are there in the first week, the own team first."""
    (hire,) = db.rows("employees", defaultFullName=process["user"])
    office = db.rows("employees", location=hire["location"], emplStatus="Active")
    names = [e for e in office if e["defaultFullName"] != process["manager"]]
    free = [e for e in names if not _away(db, e["defaultFullName"], *_first_week(process))]
    return sorted(free, key=lambda e: e["managerId"] != hire["managerId"])


def _recruiting(db: Db, requisition: Record) -> Record:
    """Lets through whoever hires for this job: the hiring manager, the recruiter and HR."""
    manager, recruiter = requisition["hiringManager"], requisition["recruiter"]
    if db.me.name != recruiter and not _may_see(db, _employee(db, manager)):
        raise refuse(f"Only {manager}, {recruiter} and HR work with the applicants for {requisition['jobTitle']}.")
    return requisition


# ---- Tools -----------------------------------------------------------------------------------------------------------

Whose = Annotated[str, 'A name, "me", or "my team" for everyone who reports to the signed-in person.']


@system.read("Get my To-Dos")
def get_my_todos(db: Db) -> Record:
    """Get everything in SuccessFactors that waits for the signed-in person: requests to approve, onboarding tasks for a
    new hire, interview feedback, and training that is due. A time off request comes with the days that would be left,
    who else in the team is away then, and which goals are due. Use this for "what do I have to do?"."""
    todos = []
    for todo in sorted(db.rows("todos", user=db.me.name, status="Open"), key=lambda t: t["dueDate"]):
        entry = {
            **pick(todo, "todoEntryId", "categoryLabel", "todoEntryName", "note", "dueDate"),
            **_left(db, todo["dueDate"]),
        }
        if request := db.get("employee_time", todo["employeeTime"]):
            employee = _employee(db, request["employee"])
            account = _balances(db, employee).get(request["timeType"], {})
            entry["request"] = {
                **pick(request, "timeType", "startDate", "endDate", "quantityInDays"),
                "availableAfterwards": account.get("available"),
                **_clashes(db, employee, request["startDate"], request["endDate"]),
            }
        todos.append(entry)
    learning = [a for a in _learning(db, db.me.name) if "daysOverdue" in a or a.get("daysRemaining", 99) <= 14]
    return {
        "user": db.me.name,
        "today": db.today.isoformat(),
        "openTodos": len(todos),
        "todos": todos,
        "learningDueInTwoWeeks": [without(a, "assignmentId", "user", "addUserName", "assignedDate") for a in learning],
    }


@system.read("Find employees")
def find_employees(
    db: Db,
    name: Annotated[str, "Name or part of it. Leave empty for any."] = "",
    department: Annotated[str, "Department, division or business unit, for example Sales."] = "",
    location: Annotated[str, "City of the office, for example Munich."] = "",
    manager: Annotated[str, 'Name of the direct manager. "me" lists the own team.'] = "",
    limit: Annotated[int, "How many people to return at most."] = 15,
) -> Record:
    """Search the employee directory by name, department, office or manager. Gives job, department, office, manager and
    email of each person. Use this to find the right colleague or to see who works where."""

    def fits(wanted: str, *texts: str) -> bool:
        return any(wanted.strip().casefold() in t.casefold() for t in texts)

    people = db.rows("employees", **({"managerId": _employee(db, manager)["userId"]} if manager.strip() else {}))
    people = [
        e
        for e in people
        if fits(name, e["defaultFullName"])
        and fits(location, e["location"])
        and fits(department, e["department"], e["division"], e["businessUnit"])
    ]
    fields = ("userId", "defaultFullName", "jobTitle", "department", "location", "manager", "email", "emplStatus")
    return {"total": len(people), "employees": [pick(e, *fields) for e in people[: max(1, limit)]]}


@system.read("Get employee profile")
def get_employee_profile(
    db: Db, employee: Annotated[str, 'Name, email or user ID. "me" means the signed-in person.'] = "me"
) -> Record:
    """Get the Employee Central record of a person: position, job title and code, company, business unit, division,
    department, cost center, pay grade, manager, team, hire date and time type profile. For people outside of the own
    team it only shows what is in the directory."""
    found = _employee(db, employee)
    reports = [
        f"{e['defaultFullName']}, {e['jobTitle']}" + (f", from {e['hireDate']}" if e["emplStatus"] != "Active" else "")
        for e in db.rows("employees", managerId=found["userId"])
    ]
    if not _may_see(db, found):
        public = pick(found, "userId", "defaultFullName", "email", "jobTitle", "department", "location", "manager")
        return {"employee": {**public, "directReports": reports}, "note": "You can only see the directory entry."}
    years = round((db.today - date.fromisoformat(found["hireDate"])).days / 365.25, 1)
    return {"employee": {**without(found, "timeAccounts"), "yearsOfService": max(0, years), "directReports": reports}}


@system.read("Get time account balances")
def get_time_account_balances(db: Db, employee: Whose = "me") -> Record:
    """Get how many days off are left: earned, taken, planned and available on each time account, such as vacation,
    floating holidays and volunteer days, and the absences that are still ahead. Use this before requesting time off."""
    today = db.today.isoformat()
    fields = ("timeType", "startDate", "endDate", "quantityInDays", "approvalStatus")
    balances = [
        {
            "employee": e["defaultFullName"],
            "timeAccounts": _balances(db, e),
            "ahead": [pick(t, *fields) for t in _away(db, e["defaultFullName"], today, "9999")],
        }
        for e in _whose(db, employee, "time accounts")
        if e["timeAccounts"]
    ]
    return {"asOf": today, "unit": "DAYS", "balances": balances}


@system.read("List absences")
def list_employee_times(
    db: Db,
    employee: Whose = "me",
    start_date: Annotated[str, "First day to look at, such as 2027-02-01. Leave empty for today."] = "",
    end_date: Annotated[str, "Last day to look at. Leave empty for 60 days after the first."] = "",
) -> Record:
    """List the absences of a person or a team in a period, with time type, dates, number of days, comments and approval
    status. Use this for the team calendar, for example to see who is away around a deadline."""
    names = [e["defaultFullName"] for e in _whose(db, employee, "absences")]
    first = _date(db, start_date) if start_date.strip() else db.today
    last = _date(db, end_date) if end_date.strip() else first + timedelta(days=60)
    times = [
        without(t, "approver", "createdDate")
        for t in sorted(db.rows("employee_time"), key=lambda t: t["startDate"])
        if t["employee"] in names and t["startDate"] <= last.isoformat() and t["endDate"] >= first.isoformat()
    ]
    return {"from": first.isoformat(), "to": last.isoformat(), "total": len(times), "employeeTimes": times[:40]}


@system.read("List goals")
def list_goals(db: Db, employee: Whose = "me") -> Record:
    """List the performance goals in the goal plan of the year, with category, metric, weight, percent complete, status
    and due date, the progress of each person by weight, and what is behind. Use this for "how is my team doing?"."""
    plans, behind = [], []
    for name in [e["defaultFullName"] for e in _whose(db, employee, "goals")]:
        goals = sorted(db.rows("goals", user=name), key=lambda g: g["due"])
        if goals:
            progress = sum(g["weight"] * g["done"] for g in goals) / sum(g["weight"] for g in goals)
            plans.append(
                {"user": name, "progressByWeight": round(progress), "goals": [without(g, "user") for g in goals]}
            )
        late = [
            g for g in goals if g["state"] == "Behind Schedule" or (g["done"] < 100 and g["due"] < db.today.isoformat())
        ]
        behind += [f"{name}: {g['name']}, {g['done']} percent, due {g['due']}" for g in late]
    year = (db.start + timedelta(days=LAUNCH)).year
    return {"goalPlan": f"{year} Performance Goals", "behind": behind, "plans": plans}


@system.read("Get activities and feedback")
def get_continuous_performance(db: Db, employee: Whose = "me") -> Record:
    """Get what people work on in Continuous Performance Management: activities with the latest update, achievements and
    feedback from others. Use this to prepare a one-on-one meeting or to find out who needs help."""
    shown = []
    for name in [e["defaultFullName"] for e in _whose(db, employee, "activities and feedback")]:
        feedback = db.rows("feedback", user=name)
        if name != db.me.name:
            feedback = [f for f in feedback if f["visibleToManager"] or f["sender"] == db.me.name]
        shown.append(
            {
                "user": name,
                "activities": [without(a, "activityRecordId", "user") for a in db.rows("activities", user=name)],
                "achievements": [without(a, "achievementRecordId", "user") for a in db.rows("achievements", user=name)],
                "feedback": [without(f, "feedbackId", "user", "visibleToManager") for f in feedback],
            }
        )
    return {"people": shown}


@system.read("List learning assignments")
def list_learning_assignments(
    db: Db,
    employee: Whose = "me",
    overdue_only: Annotated[bool, "True for what is past its date and not completed."] = False,
) -> Record:
    """List the training of a person or a team, with item ID, who assigned it, whether it is required, the date it is
    required by and the completion status. Use this to find courses that are overdue."""
    people = _whose(db, employee, "learning assignments")
    found = [without(a, "assignmentId") for e in people for a in _learning(db, e["defaultFullName"])]
    overdue = [a for a in found if "daysOverdue" in a]
    return {"total": len(found), "overdue": len(overdue), "assignments": overdue if overdue_only else found}


@system.read("Search learning catalog")
def search_learning_items(
    db: Db, text: Annotated[str, "Words from the title, the description or the item ID. Leave empty for all."] = ""
) -> Record:
    """Search the learning catalog for online courses, classes and documents. Gives the item ID, type, hours and what it
    is about. Use this before assigning training, so that the item is the right one."""
    words = text.casefold().split()
    items = [i for i in db.rows("learning_items") if all(w in " ".join(map(str, i.values())).casefold() for w in words)]
    return {"total": len(items), "items": items}


@system.read("Get candidate pipeline")
def get_candidate_pipeline(
    db: Db,
    requisition: Annotated[str, "Job title or requisition ID. Leave empty to list the open requisitions."] = "",
) -> Record:
    """Get the applicants of a job requisition with status, rating, source and the latest comment, furthest first.
    Without a requisition it lists the open requisitions with the number of applicants in each status."""

    def shown(r: Record) -> Record:
        statuses = [a["status"] for a in db.rows("applications", jobReqId=r["jobReqId"])]
        counts = {s: statuses.count(s) for s in (*STAGES, *OUT) if s in statuses}
        return {**r, "applicantsByStatus": counts}

    if not requisition.strip():
        return {"openRequisitions": [shown(r) for r in db.rows("requisitions") if r["internalStatus"] != "Closed"]}
    found = _recruiting(db, db.need("requisitions", requisition, "jobTitle", noun="requisition"))
    order = (*STAGES[::-1], *OUT)
    applicants = sorted(
        db.rows("applications", jobReqId=found["jobReqId"]),
        key=lambda a: (order.index(a["status"]), -(a["averageRating"] or 0)),
    )
    return {"requisition": shown(found), "applicants": [without(a, "jobReqId", "jobTitle") for a in applicants]}


@system.read("Get onboarding process")
def get_onboarding_process(
    db: Db, new_hire: Annotated[str, "Name of the new hire. Leave empty for the next one in the own team."] = ""
) -> Record:
    """Get how far the onboarding of a new hire is: start date, buddy, open tasks with who has them, completed tasks and
    training. Without a buddy it suggests colleagues in the same office who are there in the first week."""
    known = [p for p in db.rows("onboarding") if _may_see(db, db.rows("employees", defaultFullName=p["user"])[0])]
    if not known:
        raise not_found("No new hire is on the way to your team.")
    process = _among(db, known, new_hire.strip() or known[0]["user"], "user", key="processId", noun="new hire")
    (hire,) = db.rows("employees", defaultFullName=process["user"])
    tasks = sorted(db.rows("todos", subject=process["user"], productArea="Onboarding"), key=lambda t: t["dueDate"])
    done = [t["todoEntryName"].split(":")[0] for t in tasks if t["status"] == "Completed"]
    start = date.fromisoformat(process["startDate"])
    return {
        **process,
        **pick(hire, "userId", "jobTitle", "location"),
        "daysUntilStart": (start - db.today).days,
        "openTasks": [
            {**pick(t, "todoEntryName", "user", "dueDate", "note"), **_left(db, t["dueDate"])}
            for t in tasks
            if t["status"] == "Open"
        ],
        "completedTasks": done,
        "learning": [pick(a, "title", "requiredDate", "completionStatus") for a in _learning(db, process["user"])],
        "possibleBuddies": []
        if process["buddy"]
        else [f"{e['defaultFullName']}, {e['jobTitle']}, {e['department']}" for e in _buddies(db, process)[:3]],
    }


@system.read("Get succession nominations")
def get_succession_nominations(
    db: Db,
    position: Annotated[str, "Job title, or name of the person who has the job. Leave empty for the whole team."] = "",
) -> Record:
    """Get who could take over a position in the signed-in manager's own team: nominated successors with readiness, rank
    and emergency cover, and the bench strength of each position. Nominations are confidential, so it says nothing about
    other teams or about the person's own position."""
    team = db.rows("employees", managerId=str(db.me.number), emplStatus="Active")
    if not team:
        raise refuse("Only managers see nominations, and only for their own team.")
    if position.strip():
        team = [_among(db, team, position, "jobTitle", "defaultFullName", key="userId", noun="position in your team")]
    positions = []
    for holder in team:
        found = sorted(db.rows("nominations", incumbent=holder["defaultFullName"]), key=lambda n: n["rank"])
        best = max((n["readiness"] for n in found), default=0)
        successors = [{**without(n, "id", "incumbent"), "readiness": READINESS[n["readiness"]]} for n in found]
        shown = {"incumbent": holder["defaultFullName"], **pick(holder, "position", "jobTitle")}
        positions.append({**shown, "benchStrength": READINESS.get(best, "No successor"), "successors": successors})
    return {"manager": db.me.name, "positions": positions}


def _add(db: Db, table: str, key: str, **fields: object) -> Record:
    number = db.next_number(table)
    return db.add(table, number, {key: str(number), **fields})


@system.write("Request time off")
def create_employee_time(
    db: Db,
    time_type: Annotated[
        str, "Vacation, Floating Holiday, Volunteer Day, Parental Leave, Business Trip or Sick Leave."
    ],
    start_date: Annotated[str, "First day, such as 2027-02-15."],
    end_date: Annotated[str, "Last day. Leave empty for a single day."] = "",
    half_day: Annotated[bool, "True for half of a single day."] = False,
    comment: Annotated[str, "A note for the approver."] = "",
) -> Record:
    """Create an absence for the signed-in person. Weekends and public holidays in their country don't count. Vacation
    and other leave goes to the manager for approval, sick leave is only recorded. Says no when too few days are left or
    when there is an absence in that time already."""
    kind = _option(TIME_TYPES, time_type, "time type")
    first = _date(db, start_date)
    last = _date(db, end_date) if end_date.strip() else first
    if not 0 <= (last - first).days <= 365:
        raise refuse("The last day has to be on or after the first day, and at most a year later.")
    if kind != SICK and first < db.today:
        raise refuse(f"{kind} has to be requested before it starts. Only sick leave can be recorded afterwards.")
    if half_day and first != last:
        raise refuse("Half a day only works for a single day. Request the full days separately.")
    me = _employee(db, "me")
    days: float = sum(1 for _ in takewhile(lambda day: day <= last, _workdays(first, me["holidayCalendarCode"][:2])))
    if not days:
        raise refuse("Those are weekend days or public holidays, so there is nothing to request.")
    days = 0.5 if half_day else days
    start, end = first.isoformat(), last.isoformat()
    if other := _away(db, db.me.name, start, end):
        raise refuse(f"There is {other[0]['timeType']} {_span(other[0])} already.")
    account = _balances(db, me).get(kind)
    if kind == "Floating Holiday" and not account:
        raise refuse(f"The time type profile {me['timeTypeProfileCode']} has no floating holidays. Vacation works.")
    if account and days > account["available"]:
        raise refuse(f"That takes {days} days, and {account['available']:g} are left for {kind}.", timeAccount=account)
    number = db.next_number("employee_time")
    note = comment.strip()[:500]
    absence = _absence(number, me, kind, first, last, days, "PENDING", comment=note, createdDate=db.today.isoformat())
    approver = absence["approver"]
    if approver:
        due = min(first, db.today + timedelta(days=7)).isoformat()
        todo = _todo(db.next_number("todos"), "Approve Time Off", db.me.name, TIME_OFF, approver, due, note)
        db.add("todos", todo["todoEntryId"], {**todo, "employeeTime": str(number)})
    else:
        absence["approvalStatus"] = "APPROVED"
    db.add("employee_time", number, absence)
    return {
        "message": f"{kind} {_span(absence)}, {days} {'day' if days == 1 else 'days'}. "
        + (f"{approver} has to approve it." if approver else "It is recorded, nobody has to approve it."),
        "employeeTime": absence,
        "timeAccount": _balances(db, me).get(kind),
        "goalsDueInThoseDays": _clashes(db, me, start, end)["goalsDueInThoseDays"],
    }


@system.write("Approve or decline")
def approve_or_decline_todo(
    db: Db,
    todo: Annotated[str, "Name or ID of the To-Do, such as Approve Time Off: Irvin Sayers."],
    decision: Annotated[str, "approve or decline."],
    comment: Annotated[str, "A note for the employee. Required to decline."] = "",
) -> Record:
    """Approve or decline a time off request that waits for the signed-in person. Declined days go back to the time
    account. Call `get_my_todos` first, and mention clashes with goals or other absences before the person decides."""
    found = db.need("todos", todo, "todoEntryName", noun="To-Do")
    name, reason, said = found["todoEntryName"], comment.strip()[:500], decision.strip().casefold()
    if found["user"] != db.me.name:
        raise refuse(f"'{name}' waits for {found['user']}, so only they can decide.")
    if found["categoryId"] != TIME_OFF:
        raise refuse(f"'{name}' is a task to complete, not a request to approve or decline.")
    if found["status"] != "Open":
        raise refuse(f"'{name}' was decided on {found['completedDate']} already.")
    if said not in ("approve", "approved", "decline", "declined", "reject", "rejected"):
        raise refuse("The decision has to be approve or decline.")
    approved = said.startswith("approve")
    if not approved and not reason:
        raise refuse("Declining needs a comment, so that the employee knows why and can plan again.")
    status = "APPROVED" if approved else "REJECTED"
    absence = db.change("employee_time", found["employeeTime"], approvalStatus=status, approverComment=reason)
    db.change("todos", found["todoEntryId"], status="Completed", completedDate=db.today.isoformat())
    return {
        "message": f"{'Approved' if approved else 'Declined'} {absence['timeType']} for {absence['employee']}.",
        "employeeTime": absence,
        "timeAccount": _balances(db, _employee(db, absence["employee"])).get(absence["timeType"]),
        "openTodosLeft": len(db.rows("todos", user=db.me.name, status="Open")),
    }


@system.write("Update goal progress", idempotent=True)
def update_goal(
    db: Db,
    goal: Annotated[str, "Name or ID of the goal."],
    percent_complete: Annotated[float | None, "New progress from 0 to 100. Leave empty to keep it."] = None,
    status: Annotated[str, f"{', '.join(GOAL_STATES)}. Leave empty to keep it."] = "",
    achievement: Annotated[
        str, "Something finished that moves this goal, in one sentence. Added to achievements."
    ] = "",
) -> Record:
    """Update the progress or status of a goal of the signed-in person or somebody in their team. Can also add an
    achievement that is linked to the goal. A goal at 100 percent becomes Completed."""
    known = [g for g in db.rows("goals") if _may_see(db, _employee(db, g["user"]))]
    own = [g for g in known if g["user"] == db.me.name and goal.strip().casefold() in g["name"].casefold()]
    found = _among(db, own or known, goal, "name", key="id", noun="goal that you can change")
    state = _option(GOAL_STATES, status, "goal status") if status.strip() else ""
    done = found["done"] if percent_complete is None else round(percent_complete)
    if not 0 <= done <= 100:
        raise refuse("Progress has to be between 0 and 100 percent.")
    if state == "Completed" and percent_complete is None:
        done = 100
    if state and (state == "Completed") != (done == 100):
        raise refuse(f"'{state}' doesn't fit {done} percent. A goal is Completed at 100 percent, and only then.")
    if not state:
        state = "Completed" if done == 100 else found["state"]
        if done < 100 and state == "Completed" or done and state == "Not Started":
            state = "On Track"
    if (done, state) == (found["done"], found["state"]) and not achievement.strip():
        raise refuse("That changes nothing. Say the new percentage, the new status, or an achievement to add.")
    result = {"message": f"Updated '{found['name']}'.", "before": pick(found, "done", "state")}
    result["goal"] = db.change("goals", found["id"], done=done, state=state)
    if achievement.strip():
        fields = {"user": found["user"], "name": achievement.strip()[:500], "goal": found["name"]}
        today = db.today.isoformat()
        result["achievement"] = _add(db, "achievements", "achievementRecordId", **fields, achievementDate=today)
    return result


@system.write("Assign learning")
def assign_learning_item(
    db: Db,
    item: Annotated[str, "Title or item ID from the learning catalog, such as SEC-101."],
    employee: Annotated[str, 'Who has to take it: a name, or "me".'],
    required_date: Annotated[str, "Date it is required by. Leave empty for 30 days from now."] = "",
    required: Annotated[bool, "True if it is mandatory, false if it is only recommended."] = True,
) -> Record:
    """Assign an item from the learning catalog to the signed-in person or to somebody in their team, also to a new hire
    who hasn't started yet. The learner sees it in their assignments."""
    found = db.need("learning_items", item, "title", noun="learning item")
    learner = _whose(db, _employee(db, employee)["userId"], "learning assignments")[0]["defaultFullName"]
    due = _date(db, required_date) if required_date.strip() else db.today + timedelta(days=30)
    if due < db.today:
        raise refuse("The required date is in the past. Choose today or later.")
    for a in db.rows("learning_assignments", user=learner, componentID=found["componentID"]):
        if a["completionStatus"] != "Completed":
            raise refuse(f"{learner} already has '{a['title']}', required by {a['requiredDate']}.")
    assignment = _add(
        db,
        "learning_assignments",
        "assignmentId",
        user=learner,
        **pick(found, "componentID", "title"),
        addUserName=db.me.name,
        assignedDate=db.today.isoformat(),
        requiredDate=due.isoformat(),
        assignmentType="Required" if required else "Optional",
        completionStatus="Not Started",
    )
    return {"message": f"Assigned '{found['title']}' to {learner}, required by {due}.", "assignment": assignment}


@system.write("Give feedback")
def give_feedback(
    db: Db,
    employee: Annotated[str, "Who the feedback is about."],
    message: Annotated[str, "The feedback in the words of the signed-in person."],
    topic: Annotated[str, "What it is about, in a few words."] = "",
    visible_to_manager: Annotated[bool, "Whether the manager of that person can read it too."] = True,
) -> Record:
    """Send feedback to a colleague in Continuous Performance Management, in the name of the signed-in person. Show them
    the exact text first, because the colleague sees it at once."""
    found = _employee(db, employee)
    if found["defaultFullName"] == db.me.name:
        raise refuse("Feedback goes to somebody else. Add an achievement to a goal for your own work.")
    if found["emplStatus"] != "Active":
        raise refuse(f"{found['defaultFullName']} starts on {found['hireDate']} and can't get feedback before that.")
    if len(message.split()) < 3:
        raise refuse("That is too short to help anybody. Write at least one full sentence.")
    feedback = _add(
        db,
        "feedback",
        "feedbackId",
        user=found["defaultFullName"],
        sender=db.me.name,
        topic=topic.strip()[:100] or "General",
        feedbackMessage=message.strip()[:2000],
        dateReceived=db.today.isoformat(),
        visibleToManager=visible_to_manager,
    )
    return {"message": f"Sent to {found['defaultFullName']}.", "feedback": feedback}


@system.write("Move applicant")
def move_applicant(
    db: Db,
    candidate: Annotated[str, "Name of the applicant, or the application ID."],
    status: Annotated[str, f"{', '.join((*STAGES, *OUT[:2]))}. Leave empty for the next step."] = "",
    comment: Annotated[str, "Note for the hiring team. Required to turn somebody down or to skip a step."] = "",
) -> Record:
    """Move an applicant to the next status of the job requisition, or to another one. Only the hiring manager, the
    recruiter and HR can do this. Nobody gets an offer without an interview, and there is one offer for each opening."""
    found = db.need("applications", candidate, "candidate", noun="applicant")
    job = _recruiting(db, db.get("requisitions", found["jobReqId"]))
    name, now, note, today = found["candidate"], found["status"], comment.strip()[:500], db.today.isoformat()
    if now not in STAGES[:-1]:
        raise refuse(f"{name} is '{now}' for {job['jobTitle']}, so there is no next step.")
    step = STAGES.index(now)
    to = _option((*STAGES, *OUT[:2]), status, "status for applicants") if status.strip() else STAGES[step + 1]
    if to == now:
        raise refuse(f"{name} is in '{to}' already.")
    if to == "Not Selected" and not note:
        raise refuse("Turning somebody down needs a comment with the reason.")
    if to in ("Offer", "Hired") and STAGES.index(to) > step + 1:
        raise refuse(f"{name} can't go from '{now}' to '{to}'. The next step is '{STAGES[step + 1]}'.")
    if to == "Interview" and now == NEW and not note:
        raise refuse("That skips the phone screen. Add a comment that says why.")
    applicants = db.rows("applications", jobReqId=job["jobReqId"])
    offers = [a["candidate"] for a in applicants if a["status"] == "Offer"]
    if to == "Offer" and len(offers) >= job["numberOpenings"] - job["openingsFilled"]:
        raise refuse(f"The offer for the last opening is out to {', '.join(offers)}.")
    moved = db.change(
        "applications", found["applicationId"], status=to, statusDate=today, comment=note or found["comment"]
    )
    if to == "Hired":
        filled = job["openingsFilled"] + 1
        closed = filled == job["numberOpenings"]
        state = "Closed" if closed else job["internalStatus"]
        job = db.change("requisitions", job["jobReqId"], openingsFilled=filled, internalStatus=state)
        for a in applicants if closed else []:
            if a["status"] in STAGES[:-1] and a["applicationId"] != found["applicationId"]:
                db.change("applications", a["applicationId"], status="Requisition Closed", statusDate=today)
    openings = pick(job, "jobReqId", "jobTitle", "internalStatus", "numberOpenings", "openingsFilled")
    return {"message": f"Moved {name} from '{now}' to '{to}'.", "application": moved, "requisition": openings}


@system.write("Assign a buddy", idempotent=True)
def assign_buddy(
    db: Db,
    new_hire: Annotated[str, "Name of the new hire."],
    buddy: Annotated[str, "Name of the colleague who helps in the first weeks."],
) -> Record:
    """Give a new hire a buddy and complete that onboarding task. Works for the hiring manager and for HR. The buddy has
    to be there in the first week and can't be the manager. `get_onboarding_process` suggests good candidates."""
    process = db.need("onboarding", new_hire, "user", noun="new hire")
    name = _employee(db, buddy)["defaultFullName"]
    if not _may_see(db, _employee(db, process["user"])):
        raise refuse(f"Only {process['manager']} and HR can change the onboarding of {process['user']}.")
    if name in (process["manager"], process["user"]):
        raise refuse("A buddy is a colleague, not the manager or the new hire.")
    if away := _away(db, name, *_first_week(process)):
        free = [e["defaultFullName"] for e in _buddies(db, process)[:3]]
        gone = f"{name} is away {_span(away[0])}"
        raise refuse(f"{gone}, and {process['user']} starts on {process['startDate']}.", possibleBuddies=free)
    (task,) = db.rows("todos", todoEntryName=f"Assign a Buddy: {process['user']}")
    done = {"status": "Completed", "completedDate": task["completedDate"] or db.today.isoformat()}
    db.change("todos", task["todoEntryId"], **done, note=f"Buddy: {name}")
    changed = db.change("onboarding", process["processId"], buddy=name)
    still = db.rows("todos", subject=process["user"], productArea="Onboarding", status="Open")
    return {
        "message": f"{name} is now the buddy of {process['user']}.",
        "onboarding": changed,
        "stillOpen": [f"{t['todoEntryName'].split(':')[0]}: {t['user']}, due {t['dueDate']}" for t in still],
    }
