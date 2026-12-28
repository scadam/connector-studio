"""Workday, as a demo: workers, absence, My Tasks and business processes, goals, feedback, hiring and pay."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Annotated, Any

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import NEW_HIRE, PEOPLE, SEAT, colleague

TEAM = "Workplace Products"
ABSENCE = "Time Off Request"
ONBOARDING = "Onboarding"
DONE = "Successfully Completed"
PHASES = ("Before the first day", "First day", "First week")

system = System(
    id="workday",
    product="Workday",
    vendor="Workday, Inc.",
    area="People and HR",
    segment="enterprise",
    about="Look after a team: time off, approvals, goals, check-ins, feedback, hiring, onboarding and your own pay.",
    terms=(
        "A worker belongs to a supervisory organization, which carries its manager's name. A request is a business "
        "process event that goes from person to person until it is successfully completed. What waits for someone is "
        "in their My Tasks. A job requisition has a JR number, and its candidates move from stage to stage."
    ),
    screens=(
        Screen(
            "My Tasks",
            "events",
            (
                Column("Task", "task", under="summary"),
                Column("From", "initiator", "person"),
                Column("Assigned", "assigned", "date"),
                Column("Due", "due", "date"),
                Column("Overall status", "status", "status"),
            ),
            group="folder",
            order=("All Items", "Archive"),
            sort="due",
            only={"myTasks": True},
        ),
        Screen(
            "Team Absence",
            "events",
            (
                Column("Worker", "worker", "person"),
                Column("Type", "timeOffType", under="comment"),
                Column("First day", "startDate", "date"),
                Column("Last day", "endDate", "date"),
                Column("Days", "quantity", "number"),
                Column("Status", "timeOffStatus", "status"),
            ),
            sort="-startDate",
            only={"businessProcess": ABSENCE, "team": TEAM},
        ),
        Screen(
            "My Team",
            "workers",
            (
                Column("Worker", "name", under="businessTitle"),
                Column("Location", "location"),
                Column("Hire date", "hireDate", "date"),
                Column("Vacation left", "vacation", "number"),
                Column("Sick left", "sick", "number"),
                Column("Floating holidays left", "floatingHoliday", "number"),
                Column("Status", "status", "status"),
            ),
            only={"team": TEAM},
        ),
        Screen(
            "Goals",
            "goals",
            (
                Column("Goal", "name", under="comment"),
                Column("Category", "category"),
                Column("Status", "status", "status"),
                Column("Complete", "percentComplete", "percent"),
                Column("Due", "dueDate", "date"),
            ),
            group="worker",
            only={"team": TEAM},
        ),
        Screen(
            "Onboarding",
            "events",
            (
                Column("To do", "toDo"),
                Column("For", "worker"),
                Column("Assigned to", "assignedTo"),
                Column("Due", "due", "date"),
                Column("Status", "status", "status"),
            ),
            group="phase",
            order=PHASES,
            only={"businessProcess": ONBOARDING},
        ),
    ),
    asks=(
        Ask("What's waiting for me in Workday, and what should I look at first?", "find_business_process_tasks"),
        Ask(
            "Henrietta asked for a week off. Does anything speak against it?",
            "find_business_process_event",
            {"event": f"{ABSENCE}: Henrietta Mueller"},
        ),
        Ask(
            "Send it back and ask her to start a week later, so she's there on Maya's first day.",
            "send_back_business_process_step",
            {
                "task": f"{ABSENCE}: Henrietta Mueller",
                "reason": "Maya starts that week and you would be the best person to show her around. "
                "Could you take the week after?",
            },
        ),
        Ask("Approve Lidia's time off.", "approve_business_process_step", {"task": f"{ABSENCE}: Lidia Holloway"}),
        Ask("Is everything ready for Maya's first day?", "list_onboarding_tasks", {"worker": NEW_HIRE}),
        Ask("How many vacation days do I have left?", "find_absence_balances"),
        Ask(
            "Book me off on Thursday and Friday next week.", "create_worker_time_off_request", lambda db: _late_week(db)
        ),
        Ask("Help me prepare for my next check-in with Irvin.", "list_worker_check_ins", {"worker": "Irvin Sayers"}),
        Ask("How is hiring for the UX Researcher going?", "find_job_requisitions", {"search": "UX Researcher"}),
        Ask("What was different on my last pay slip?", "find_worker_payslips", {"count": 2}),
    ),
    skill=Skill(
        name="people-manager-tasks",
        description=(
            "Use when the user asks about Workday: what waits for their approval, time off and balances, who is out, "
            "people and reporting lines, goals, check-ins, feedback, job requisitions and candidates, onboarding of a "
            "new hire, or their own pay slip, and when they want to request, cancel, approve or send back something."
        ),
        body="""Help the person with Workday, as an employee and as a manager.

## Find out

- "What do I have to do?": call `find_business_process_tasks`. Start with what is late or has a clash, and say why.
- Before the person decides on a request, call `find_business_process_event`. It shows who else is out, who starts in
  that time, and what the balance would be.
- For a check-in, call `list_worker_check_ins`, then `list_worker_goals` and `find_worker_feedback_received`.
- For a new hire, call `list_onboarding_tasks`. Name what is still open and who has it.
- Pay slips are private. `find_worker_payslips` only knows the person's own. Never guess what somebody else earns.

## Change something

1. Read the balance or the task first, so that the dates, the person and the days are right.
2. Say exactly what you are about to do, and wait until the person agrees.
3. Then call the tool. `create_worker_time_off_request` starts a request, and `cancel_business_process_event` ends one.
   `approve_business_process_step` and `send_back_business_process_step` decide on a task. Sending back
   needs a reason. Offer a friendly one that says what would work.
4. A to-do, such as naming a buddy, can't be approved. Use `submit_business_process_todo`.
5. Read feedback out before you call `create_anytime_feedback_events`. It can't be taken back.
6. Say what happens next, for example who has to approve now.

## How to answer

- Lead with the answer. Give days, not hours, and dates such as "Monday, January 11".
- Weekends and public holidays don't count as time off. Say so when it explains a number.
- If Workday says no, give the reason and the closest thing that would work.""",
    ),
    tones={
        "In Progress": "warn",
        "Successfully Completed": "ok",
        "Sent Back": "stop",
        "Canceled": "calm",
        "Not Started": "calm",
        "Submitted": "warn",
        "Approved": "ok",
        "Active": "ok",
        "Pre-Hire": "info",
        "At Risk": "stop",
        "Completed": "ok",
    },
)

# Who leads a supervisory organization, and what it is called.
ORGANIZATIONS = {
    "Patti Fernandez": "Executive Office", SEAT: TEAM, "Miriam Graham": "Marketing and Sales",
    "Megan Bowen": "Marketing", "Priya Raman": "Sales", "Adele Vance": "Retail", "Nestor Wilke": "Operations",
    "Daniel Osei": "Procurement", "Lee Gu": "Manufacturing", "Diego Siciliani": "Human Resources",
    "Amira Haddad": "Finance", "Allan Deyoung": "IT and Security",
}  # fmt: skip
RANKS = {
    "President": "2 Chief Executive Officer", "Chief": "3 Executive Vice President", "Vice": "4 Vice President",
    "Director": "5 Director", "Head": "5 Director",
}  # fmt: skip
GOAL_STATUS = ("Not Started", "In Progress", "At Risk", "Completed")
BADGES = ("Thank You", "Team Player", "Customer Focus", "Innovator", "Above and Beyond")
STAGES = (
    "Ready for Hire", "Background Check", "Offer", "Reference Check", "Interview", "Assessment", "Screen", "Review",
    "Rejected",
)  # fmt: skip

# Name, month, day, weekday. With a weekday (0 is Monday), it is the first such day from that date on. Without a month,
# the day counts from Easter Sunday.
HOLIDAYS = {
    "United States": (
        ("New Year's Day", 1, 1, None), ("Martin Luther King Jr. Day", 1, 15, 0), ("Memorial Day", 5, 25, 0),
        ("Juneteenth", 6, 19, None), ("Independence Day", 7, 4, None), ("Labor Day", 9, 1, 0),
        ("Thanksgiving Day", 11, 22, 3), ("Day after Thanksgiving", 11, 23, 4), ("Christmas Day", 12, 25, None),
    ),
    "United Kingdom": (
        ("New Year's Day", 1, 1, None), ("Good Friday", 0, -2, None), ("Easter Monday", 0, 1, None),
        ("Early May bank holiday", 5, 1, 0), ("Spring bank holiday", 5, 25, 0), ("Summer bank holiday", 8, 25, 0),
        ("Christmas Day", 12, 25, None), ("Boxing Day", 12, 26, None),
    ),
    "Germany": (
        ("New Year's Day", 1, 1, None), ("Epiphany", 1, 6, None), ("Good Friday", 0, -2, None),
        ("Easter Monday", 0, 1, None), ("Labor Day", 5, 1, None), ("Ascension Day", 0, 39, None),
        ("Whit Monday", 0, 50, None), ("Corpus Christi", 0, 60, None), ("Assumption Day", 8, 15, None),
        ("German Unity Day", 10, 3, None), ("All Saints' Day", 11, 1, None), ("Christmas Day", 12, 25, None),
        ("Second Day of Christmas", 12, 26, None),
    ),
    "Singapore": (
        ("New Year's Day", 1, 1, None), ("Good Friday", 0, -2, None), ("Labour Day", 5, 1, None),
        ("National Day", 8, 9, None), ("Christmas Day", 12, 25, None),
    ),
}  # fmt: skip
EARNED = {"United States": 1.5, "United Kingdom": 2.25, "Germany": 2.5, "Singapore": 1.75}
"""Vacation days that people earn in a month."""

SALARY = {1: 52_000, 2: 66_000, 3: 97_000, 4: 127_000, 5: 149_000, 6: 191_000, 7: 340_000}
# What a US salary comes to in a country, and the shares that a pay slip takes off before tax and as tax.
PAY = {
    "United States": (1.0, {"401(k)": 0.06, "Medical": 0.013},
                      {"Federal Withholding": 0.172, "Social Security": 0.0612, "Medicare": 0.0143}),
    "United Kingdom": (0.62, {"Pension": 0.05}, {"PAYE Income Tax": 0.224, "National Insurance": 0.055}),
    "Germany": (0.74, {}, {"Wage Tax": 0.214, "Pension Insurance": 0.093, "Health and Care Insurance": 0.098}),
    "Singapore": (1.12, {"CPF Employee Contribution": 0.2}, {}),
}  # fmt: skip

# In all lists below, dates are days from today.

# Worker, type, first day, working days, state, comment
TIME_OFF = (
    (SEAT, "Vacation", -97, 5, "Approved", "A week at the lake."),
    (SEAT, "Sick", -45, 1, "Approved", ""),
    (SEAT, "Vacation", world.LAUNCH - 1, 3, "Canceled", "A long weekend away."),
    (SEAT, "Floating Holiday", 29, 1, "Approved", "Moving day."),
    (SEAT, "Vacation", world.LAUNCH + 10, 5, "Submitted", "A week off once Room Bar 2 is out."),
    ("Lidia Holloway", "Vacation", -68, 8, "Approved", "Road trip."),
    ("Lidia Holloway", "Vacation", 22, 3, "Submitted", "A few days with friends. The price list is done by then."),
    ("Irvin Sayers", "Vacation", -54, 4, "Approved", "Painting the house."),
    ("Irvin Sayers", "Sick", -9, 1, "Approved", ""),
    ("Irvin Sayers", "Vacation", 37, 2, "Approved", "Concert, and a day to recover."),
    ("Grady Archie", "Vacation", 0, 2, "Approved", "Helping my parents move."),
    ("Grady Archie", "Floating Holiday", 44, 1, "Approved", ""),
    ("Henrietta Mueller", "Vacation", -82, 10, "Approved", "Hiking, mostly without a signal."),
    ("Henrietta Mueller", "Vacation", world.NEW_HIRE_START, 5, "Submitted",
     "Family visit. I planned it before I knew when Maya starts, so tell me if I should move it."),
    ("Patti Fernandez", "Vacation", 8, 3, "Approved", ""),
    ("Debra Berger", "Vacation", 8, 4, "Approved", "Same days as Patti. The front desk takes my calls."),
    ("Miriam Graham", "Vacation", 16, 3, "Approved", ""),
    ("Megan Bowen", "Vacation", 26, 4, "Submitted", "My sister's wedding."),
    ("Alex Wilber", "Vacation", 5, 2, "Submitted", "Seeing a band in Portland. The email campaign is on hold anyway."),
    ("Nina Okafor", "Vacation", world.LONDON_MOVE + 4, 5, "Approved", "Right after the office move."),
    ("Sofia Keller", "Vacation", 31, 10, "Approved", "Marcus has my customers while I'm away."),
    ("Adele Vance", "Vacation", 36, 5, "Approved", ""),
    ("Christie Cline", "Vacation", 9, 5, "Submitted", "Visiting family. Lynne covers the open orders."),
    ("Nestor Wilke", "Vacation", 3, 2, "Approved", ""),
    ("Daniel Osei", "Vacation", world.DOCK_DELIVERY + 7, 5, "Approved", "A week after the dock delivery."),
    ("Oliver Brandt", "Vacation", 10, 3, "Submitted", "My new kitchen arrives."),
    ("Carla Mendes", "Vacation", world.LONDON_MOVE + 9, 5, "Approved", "Once everybody has a desk again."),
    ("Lee Gu", "Vacation", 44, 5, "Approved", ""),
    ("Walt Perkins", "Vacation", 15, 5, "Submitted", "Fishing with my brother."),
    ("Diego Siciliani", "Vacation", 20, 5, "Approved", ""),
    ("Emma Clarke", "Vacation", 11, 2, "Submitted", "Moving my son into his first apartment."),
    ("Samira Nasser", "Vacation", 7, 4, "Submitted", "Short trip with the kids. The team knows what is open."),
    ("Kenji Mori", "Vacation", world.LONDON_MOVE + 6, 5, "Approved", "After the network in London runs."),
)  # fmt: skip

# Process, title, worker, started by, days ago, due, steps with who and how many days ago, summary, comment, more
PROCESSES = (
    ("Spend Authorization", "SA-0004127 Irvin Sayers", "Irvin Sayers", "Irvin Sayers", 0, 1,
     (("Approval by Cost Center Manager", SEAT, None),), "180.00 USD for a courier to Trey Research",
     "Two more units from the pilot run. The second parcel never arrived, and certification can't start without them.",
     {"costCenter": "4100 Workplace Products", "spendCategory": "Freight and Courier"}),
    ("Create Job Requisition", "JR-10518 Project Coordinator", "Irvin Sayers", "Irvin Sayers", 2, 3,
     (("Approval by Manager", SEAT, None), ("Approval by Finance Partner", "Amira Haddad", None)),
     "One full-time opening in Seattle, new position",
     "I chase 40 open items for the launch and two other projects. A coordinator would give me half of my week back.",
     {"jobRequisition": "JR-10518"}),
    ("Request Compensation Change", "Grady Archie", "Grady Archie", "Emma Clarke", 3, 4,
     (("Approval by Manager", SEAT, None), ("Approval by Head of People", "Diego Siciliani", None)),
     "Base pay up 4.5 percent, market adjustment",
     "Pay for designers in San Diego went up, and Grady's last change was 14 months ago.",
     {"amounts": "Only shown in Workday itself."}),
    ("Hire", NEW_HIRE, NEW_HIRE, "Yusuf Demir", 20, -15,
     (("Approval by Manager", SEAT, 19), ("Approval by Head of People", "Diego Siciliani", 18)),
     f"{world.NEW_HIRE_JOB} in {world.NEW_HIRE_CITY}, from JR-10442", "The signed offer is attached.", {}),
    ("Expense Report", "EXP-0051833 Lidia Holloway", "Lidia Holloway", "Lidia Holloway", 7, -3,
     (("Approval by Manager", SEAT, 6), ("Approval by Expense Partner", "Lena Hoffmann", 4)),
     "1,148.20 USD, visit to Woodgrove Bank", "Flight and two nights, for the end of the beta test.", {}),
)  # fmt: skip

# Phase, to-do, who, due, how many days ago it was done. None while it waits for them, and LATER when it isn't time yet.
LATER = "later"
TO_DOS = (
    (PHASES[0], "Sign the employment contract", NEW_HIRE, -12, 15),
    (PHASES[0], "Check the right to work", "Yusuf Demir", -5, 9),
    (PHASES[0], "Enter personal and bank details", NEW_HIRE, -3, 4),
    (PHASES[0], "Prepare desk and badge in Munich", "Oliver Brandt", 5, 3),
    (PHASES[0], "Assign a buddy", SEAT, 4, None),
    (PHASES[0], "Order the laptop", "Samira Nasser", 6, None),
    (PHASES[0], "Create accounts and mailbox", "Samira Nasser", 10, None),
    (PHASES[1], "Welcome and office tour", "Sofia Keller", 14, LATER),
    (PHASES[1], "Security and data protection training", NEW_HIRE, 14, LATER),
    (PHASES[2], "First check-in", SEAT, 16, LATER),
    (PHASES[2], "Meet the product team", "Lidia Holloway", 17, LATER),
    (PHASES[2], "Agree on goals for the first 90 days", SEAT, 18, LATER),
    (PHASES[2], "Join the company pension", NEW_HIRE, 18, LATER),
)

# Worker, goal, category, status, percent, due, last comment
GOALS = (
    (SEAT, "Launch Room Bar 2 on time and on budget", "Business", "At Risk", 55, world.LAUNCH,
     "The certification samples are late, and everything after them waits."),
    (SEAT, "Fill the second developer role in Munich", "People", "In Progress", 85, 30,
     "Offer signed. Laptop, accounts and a buddy are still open."),
    (SEAT, "Halve the customer bugs that are open for over 30 days", "Business", "In Progress", 35, 66,
     "Down from 48 to 39."),
    (SEAT, "Hold a check-in with everyone twice a month", "People", "In Progress", 70, 88,
     "Grady is behind, because of the Munich trip."),
    (SEAT, "Finish the finance course for leaders", "Development", "Completed", 100, -18, "Passed."),
    ("Lidia Holloway", "Win ten orders for Room Bar 2 before the launch", "Business", "In Progress", 40, world.LAUNCH,
     "Four signed. Two more are waiting for the final price."),
    ("Lidia Holloway", "Bring Woodgrove Bank live on five floors", "Business", "In Progress", 40, 12,
     "Two floors are done, three to go."),
    ("Irvin Sayers", "Keep the launch plan within two days of its dates", "Business", "At Risk", 50, world.LAUNCH,
     "Two days behind because of the samples."),
    ("Irvin Sayers", "Pass the project management exam", "Development", "In Progress", 45, 96, "The date is booked."),
    ("Grady Archie", "Get the final design of Room Bar 2 signed off", "Business", "In Progress", 90, 3,
     "Only the two colors are left to decide."),
    ("Grady Archie", "Review designs with three customers", "Business", "In Progress", 66, 40, "One more to go."),
    ("Grady Archie", "Learn motion design", "Development", "Not Started", 0, 120, ""),
    ("Henrietta Mueller", "Ship firmware 2.1 without the echo", "Business", "In Progress", 80, 6,
     "The echo is gone. Two standby bugs are left."),
    ("Henrietta Mueller", "Wake up from standby in two seconds", "Business", "In Progress", 30, 45,
     "Down from 6.1 to 4.8 seconds."),
    ("Henrietta Mueller", "Help the new developer through the first 90 days", "People", "Not Started", 0, 104, ""),
    ("Megan Bowen", "Fill the launch event in Seattle with 180 guests", "Business", "In Progress", 25, world.LAUNCH,
     "Venue held. Invitations go out next."),
    ("Alex Wilber", "Bring 500 leads from Quiet offices", "Business", "In Progress", 82, 20, "412 so far."),
    ("Priya Raman", f"Win the 28 rooms at {world.CITY_POWER}", "Business", "At Risk", 50, 28,
     "Their security team wants to see the penetration test first."),
    ("Adele Vance", "Open two store corners for meeting rooms", "Business", "In Progress", 50, 70, "One is open."),
    ("Daniel Osei", "Never fall below 100 Desk Docks in stock", "Business", "At Risk", 20, 90,
     "38 left. 600 more are on their way from Litware, a week late."),
    ("Carla Mendes", "Move the London office in one weekend", "Business", "In Progress", 60, world.LONDON_MOVE,
     "Movers booked, badge readers still open."),
    ("Diego Siciliani", "Fill open roles within 60 days", "People", "In Progress", 58, 75, "54 days on average."),
)  # fmt: skip

# To, from, day, badge, comment, who can read it
BOTH, MANAGER = "Worker and manager", "Manager only"
FEEDBACK = (
    (SEAT, "Priya Raman", -5, "Customer Focus", f"Thank you for joining the call with {world.CITY_POWER}. They trust "
     "the product more since you explained how we check it.", BOTH),
    (SEAT, "Henrietta Mueller", -9, "Team Player",
     "Your days with us in Munich helped more than two months of calls. Please come again before the launch.", BOTH),
    (SEAT, "Nestor Wilke", -27, "",
     "Tell operations earlier when the launch plan changes. We heard the new dates from a supplier.", BOTH),
    ("Lidia Holloway", "Marcus Lee", -8, "Customer Focus",
     "The beta at Woodgrove Bank went well because you answered every question the same day.", BOTH),
    ("Lidia Holloway", SEAT, -33, "",
     "Your pricing note was short and clear. Send it a week before the meeting, so that Finance can prepare.", BOTH),
    ("Irvin Sayers", "Rosalind Meyer", -4, "",
     "Check that a parcel has arrived before you call it done. We lost four days on the samples.", MANAGER),
    ("Irvin Sayers", "Megan Bowen", -21, "Team Player", "Your weekly status saves me a meeting.", BOTH),
    ("Grady Archie", "Lidia Holloway", -3, "Innovator",
     "The back without the seam looks better, and it costs less to make.", BOTH),
    ("Grady Archie", "Johanna Lorenz", -16, "",
     "Bring manufacturing in before the drawings are final. We had to change two parts late.", BOTH),
    ("Henrietta Mueller", "Samira Nasser", -12, "Thank You",
     "The new log file cut our calls about the speaker by a third.", BOTH),
    ("Henrietta Mueller", "Lidia Holloway", -4, "Above and Beyond",
     "The echo in long rooms is gone. Woodgrove Bank noticed it the next morning.", BOTH),
    ("Alex Wilber", "Megan Bowen", -14, "Innovator", "The film for Quiet offices was your idea, and it works.", BOTH),
    ("Carla Mendes", "Emma Clarke", -6, "Team Player", "You asked every team where they want to sit.", BOTH),
    ("Adele Vance", "Christie Cline", -23, "", "I would like to join the supplier calls and hear prices first.", BOTH),
)  # fmt: skip

# Arranged by, with, day, how, topics with shared notes, own notes
CHECK_INS = (
    (SEAT, "Henrietta Mueller", world.TRIP_START + 2, "In Munich",
     {"Firmware 2.1": "The echo is fixed. Two standby bugs are left.",
      "A second developer": "Looks forward to it, and offers to be the buddy."},
     "Ready to lead a small project next year."),
    (SEAT, "Henrietta Mueller", 4, "Video call", {"Release candidate": "", "Maya's first two weeks": ""}, ""),
    (SEAT, "Lidia Holloway", -6, "In person",
     {"Bundle price": "Finance agrees to 1,399 for the bar alone. The bundle with two speakers is still open.",
      "Woodgrove Bank": "Three floors to go. They like the door displays."}, ""),
    (SEAT, "Lidia Holloway", 5, "In person", {"Orders before the launch": "", "Bundle price": ""}, ""),
    (SEAT, "Irvin Sayers", -7, "In person",
     {"Certification samples": "The second parcel never arrived. He calls Trey Research every day until it's solved.",
      "Workload": "Too many small follow-ups. He writes a request for a coordinator."},
     "Check how the work is split before we hire. The exam also takes his time."),
    (SEAT, "Irvin Sayers", 2, "In person", {"Courier for the samples": "", "JR-10518": "", "Exam date": ""}, ""),
    (SEAT, "Grady Archie", -20, "Video call",
     {"Colors": "Down to two, graphite and sand.", "What's next": "Would like to learn motion design."}, ""),
    (SEAT, "Grady Archie", 7, "Video call", {"Sign-off for the final design": "", "Motion design course": ""}, ""),
    ("Patti Fernandez", SEAT, -17, "In person",
     {"Launch": "She wants a clear go or no-go two weeks before the date.",
      "Headcount": "One more role is possible if the launch budget holds."}, ""),
    ("Patti Fernandez", SEAT, 6, "In person", {"Go or no-go for Room Bar 2": "", "Project Coordinator": ""}, ""),
    ("Megan Bowen", "Alex Wilber", -5, "In person",
     {"Desk Dock campaign": "On hold until there is stock again."}, "Give him the launch video."),
)  # fmt: skip

# Number, title, hiring manager, organization, city, status, opened, target hire date, why
REQUISITIONS = (
    ("JR-10442", world.NEW_HIRE_JOB, SEAT, f"{TEAM} ({SEAT})", world.NEW_HIRE_CITY, "Filled", -78,
     world.NEW_HIRE_START, "New position. Firmware for the Room Bar needs a second pair of hands."),
    ("JR-10489", "UX Researcher", SEAT, f"{TEAM} ({SEAT})", "San Diego", "Open", -46, 34,
     "New position. Design decisions wait too long for customers' answers."),
    ("JR-10496", "Account Executive", "Priya Raman", "Sales (Priya Raman)", "London", "Open", -38, 45,
     "Growth. More requests from utilities and the public sector."),
    ("JR-10501", "Retail Buyer", "Adele Vance", "Retail (Adele Vance)", "Seattle", "Frozen", -61, 60,
     "Replacement. On hold until the spring plan is approved."),
    ("JR-10507", "Quality Engineer", "Lee Gu", "Manufacturing (Lee Gu)", "Louisville", "Open", -29, 58,
     "New position for the second production line."),
    ("JR-10512", "Facilities Coordinator", "Carla Mendes", "Operations (Nestor Wilke)", "London", "Open", -17,
     world.LONDON_MOVE - 5, "Fixed term of 12 months. Should start before the office move."),
    ("JR-10518", "Project Coordinator", "Irvin Sayers", f"{TEAM} ({SEAT})", "Seattle", "In Progress", None, 60,
     "New position for the launch and two other projects."),
)  # fmt: skip

# Requisition, candidate, stage, since when, source, note
CANDIDATES = (
    ("JR-10442", NEW_HIRE, "Ready for Hire", -18, "Career site", "Offer signed."),
    ("JR-10442", "Stefan Ziegert", "Rejected", -31, "Agency", "Wanted to work from Hamburg only."),
    ("JR-10489", "Tessa Lindholm", "Offer", -1, "Referral from Grady Archie",
     "The offer is written. She has another one and answers within a week."),
    ("JR-10489", "Caleb Norwood", "Interview", -3, "Career site", "Good first interview. Next is one with Lidia."),
    ("JR-10489", "Mina Takase", "Interview", -6, "Career site", "Strong portfolio, little experience with hardware."),
    ("JR-10489", "Mateo Quiroga", "Screen", -9, "Agency", "Nobody has called him back yet."),
    ("JR-10489", "Hannah Thorsby", "Review", -2, "Career site", ""),
    ("JR-10489", "Dev Rastogi", "Review", -4, "Job board", ""),
    ("JR-10489", "Ines Caldeira", "Rejected", -12, "Job board", "Took another job."),
    ("JR-10496", "Rory Kessler", "Reference Check", -4, "Referral from Priya Raman", "One of two has answered."),
    ("JR-10496", "Beate Hollerbach", "Interview", -5, "Agency", "Knows the public sector well."),
    ("JR-10496", "Emeka Sowande", "Screen", -2, "Career site", ""),
    ("JR-10507", "Freya Nilsen", "Assessment", -3, "Job board", "Has the measuring task until Friday."),
    ("JR-10507", "Davor Lukanic", "Review", -1, "Career site", ""),
    ("JR-10512", "Grace Tilley", "Background Check", -2, "Agency", "Can start within two weeks."),
    ("JR-10512", "Owen Radcliffe", "Interview", -6, "Career site", ""),
)  # fmt: skip

# ---- Days, balances and steps ----------------------------------------------------------------------------------------


def _holidays(country: str, first: date, last: date) -> dict[date, str]:
    """The public holidays between two days, each on the day that people have off for it."""
    found: dict[date, str] = {}
    for year in range(first.year, last.year + 2):
        moon = (19 * (year % 19) + 24) % 30
        easter = date(year, 3, 22) + timedelta(days=moon + (2 * (year % 4) + 4 * (year % 7) + 6 * moon + 5) % 7)
        for name, month, number, weekday in HOLIDAYS[country]:
            day = date(year, month, number) if month else easter + timedelta(days=number)
            if weekday is not None:
                day += timedelta(days=(weekday - day.weekday()) % 7)
            if country == "United States" and day.weekday() == 5:
                day -= timedelta(days=1)
            while country.startswith("United") and (day.weekday() > 4 or day in found):
                day += timedelta(days=1)
            found[day] = name
    return {day: found[day] for day in sorted(found) if first <= day <= last}


def _workdays(country: str, first: date, last: date) -> list[date]:
    """The days that count as time off. Weekends and public holidays don't."""
    holidays = _holidays(country, first, last)
    days = (first + timedelta(days=n) for n in range((last - first).days + 1))
    return [d for d in days if d.weekday() < 5 and d not in holidays]


def _workday(db: Db, offset: int) -> str:
    """A working day that many days from today. It moves away from weekends and holidays, but never across today."""
    day, some = db.start + timedelta(days=offset), timedelta(days=9)
    days = _workdays("United States", day - some, day) if offset < 0 else _workdays("United States", day, day + some)
    return days[-1 if offset < 0 else 0].isoformat()


def _event(process: str, title: str, worker: Record, by: str, on: str, due: str, chain: list, **more: Any) -> Record:
    """A business process that somebody starts, with the people who have to act on it one after the other."""
    steps = [{"step": more.get("businessProcess", process), "person": by, "status": "Submitted", "completedOn": on}]
    steps += [{"step": step, "person": person, "status": "Not Started"} for step, person in chain]
    return {
        "task": f"{process}: {title}",
        "businessProcess": process,
        "stepType": "Approval",
        "worker": worker["name"],
        "team": worker["team"],
        "initiator": by,
        "assigned": on,
        "due": due,
        "status": "Not Started",
        "awaiting": "",
        "myTasks": False,
        "folder": "",
        "steps": steps,
        **more,
    }


def _move(db: Db, event: Record, done: str = "", on: str = "", comment: str = "") -> Record:
    """The event one step further: the open step is done, and the next person's turn begins. Nothing follows after it
    was sent back or canceled."""
    result = {"status": done, "completedOn": on, **({"comment": comment} if comment else {})}
    steps = [{**s, **result} if s["status"] == "Awaiting Action" else dict(s) for s in event["steps"]]
    if done == "Canceled":
        steps = [s for s in event["steps"] if "completedOn" in s]
        steps.append({"step": "Cancel", "person": event["initiator"], **result})
    following = next((s for s in steps if s["status"] == "Not Started"), None)
    if done in ("Sent Back", "Canceled"):
        status, awaiting = done, event["initiator"] if done == "Sent Back" else ""
    elif following:
        following["status"] = "Awaiting Action"
        status, awaiting = "In Progress", following["person"]
    else:
        status, awaiting = DONE, ""
    # The My Tasks page is the one of whoever has the seat.
    seat = next(p.name for p in db.people if p.number == colleague(SEAT).number)
    decided = event["initiator"] != seat and any(s["person"] == seat and "completedOn" in s for s in steps)
    folder = "All Items" if awaiting == seat else "Archive" if decided else ""
    moved = {**event, "steps": steps, "status": status, "awaiting": awaiting, "myTasks": bool(folder), "folder": folder}
    if event["businessProcess"] == ABSENCE:
        moved["timeOffStatus"] = {"In Progress": "Submitted", DONE: "Approved"}.get(status, status)
    return moved


def _absence(db: Db, worker: Record, kind: str, first: date, last: date, days: float, comment: str, on: date) -> Record:
    """A request for time off on its way to the worker's manager. The president has none, so nobody has to approve."""
    chain = [("Approval by Manager", worker["manager"])] if worker["manager"] else []
    when = " to ".join(f"{day:%b} {day.day}" for day in sorted({first, last}))
    more = {"summary": f"{kind}, {days:g} day{'' if days == 1 else 's'}, {when}", "comment": comment}
    more |= {"timeOffType": kind, "startDate": first.isoformat(), "endDate": last.isoformat(), "quantity": days}
    name, due = worker["name"], (on + timedelta(days=5)).isoformat()
    return _move(db, _event(ABSENCE, name, worker, name, on.isoformat(), due, chain, **more))


def _booked(db: Db, first: str, last: str, **equal: Any) -> list[Record]:
    """Time off between two days that is approved or waits for approval."""
    return [
        e
        for e in db.rows("events", businessProcess=ABSENCE, **equal)
        if e["timeOffStatus"] in ("Submitted", "Approved") and e["startDate"] <= last and e["endDate"] >= first
    ]


def _balance(db: Db, worker: Record, plan: str, by: date | None = None) -> Record:
    """What a worker has left in a plan after everything taken, booked and asked for. With a day, also by then."""
    used = {"taken": 0, "approvedUpcoming": 0, "pendingApproval": 0}
    for e in _booked(db, "0", "9", worker=worker["name"], timeOffType=plan):
        approved = "approvedUpcoming" if e["startDate"] > db.today.isoformat() else "taken"
        used["pendingApproval" if e["timeOffStatus"] == "Submitted" else approved] += e["quantity"]
    balance = worker["entitlement"][plan] - used.pop("taken")
    available = balance - sum(used.values())
    earned = {"Vacation": EARNED[worker["country"]], "Sick": 0.75}.get(plan, 0)
    months = (by.year - db.today.year) * 12 + by.month - db.today.month if by else 0
    then = {"availableThen": available + months * earned} if months > 0 else {}
    return {"absencePlan": plan, "unit": "Days", "balance": balance, **used, "available": available, **then}


def _settle(db: Db, worker: Record) -> None:
    """Writes what is left into the worker's record, where the team page shows it."""
    fields = {"Vacation": "vacation", "Sick": "sick", "Floating Holiday": "floatingHoliday"}
    left = {fields[plan]: _balance(db, worker, plan)["available"] for plan in worker["entitlement"]}
    db.change("workers", worker["workerId"], **left)


# ---- Seed ------------------------------------------------------------------------------------------------------------


def _hired(person: world.Colleague, on: str, **more: Any) -> Record:
    rank = RANKS.get(person.job.split()[0], "6 Manager" if person.level == 5 else "8 Individual Contributor")
    inside = ORGANIZATIONS[person.manager or person.name]
    vacation = round(EARNED[person.site.country] * 8) + person.number % 5 + person.number % 2 / 2
    floating = {"Floating Holiday": 2} if person.site.code == "US" else {}
    leads = f"{rank[2:]}, {person.department}"
    return {
        "workerId": str(person.number),
        "name": person.name,
        "businessTitle": person.job,
        "jobProfile": leads if person.level > 4 else f"{person.job} {'I' * (person.level - 1)}",
        "managementLevel": rank,
        "supervisoryOrganization": f"{inside} ({person.manager or person.name})",
        "manager": person.manager,
        "location": person.city,
        "country": person.site.country,
        "positionId": f"P-{person.number - 20880:05}",
        "workerType": "Regular, full time",
        "hireDate": on,
        "primaryWorkEmail": person.email,
        "status": "Active",
        "team": ORGANIZATIONS.get(person.name, inside),
        "entitlement": {"Vacation": vacation, "Sick": 5 + person.number % 4, **floating},
        **more,
    }


def _fill(db: Db, table: str, key: str, first: str, fields: str, rows: tuple) -> None:
    """Fills a table from the tuples above. Keys count up from the first one, and a star marks a day."""
    prefix, _, number = first.rpartition("-")
    records = []
    for n, row in enumerate(rows):
        record = {key: f"{prefix}-{int(number) + n * 3}"} if first else {}
        for field, value in zip(fields.split(), row, strict=True):
            starred = field.endswith("*") and value is not None
            record[field.rstrip("*")] = _workday(db, value) if starred else value
        records.append(record)
    db.fill(table, records, key)


def _requests(db: Db, workers: dict[str, Record]) -> list[Record]:
    """Everything that people have started: time off, other requests, and the onboarding of the new hire."""
    events = []
    for process, title, worker, by, ago, due, chain, summary, comment, more in PROCESSES:
        people = [(step, person) for step, person, _ in chain]
        text = {"summary": summary, "comment": comment}
        event = _event(process, title, workers[worker], by, db.day(-ago), _workday(db, due), people, **text, **more)
        event = _move(db, event)
        for *_, done in chain:
            event = event if done is None else _move(db, event, "Approved", _workday(db, -done))
        events.append(event)
    hire = workers[NEW_HIRE]
    first = date.fromisoformat(hire["hireDate"])
    summary = f"Starts on {first:%b} {first.day} in Munich"
    about = {"businessProcess": ONBOARDING, "stepType": "To Do", "summary": summary}
    for phase, to_do, person, due, done in TO_DOS:
        more = {**about, "toDo": to_do, "phase": phase, "assignedTo": person}
        on = _workday(db, -16)
        event = _event(to_do, NEW_HIRE, hire, "Emma Clarke", on, _workday(db, due), [("To Do", person)], **more)
        event = event if done == LATER else _move(db, event)
        events.append(_move(db, event, "Step Completed", _workday(db, -done)) if isinstance(done, int) else event)
    for n, (name, kind, offset, days, state, comment) in enumerate(TIME_OFF):
        worker, day = workers[name], date.fromisoformat(db.workday(offset))
        counted = _workdays(worker["country"], day, day + timedelta(days=30))[:days]
        first, last = counted[0], counted[-1]
        asked = db.start - timedelta(days=1 + n % 4)
        if state == "Approved":
            asked = first if kind == "Sick" else min(first - timedelta(days=12 + n % 9), asked)
        elif state == "Canceled":
            asked = db.start - timedelta(days=30)
        event = _absence(db, worker, kind, first, last, days, comment, asked)
        if state == "Approved":
            event = _move(db, event, "Approved", asked.isoformat())
        elif state == "Canceled":
            event = _move(db, event, "Sent Back", db.day(-28), "That is launch week. Can you pick another one?")
            event = _move(db, event, "Canceled", db.day(-27), "I'll go after the launch.")
        events.append(event)
    return [{"eventId": f"EV-{418203 + n * 3}", **e} for n, e in enumerate(events)]


@system.seed
def seed(db: Db) -> None:
    number = PEOPLE[-1].number + 1
    joins = world.Colleague(number, NEW_HIRE, world.NEW_HIRE_JOB, "Product", world.NEW_HIRE_CITY, SEAT, 0, 3)
    people = [_hired(p, db.day(-p.joined)) for p in PEOPLE]
    nothing_yet = {"Vacation": 0, "Sick": 0}
    people.append(_hired(joins, db.workday(world.NEW_HIRE_START), status="Pre-Hire", entitlement=nothing_yet))
    workers = {w["name"]: w for w in people}
    db.fill("workers", people, key="workerId")
    db.fill("events", _requests(db, workers), key="eventId")
    for worker in people:
        _settle(db, worker)
    fields = "worker name category status percentComplete dueDate* comment"
    _fill(db, "goals", "goalId", "GOAL-2107", fields, GOALS)
    for goal in db.rows("goals"):
        db.change("goals", goal["goalId"], team=workers[goal["worker"]]["team"])
    _fill(db, "feedback", "feedbackId", "FB-6031", "toWorker fromWorker date* badge comment sharedWith", FEEDBACK)
    _fill(db, "check_ins", "checkInId", "CI-904", "creator participant date* how topics myNotes", CHECK_INS)
    fields = "jobRequisition candidate stage stageSince* source note"
    _fill(db, "candidates", "candidateId", "C-30417", fields, CANDIDATES)
    fields = "jobRequisitionId jobPostingTitle hiringManager supervisoryOrganization primaryLocation"
    fields += " jobRequisitionStatus recruitingStartDate* targetHireDate* justification"
    _fill(db, "requisitions", "jobRequisitionId", "", fields, REQUISITIONS)


# ---- Helpers for the tools -------------------------------------------------------------------------------------------


def _late_week(db: Db) -> Record:
    """Thursday and Friday of next week."""
    monday = db.today + timedelta(days=7 - db.today.weekday())
    return {
        "start_date": (monday + timedelta(days=3)).isoformat(),
        "end_date": (monday + timedelta(days=4)).isoformat(),
    }


def _date(text: str, what: str, otherwise: date) -> date:
    try:
        day = date.fromisoformat(text.strip()) if text.strip() else otherwise
        if abs((day - otherwise).days) < 1000:
            return day
    except ValueError:
        pass
    raise refuse(f"The {what} must be a date in the next years, such as {otherwise.isoformat()}.")


def _days_since(db: Db, day: str) -> int:
    return (db.today - date.fromisoformat(day)).days


def _late(db: Db, due: str) -> Record:
    days = _days_since(db, due)
    return {"daysLate": days} if days > 0 else {}


def _filled(record: Record, *leave_out: str) -> Record:
    return {name: value for name, value in without(record, *leave_out).items() if value not in ("", None, [], {})}


def _fits(text: str, line: str) -> bool:
    """Whether every word of a text is in a line, apart from small words such as "from"."""
    small = {"the", "of", "for", "from", "by", "my", "and", "to", "on"}
    words = [w for w in re.findall(r"[\w-]{2,}", text.casefold()) if w not in small]
    return bool(words or not text.strip()) and all(w in line.casefold() for w in words)


def _worker(db: Db, who: str) -> Record:
    """A worker by name, email or Employee ID. Unlike the colleagues, this includes the new hire."""
    me = who.strip().casefold() in ("", "me", "myself")
    return db.need("workers", db.me.number if me else who, "name", "primaryWorkEmail", noun="worker")


def _sees(db: Db, worker: Record) -> bool:
    """Whether the signed-in person may see more than the directory: for themselves, their people, and as HR."""
    boss = worker
    while boss["name"] != db.me.name and boss["manager"]:
        boss = db.rows("workers", name=boss["manager"])[0]
    return boss["name"] == db.me.name or db.me.department == "Human Resources"


def _visible(db: Db, who: str, what: str) -> Record:
    worker = _worker(db, who)
    if not _sees(db, worker):
        raise refuse(f"You can see {what} for yourself and for people in your organization, not for {worker['name']}.")
    return worker


def _members(db: Db, organization: str) -> list[Record]:
    """The people in a supervisory organization. Without a name, the signed-in person's own team."""
    workers = db.rows("workers")
    name = organization.strip() or _worker(db, "me")["team"]
    found = [w for w in workers if w["team"].casefold() == name.casefold()]
    found = found or [w for w in workers if _fits(name, w["supervisoryOrganization"])]
    if not found:
        known = sorted({w["supervisoryOrganization"] for w in workers})
        raise not_found(f"There is no supervisory organization '{organization}'.", known)
    return found


def _find_event(db: Db, what: str, *first: Record, own: bool = False) -> Record:
    """The request that a person means, by its ID or by words such as "time off Lidia". When several fit, the ones with
    the values in `first` win, then those that still wait for somebody, and then the latest one. To cancel, only one's
    own count."""
    me = db.me.name
    events = db.rows("events", **({"initiator": me} if own else {}))
    found = [e for e in events if e["eventId"].casefold() == what.strip().casefold()]
    found = found or [e for e in events if what.strip() and _fits(what, f"{e['task']} {e['summary']}")]
    for values in first:
        if len(found) > 1:
            found = [e for e in found if all(e.get(k) == v for k, v in values.items())] or found
    if found and not own:
        found = [e for e in found if e["awaiting"]] or [max(found, key=lambda e: e["assigned"])]
    if len(found) == 1:
        return found[0]
    none = f"{'None of your own requests' if own else 'No request'} matches '{what}'."
    close = found or [e for e in events if e["awaiting"] and (own or e["awaiting"] == me)]
    labels = [f"{e['eventId']} {e['task']} ({e['summary']})" for e in close[:8]]
    raise not_found(f"{len(found)} requests match '{what}'. Say which one." if found else none, labels)


def _good_to_know(db: Db, event: Record) -> list[str]:
    """What a manager wants to know before approving time off: who starts then, and who else on the team is out."""
    first, last, team = event["startDate"], event["endDate"], event["team"]
    starts = [
        f"{w['name']} starts on {w['hireDate']} as {w['businessTitle']} in {w['location']}"
        for w in db.rows("workers", status="Pre-Hire", team=team)
        if first <= w["hireDate"] <= last
    ]
    others = [e for e in _booked(db, first, last, team=team) if e["worker"] != event["worker"]]
    return starts + [_away(e) for e in others]


def _away(event: Record) -> str:
    return f"{event['worker']} is away: {event['summary']} ({event['timeOffStatus'].lower()})"


def _task(db: Db, event: Record) -> Record:
    """A request as My Tasks shows it, with what helps to decide."""
    shown = pick(event, "eventId", "task", "stepType", "summary", "initiator", "comment", "assigned", "due")
    shown |= pick(event, "costCenter", "spendCategory", "amounts", "jobRequisition")
    if event["status"] == "In Progress":
        after = [f"{s['person']}, {s['step']}" for s in event["steps"] if s["status"] == "Not Started"]
        shown |= {**_late(db, event["due"]), "thenGoesTo": after}
        if event["businessProcess"] == ABSENCE:
            left = _balance(db, _worker(db, event["worker"]), event["timeOffType"])["available"]
            shown["balanceAfterApproval"] = f"{left:g} days"
            shown["goodToKnow"] = _good_to_know(db, event) or ["Nobody else is out."]
    return _filled(shown)


def _time_off(event: Record) -> Record:
    """A request for time off as the worker sees it, with the last word on it."""
    said = event["steps"][-1].get("comment", "")
    shown = pick(event, "eventId", "timeOffType", "startDate", "endDate", "quantity", "comment", "awaiting")
    return _filled({**shown, "unit": "Days", "status": event["timeOffStatus"], "decisionComment": said})


# ---- Tools that read -------------------------------------------------------------------------------------------------


@system.read("Find workers")
def find_staffing_workers(
    db: Db,
    search: Annotated[str, 'Name, Employee ID, title or email, or a part of it. "me" is the signed-in person.'] = "",
    organization: Annotated[str, "Only this supervisory organization, by its name or its manager, such as Sales."] = "",
    location: Annotated[str, "Only workers in this city, for example Munich."] = "",
) -> Record:
    """Find people and where they sit in the company: title, supervisory organization, location and hire date. When one
    person matches, the answer is the full profile with managers, direct reports, length of service and whether they
    are out today. Use this for "who is", "who reports to" and "who works in" questions."""
    rows = _members(db, organization) if organization.strip() else db.rows("workers")
    if search.strip():
        named = "{workerId} {name} {businessTitle} {jobProfile} {primaryWorkEmail}"
        me = search.strip().casefold() in ("me", "myself")
        rows = [w for w in rows if not me and _fits(search, named.format(**w))] or [_worker(db, search)]
    rows = [w for w in rows if location.strip().casefold() in f"{w['location']} {w['country']}".casefold()]
    if len(rows) == 1:
        return {"total": 1, "workers": [_profile(db, rows[0])]}
    fields = ("workerId", "name", "businessTitle", "supervisoryOrganization", "location", "hireDate", "status")
    return {"total": len(rows), "workers": [pick(w, *fields) for w in rows[:25]]}


def _profile(db: Db, worker: Record) -> Record:
    chain, boss = [], worker
    while boss["manager"]:
        boss = db.rows("workers", name=boss["manager"])[0]
        chain.append(f"{boss['name']}, {boss['businessTitle']}")
    hired, today = date.fromisoformat(worker["hireDate"]), db.today
    months = (today.year - hired.year) * 12 + today.month - hired.month - (today.day < hired.day)
    out = _booked(db, today.isoformat(), today.isoformat(), worker=worker["name"], timeOffStatus="Approved")
    return {
        **_filled(worker, "team", "entitlement", "vacation", "sick", "floatingHoliday", "manager"),
        "lengthOfService": f"{months // 12} years, {months % 12} months" if months >= 0 else "Hasn't started yet",
        "managementChain": chain,
        "directReports": [f"{w['name']}, {w['businessTitle']}" for w in db.rows("workers", manager=worker["name"])],
        **({"outUntil": out[0]["endDate"]} if out else {}),
    }


@system.read("Find absence balances")
def find_absence_balances(
    db: Db,
    worker: Annotated[str, 'Whose balances: "me", or the name of somebody in your organization.'] = "me",
    as_of: Annotated[str, "A later date such as 2027-06-30, to add what is earned by then. Empty for today."] = "",
) -> Record:
    """Get how many days of vacation, sick time and floating holiday somebody has left. Days that are booked or wait
    for approval are already taken off what is available. With a later date, it adds what they earn until then."""
    person = _visible(db, worker, "balances")
    then = _date(as_of, "date", db.today)
    balances = [_balance(db, person, plan, then) for plan in person["entitlement"]]
    return {"worker": person["name"], "asOf": then.isoformat(), "balances": balances}


@system.read("Find time off")
def find_worker_time_off_details(
    db: Db,
    worker: Annotated[str, 'Whose time off: "me", or the name of somebody in your organization.'] = "me",
    status: Annotated[str, "Only Submitted, Approved, Sent Back or Canceled. Leave empty for all."] = "",
) -> Record:
    """List somebody's requests for time off, latest first, with dates, days, status, comments and who still has to
    approve. Use this to check whether a request went through, or to find the one to cancel."""
    person = _visible(db, worker, "time off")
    requests = [
        e
        for e in db.rows("events", businessProcess=ABSENCE, worker=person["name"])
        if status.strip().casefold() in e["timeOffStatus"].casefold()
    ]
    requests.sort(key=lambda e: e["startDate"], reverse=True)
    return {"worker": person["name"], "total": len(requests), "timeOff": [_time_off(e) for e in requests[:20]]}


@system.read("See who is out")
def find_team_absence_calendar(
    db: Db,
    start_date: Annotated[str, "First day to look at, such as 2027-01-11. Leave empty for today."] = "",
    end_date: Annotated[str, "Last day to look at. Leave empty for two weeks after the first day."] = "",
    organization: Annotated[str, "Another supervisory organization, by name or manager. Empty for your own team."] = "",
) -> Record:
    """Show who in a team is out between two days, who has asked for time off, and which public holidays fall in that
    time in each country. Use this to plan a meeting or to check that enough people are there."""
    first = _date(start_date, "first day", db.today)
    last = min(_date(end_date, "last day", first + timedelta(days=14)), first + timedelta(days=92))
    people = {w["name"]: w for w in _members(db, organization)}
    absences = []
    for e in sorted(_booked(db, first.isoformat(), last.isoformat()), key=lambda e: e["startDate"]):
        shown = pick(e, "worker", "startDate", "endDate", "quantity")
        if e["worker"] in people and _sees(db, people[e["worker"]]):
            absences.append({**shown, "timeOffType": e["timeOffType"], "status": e["timeOffStatus"]})
        elif e["worker"] in people and e["timeOffStatus"] == "Approved":
            absences.append(shown)
    holidays = [
        {"date": day.isoformat(), "holidayName": name, "country": country}
        for country in sorted({w["country"] for w in people.values()})
        for day, name in _holidays(country, first, last).items()
    ]
    return {
        "supervisoryOrganization": organization.strip() or _worker(db, "me")["team"],
        "from": first.isoformat(),
        "to": last.isoformat(),
        "absences": absences,
        "publicHolidays": holidays,
    }


@system.read("Find my tasks")
def find_business_process_tasks(
    db: Db,
    about: Annotated[str, "Only tasks with these words, for example time off, compensation or Irvin."] = "",
    archive: Annotated[bool, "Show what the signed-in person has decided already, instead of what waits."] = False,
) -> Record:
    """List what waits for the signed-in person in My Tasks: time off to approve, job requisitions, compensation
    changes, spending and to-dos, each with its comment, due date and what is good to know before deciding."""
    me = db.me.name
    mine = db.rows("events", awaiting=me)
    if archive:
        others = (e for e in db.rows("events") if e["initiator"] != me)
        mine = [e for e in others if any(s["person"] == me and "completedOn" in s for s in e["steps"])]
    mine = [e for e in mine if _fits(about, f"{e['task']} {e['summary']}")]
    mine.sort(key=lambda e: e["due"], reverse=archive)
    tasks = [{**_task(db, e), **({} if e["status"] == "In Progress" else pick(e, "status"))} for e in mine]
    return {"person": me, "today": db.today.isoformat(), "total": len(tasks), "tasks": tasks[:15]}


@system.read("Get process history")
def find_business_process_event(
    db: Db, event: Annotated[str, 'ID of a request, or words from it such as "time off Henrietta" or "JR-10518".']
) -> Record:
    """Get one request with everything behind it: who started it and why, each step with person, date and comment, who
    it waits for now, and for time off also who else is out and what the balance would be. Use this before a decision,
    or to find out where a request is stuck."""
    me = db.me.name
    found = _find_event(db, event, {"awaiting": me}, {"initiator": me}, {"status": "In Progress"})
    if all(s["person"] != me for s in found["steps"]) and not _sees(db, _worker(db, found["worker"])):
        raise refuse("You can only open requests that you are part of, or that are about people in your organization.")
    waits = found["awaiting"] or "Nobody"
    return {**_task(db, found), "status": found["status"], "awaiting": waits, "processHistory": found["steps"]}


@system.read("List goals")
def list_worker_goals(
    db: Db,
    worker: Annotated[str, 'Whose goals: "me", or the name of somebody in your organization.'] = "me",
    status: Annotated[str, "Only Not Started, In Progress, At Risk or Completed. Leave empty for all."] = "",
) -> Record:
    """List somebody's goals with status, percent complete, due date and the last comment. Use this for "how am I doing
    on my goals?" and before a check-in or a review."""
    person = _visible(db, worker, "goals")
    goals = [g for g in db.rows("goals", worker=person["name"]) if status.strip().casefold() in g["status"].casefold()]
    goals.sort(key=lambda g: (g["status"] == "Completed", g["dueDate"]))
    return {"worker": person["name"], "total": len(goals), "goals": [_goal(db, g) for g in goals]}


def _goal(db: Db, goal: Record) -> Record:
    return {**_filled(goal, "team", "worker"), **({} if goal["status"] == "Completed" else _late(db, goal["dueDate"]))}


@system.read("List check-ins")
def list_worker_check_ins(
    db: Db, worker: Annotated[str, "Only check-ins with this person. Leave empty for all of yours."] = ""
) -> Record:
    """List the signed-in person's one-to-one check-ins: the next ones with their topics, and past ones with the shared
    notes and the person's own private notes. Use this to prepare for a conversation or to recall what was agreed."""
    me, other = db.me.name, _worker(db, worker)["name"] if worker.strip() else ""
    planned, past = [], []
    for c in sorted(db.rows("check_ins"), key=lambda c: c["date"]):
        pair = {c["creator"], c["participant"]}
        if me in pair and (not other or other in pair):
            notes = c["myNotes"] if c["creator"] == me else ""
            topics = [f"{topic}: {said}" if said else topic for topic, said in c["topics"].items()]
            shown = {"with": (pair - {me}).pop(), **pick(c, "date", "how"), "topics": topics, "myNotes": notes}
            (planned if c["date"] >= db.today.isoformat() else past).insert(0, _filled(shown))
    if not planned and not past:
        raise not_found(f"You have no check-ins with {other or 'anybody'}.")
    return {"person": me, "planned": planned[::-1], "past": past[:6]}


@system.read("Find feedback received")
def find_worker_feedback_received(
    db: Db, worker: Annotated[str, 'Who received it: "me", or the name of somebody in your organization.'] = "me"
) -> Record:
    """List the anytime feedback that somebody received, newest first, with who gave it, the badge and the words. Use
    this before a check-in or a review, or when the user asks what others say about their work."""
    name = _visible(db, worker, "feedback")["name"]
    hidden = MANAGER if name == db.me.name else ""
    received = [f for f in db.rows("feedback", toWorker=name) if f["sharedWith"] != hidden]
    received.sort(key=lambda f: f["date"], reverse=True)
    return {"worker": name, "total": len(received), "feedback": [_filled(f, "toWorker") for f in received[:20]]}


@system.read("Find job requisitions")
def find_job_requisitions(
    db: Db,
    search: Annotated[str, "JR number, job title, city or hiring manager. Leave empty for all."] = "",
    status: Annotated[str, "Only In Progress, Open, Frozen, Filled or Closed. Leave empty for all."] = "",
) -> Record:
    """Find job requisitions with their status, hiring manager, target hire date and how many candidates are at each
    stage. When one requisition matches, the answer also lists its candidates with stage, source and the latest note.
    Use this to see how hiring is going, or who the candidates for a job are."""
    line = "{jobRequisitionId} {jobPostingTitle} {primaryLocation} {hiringManager} {supervisoryOrganization}"
    rows = [r for r in db.rows("requisitions") if _fits(search, line.format(**r))]
    rows = rows or [db.need("requisitions", search, "jobPostingTitle", noun="job requisition")]
    rows = [r for r in rows if status.strip().casefold() in r["jobRequisitionStatus"].casefold()]
    shown = []
    for r in rows:
        people = db.rows("candidates", jobRequisition=r["jobRequisitionId"])
        stages = [c["stage"] for c in people]
        entry = {**r, "candidatesByStage": {s: stages.count(s) for s in STAGES if s in stages}}
        if r["jobRequisitionStatus"] == "Open":
            entry["daysOpen"] = _days_since(db, r["recruitingStartDate"])
        elif r["jobRequisitionStatus"] == "In Progress":
            entry["awaiting"] = db.rows("events", jobRequisition=r["jobRequisitionId"])[0]["awaiting"]
        if len(rows) == 1 and _sees(db, _worker(db, r["hiringManager"])):
            people.sort(key=lambda c: STAGES.index(c["stage"]))
            entry["candidates"] = [_filled(c, "jobRequisition") for c in people]
        elif len(rows) == 1:
            entry["candidates"] = "Only the hiring team can see who applied."
        shown.append(_filled(entry))
    return {"total": len(rows), "jobRequisitions": shown}


@system.read("List onboarding tasks")
def list_onboarding_tasks(
    db: Db, worker: Annotated[str, "Name of the new hire. Leave empty for whoever starts next."] = ""
) -> Record:
    """Show how far the onboarding of a new hire is: what is done, what is still open and who has it, when it is due,
    and whether that person is out before then. Use this for "is everything ready for the first day?"."""
    hire = _worker(db, worker.strip() or NEW_HIRE)
    tasks = sorted(db.rows("events", businessProcess=ONBOARDING, worker=hire["name"]), key=lambda e: e["due"])
    if not tasks:
        raise not_found(f"{hire['name']} has no onboarding tasks.", [NEW_HIRE])
    today, waiting, later, done = db.today.isoformat(), [], [], []
    for e in tasks:
        if e["status"] == "In Progress":
            away = _booked(db, today, max(e["due"], today), worker=e["assignedTo"])
            open_task = {**pick(e, "eventId", "toDo", "assignedTo", "due"), **_late(db, e["due"])}
            waiting.append(_filled({**open_task, "goodToKnow": [_away(a) for a in away]}))
        elif e["status"] == "Not Started":
            later.append(f"{e['due']}: {e['toDo']} ({e['assignedTo']})")
        else:
            done.append(f"{e['steps'][-1]['completedOn']}: {e['toDo']} ({e['assignedTo']})")
    return {
        "newHire": _filled(pick(hire, "workerId", "name", "businessTitle", "location", "manager", "buddy")),
        "firstDay": hire["hireDate"],
        "daysUntilFirstDay": max(0, -_days_since(db, hire["hireDate"])),
        "completed": f"{len(done)} of {len(tasks)}",
        "waiting": waiting,
        "later": later,
        "done": done,
    }


@system.read("Find my pay slips")
def find_worker_payslips(
    db: Db,
    worker: Annotated[str, 'Only "me" works. Nobody can see the pay slips of somebody else here.'] = "me",
    count: Annotated[int, "How many of the latest pay slips to return, up to 6."] = 1,
) -> Record:
    """Get the signed-in person's own latest pay slips with gross and net pay, earnings, deductions, taxes and the year
    to date. Pay is private: it never shows what anybody else earns, not even direct reports."""
    person = _worker(db, worker)
    if person["name"] != db.me.name:
        raise refuse(f"Pay slips are private. You can only see your own, not those of {person['name']}.")
    rate, deductions, taxes = PAY[person["country"]]
    salary = round(SALARY[db.me.level] * rate * (1 + db.me.number % 7 / 100) / 12, 2)
    awarded = _months(db.start)[0]

    def slip(month: date) -> Record:
        earnings = {"Salary": salary, **({"Recognition Award": 750.0} if month == awarded else {})}
        gross = round(sum(earnings.values()), 2)
        less, tax = ({k: round(gross * share, 2) for k, share in part.items()} for part in (deductions, taxes))
        end = (month + timedelta(days=31)).replace(day=1) - timedelta(days=1)
        return {
            "paymentDate": (end - timedelta(days=max(0, end.weekday() - 4))).isoformat(),
            "payPeriod": f"{month.isoformat()} to {end.isoformat()}",
            "grossAmount": gross,
            "netAmount": round(gross - sum(less.values()) - sum(tax.values()), 2),
            **_filled({"earnings": earnings, "preTaxDeductions": less, "employeeTaxes": tax}),
        }

    slips = []
    for month in _months(db.today)[: min(6, max(1, count))]:
        year = [slip(m) for m in _months(db.today) if m.year == month.year and m <= month]
        total = {k: round(sum(s[k] for s in year), 2) for k in ("grossAmount", "netAmount")}
        slips.append({**slip(month), "yearToDate": total})
    return {"worker": person["name"], "currency": db.me.site.currency, "payslips": slips}


def _months(until: date) -> list[date]:
    """The first days of the finished months before a day, latest first."""
    months = [until.replace(day=1)]
    while len(months) < 19:
        months.append((months[-1] - timedelta(days=1)).replace(day=1))
    return months[1:]


# ---- Tools that change something -------------------------------------------------------------------------------------


@system.write("Request time off")
def create_worker_time_off_request(
    db: Db,
    start_date: Annotated[str, "First day off, such as 2027-01-14."],
    end_date: Annotated[str, "Last day off. Leave empty for a single day."] = "",
    time_off_type: Annotated[str, "Vacation, Sick or Floating Holiday."] = "Vacation",
    daily_quantity: Annotated[float, "1 for whole days, 0.5 for half days."] = 1,
    comment: Annotated[str, "A note to the manager. Optional."] = "",
) -> Record:
    """Request time off for the signed-in person, which then goes to their manager for approval. Weekends and public
    holidays in their country aren't counted. It says no when days overlap with other time off or too few are left."""
    me = _worker(db, "me")
    first = _date(start_date, "first day", db.today)
    last = _date(end_date, "last day", first)
    kind = next((plan for plan in me["entitlement"] if plan.casefold() == time_off_type.strip().casefold()), None)
    if not kind:
        raise not_found(f"You can't request '{time_off_type}'. These types are open to you.", me["entitlement"])
    if not first <= last <= first + timedelta(days=120) or daily_quantity not in (0.5, 1):
        raise refuse("Give a first and a last day at most four months apart, and 1 or 0.5 days for each day.")
    if first < db.today - timedelta(days=14 if kind == "Sick" else 0):
        raise refuse("Sick time can be entered up to 14 days back, and other time off only from today on.")
    holidays = [f"{name}, {day.isoformat()}" for day, name in _holidays(me["country"], first, last).items()]
    quantity = len(_workdays(me["country"], first, last)) * daily_quantity
    if not quantity:
        raise refuse("You are off then anyway. These are weekend days or public holidays.", publicHolidays=holidays)
    if taken := _booked(db, first.isoformat(), last.isoformat(), worker=me["name"]):
        what = f"This overlaps with time off that you already have: {taken[0]['summary']}."
        raise refuse(f"{what} Pick other days, or cancel that one first.", existing=[_time_off(e) for e in taken])
    balance = _balance(db, me, kind, first)
    left = balance.get("availableThen", balance["available"])
    if quantity > left:
        what = f"This takes {quantity:g} days, but you will have {left:g} days of {kind} on {first.isoformat()}."
        raise refuse(f"{what} Shorten it, take a later date, or use another type for a part of it.", balance=balance)
    event = _absence(db, me, kind, first, last, quantity, comment.strip(), db.today)
    event = {"eventId": f"EV-{db.next_number('events')}", **event}
    db.add("events", event["eventId"], event)
    _settle(db, me)
    waits = f"It waits for {event['awaiting']} to approve." if event["awaiting"] else "Nobody has to approve it."
    return {
        "message": f"Requested {event['summary']}. {waits}",
        "timeOff": _time_off(event),
        "balance": _balance(db, me, kind),
        **_filled({"publicHolidaysNotCounted": holidays, "goodToKnow": _good_to_know(db, event)}),
    }


@system.write("Cancel a request", destructive=True)
def cancel_business_process_event(
    db: Db,
    event: Annotated[str, 'ID of the request, or words from it such as "vacation Jan 14".'],
    comment: Annotated[str, "Why it isn't needed any more. Optional."] = "",
) -> Record:
    """Cancel a request that the signed-in person started, such as time off that waits for approval or is approved but
    hasn't begun. Days go back to the balance. Requests of other people can only be sent back, not canceled."""
    found = _find_event(db, event, {"status": "In Progress"}, {"timeOffStatus": "Approved"}, own=True)
    booked = found["businessProcess"] == ABSENCE and found["status"] == DONE
    if found["status"] not in ("In Progress", "Sent Back") and not booked:
        raise refuse(f"{found['task']} is {found['status'].lower()}, so there is nothing left to cancel.")
    if booked and found["startDate"] <= db.today.isoformat():
        raise refuse("This time off has already begun. Ask your HR partner to correct it.")
    return _finish(db, found, "Canceled", comment)


def _my_step(db: Db, task: str, kind: str) -> Record:
    """The task in My Tasks that a person means. Otherwise says why they can't act on it."""
    found = _find_event(db, task, {"awaiting": db.me.name}, {"status": "In Progress"})
    if found["status"] != "In Progress":
        since = max(s.get("completedOn", "") for s in found["steps"])
        raise refuse(f"There is nothing to decide on {found['task']}. It is {found['status'].lower()} since {since}.")
    if found["awaiting"] != db.me.name:
        own = " Nobody approves their own request." if found["initiator"] == db.me.name else ""
        raise refuse(f"{found['task']} waits for {found['awaiting']}, not for you.{own}")
    if found["stepType"] != kind:
        how = "Complete it, and say who takes it on." if kind == "Approval" else "Approve it or send it back."
        raise refuse(f"{found['task']} is a step of the type {found['stepType']}. {how}")
    return found


def _finish(db: Db, found: Record, done: str, comment: str) -> Record:
    """Moves a request on after the signed-in person's decision, with everything that follows from it."""
    today = db.today.isoformat()
    moved = _move(db, found, done, today, comment.strip())
    db.change("events", found["eventId"], **moved)
    if "jobRequisition" in found and moved["status"] != "In Progress":
        opened = {"jobRequisitionStatus": "Open", "recruitingStartDate": today}
        fields = opened if done == "Approved" else {"jobRequisitionStatus": done}
        db.change("requisitions", found["jobRequisition"], **fields)
    waits = f"It waits for {moved['awaiting']} now." if moved["awaiting"] else "Nothing else is needed."
    after = {"eventStatus": moved["status"], "awaiting": moved["awaiting"], "processHistory": moved["steps"]}
    if found["businessProcess"] == ABSENCE:
        worker = _worker(db, found["worker"])
        _settle(db, worker)
        after |= {"timeOffStatus": moved["timeOffStatus"], "balance": _balance(db, worker, found["timeOffType"])}
    return {"message": f"{done}: {found['task']} ({found['summary']}). {waits}", **_filled(after)}


@system.write("Approve a task")
def approve_business_process_step(
    db: Db,
    task: Annotated[str, 'ID of the task, or words from it such as "time off Lidia" or "SA-0004127".'],
    comment: Annotated[str, "A note that everybody in the process can read. Optional."] = "",
) -> Record:
    """Approve a request that waits in My Tasks: time off, a job requisition, a compensation change or spending. Some
    go on to the next person after that, and nobody can approve their own. Ask the user before you call this."""
    return _finish(db, _my_step(db, task, "Approval"), "Approved", comment)


@system.write("Send back a task")
def send_back_business_process_step(
    db: Db,
    task: Annotated[str, 'ID of the task, or words from it such as "time off Henrietta".'],
    reason: Annotated[str, "Why it goes back and what would work. The person who started it reads this."],
) -> Record:
    """Send a request in My Tasks back to the person who started it, with the reason, so that they can change it. Use
    this instead of an approval when dates, amounts or details have to change."""
    found = _my_step(db, task, "Approval")
    if len(reason.strip()) < 5:
        raise refuse("Sending back needs a reason, so that the person knows what to change.")
    return _finish(db, found, "Sent Back", reason)


@system.write("Complete a to-do")
def submit_business_process_todo(
    db: Db,
    task: Annotated[str, 'ID of the to-do, or words from it such as "buddy".'],
    person: Annotated[str, "Who takes it on, for example the colleague who becomes the buddy."] = "",
    comment: Annotated[str, "A note about it. Optional."] = "",
) -> Record:
    """Complete a to-do in My Tasks, such as assigning a buddy to a new hire. For a buddy, say who it is. The answer
    tells when that person is out on the new hire's first day."""
    found = _my_step(db, task, "To Do")
    hire, away = _worker(db, found["worker"]), []
    if "buddy" in found["toDo"]:
        if not person.strip():
            raise refuse("Say who the buddy is.")
        buddy = _worker(db, person)
        if buddy["status"] != "Active":
            raise refuse("A new hire can't be a buddy. Pick somebody who works here already.")
        db.change("workers", hire["workerId"], buddy=buddy["name"])
        away = [_away(e) for e in _booked(db, hire["hireDate"], hire["hireDate"], worker=buddy["name"])]
        comment = f"{buddy['name']} is the buddy. {comment}"
    after = _finish(db, found, "Step Completed", comment)
    if "buddy" in found["toDo"]:
        after["message"] = f"{buddy['name']} is now the buddy of {hire['name']}, who starts on {hire['hireDate']}."
    return {**after, **_filled({"goodToKnow": away})}


@system.write("Give feedback")
def create_anytime_feedback_events(
    db: Db,
    to_worker: Annotated[str, "Who gets the feedback."],
    comment: Annotated[str, "The feedback, in the words of the signed-in person."],
    badge: Annotated[str, "Thank You, Team Player, Customer Focus, Innovator or Above and Beyond. Optional."] = "",
    manager_only: Annotated[bool, "True when only the person's manager may read it, and not the person."] = False,
) -> Record:
    """Give anytime feedback to a colleague in the name of the signed-in person, with a badge if they like. The person
    and their manager can read it. It can't be taken back, so read it out and ask before you call this."""
    to = _worker(db, to_worker)
    if to["name"] == db.me.name or to["status"] != "Active":
        raise refuse("Feedback is for colleagues who work here already, and not for yourself.")
    if len(comment.strip()) < 10:
        raise refuse("Say in a sentence what the person did and what it changed.")
    label = next((b for b in BADGES if b.casefold() == badge.strip().casefold()), "")
    if badge.strip() and not label:
        raise not_found(f"There is no badge '{badge}'.", BADGES)
    record = {
        "feedbackId": f"FB-{db.next_number('feedback')}",
        "toWorker": to["name"],
        "fromWorker": db.me.name,
        "date": db.today.isoformat(),
        "badge": label,
        "comment": comment.strip()[:2000],
        "sharedWith": MANAGER if manager_only else BOTH,
    }
    db.add("feedback", record["feedbackId"], record)
    readers = to["manager"] if manager_only else f"{to['name']} and {to['manager']}"
    return {"message": f"Feedback given to {to['name']}. {readers} can read it.", "feedback": _filled(record)}


@system.write("Update a goal", idempotent=True)
def edit_worker_goals(
    db: Db,
    goal: Annotated[str, "Name of the goal, a part of it, or its ID."],
    percent_complete: Annotated[int | None, "How much is done, from 0 to 100."] = None,
    status: Annotated[str, "Not Started, In Progress, At Risk or Completed. Leave empty to keep it."] = "",
    due_date: Annotated[str, "A new due date, such as 2027-03-31. Leave empty to keep it."] = "",
    comment: Annotated[str, "What happened, in a sentence. It replaces the last comment."] = "",
) -> Record:
    """Update a goal of the signed-in person or of a direct report: percent complete, status, due date or comment.
    At 100 percent a goal is completed. Only what you name changes."""
    own = [g for g in db.rows("goals", worker=db.me.name) if goal.strip() and _fits(goal, g["name"])]
    found = own[0] if len(own) == 1 else db.need("goals", goal, "name", noun="goal")
    if db.me.name not in (found["worker"], _worker(db, found["worker"])["manager"]):
        raise refuse(f"This goal belongs to {found['worker']}. Only they and their manager can change it.")
    label = next((s for s in GOAL_STATUS if s.casefold() == status.strip().casefold()), "")
    if status.strip() and not label:
        raise not_found(f"'{status}' is not a status of goals.", GOAL_STATUS)
    percent = found["percentComplete"] if percent_complete is None else percent_complete
    if not 0 <= percent <= 100:
        raise refuse("Percent complete goes from 0 to 100.")
    if label == "Completed" or percent_complete == 100:
        label, percent = "Completed", 100
    elif not label and percent_complete and found["status"] in ("Not Started", "Completed"):
        label = "In Progress"
    fields = {
        "percentComplete": percent,
        "status": label or found["status"],
        "dueDate": _date(due_date, "due date", date.fromisoformat(found["dueDate"])).isoformat(),
        "comment": comment.strip() or found["comment"],
    }
    before = {name: found[name] for name, value in fields.items() if found[name] != value}
    if not before:
        raise refuse("That is how the goal is already. Say what to change: percent, status, due date or comment.")
    changed = db.change("goals", found["goalId"], **fields)
    return {"message": f"Updated '{found['name']}'.", "before": before, "goal": _goal(db, changed)}
