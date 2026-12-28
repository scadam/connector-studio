"""ServiceNow, as a demo: incidents, requests, changes, problems, knowledge, configuration items and approvals."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, timedelta
from typing import Annotated

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import NEW_HIRE, SEAT, colleague

ACTIVE = ("New", "In Progress", "On Hold")
CHANGE_STATES = ("New", "Assess", "Authorize", "Scheduled", "Implement", "Review", "Closed")
WAITING, WORKING = "Waiting for Approval", "Fulfillment"
NOTE, COMMENT = "Work notes", "Additional comments"

SCREENS = (
    Screen("Incidents", "incidents", (
        Column("Short description", "short_description", under="number"), Column("Caller", "caller_id", "person"),
        Column("Priority", "priority", "status"), Column("Assigned to", "assigned_to", "person", "assignment_group"),
        Column("Opened", "opened_at", "date"), Column("SLA due", "sla_due", "date")),
        group="state", order=(*ACTIVE, "Resolved", "Closed", "Canceled"), sort="-opened_at"),
    Screen("Approvals", "approvals", (
        Column("Approval for", "short_description", under="sysapproval"), Column("Approver", "approver", "person"),
        Column("Why", "reason"), Column("State", "state", "status"), Column("Comments", "comments")),
        group="state", order=("Requested", "Approved", "Rejected", "No Longer Required"), sort="-sys_updated_on"),
    Screen("Change requests", "changes", (
        Column("Short description", "short_description", under="number"), Column("Risk", "risk", "status"),
        Column("Planned start", "start_date", "date"), Column("Assigned to", "assigned_to", "person")),
        group="state", order=CHANGE_STATES, board=True),
    Screen("Requested items", "requested_items", (
        Column("Item", "cat_item", under="number"), Column("Stage", "stage", "status"),
        Column("Assigned to", "assigned_to", "person"), Column("Due date", "due_date", "date"),
        Column("Price", "price", "money")), group="requested_for", sort="-opened_at"),
    Screen("Activity", "journal", (
        Column("Text", "text", under="task"), Column("Type", "type", "status"), Column("By", "by", "person"),
        Column("When", "at", "date")), sort="-at"),
)  # fmt: skip

ASKS = (
    Ask("Is everything ready for Maya Fischer's first day?", "get_request_details", {"request": NEW_HIRE}),
    Ask("What is waiting for my approval?", "list_approvals"),
    Ask("Approve Maya's laptop, so that it arrives in time.", "task_approval_decision",
        {"task": f"Developer laptop 16-inch for {NEW_HIRE}", "decision": "approve"}),
    Ask("Is the network change for the London move safe to approve?", "query_change_requests",
        {"text": "London office network"}),
    Ask("Why did the Wi-Fi in London fail?", "get_incident_details", {"incident": "Wi-Fi is down"}),
    Ask("Which incidents have missed their target, or will soon?", "search_incidents", {"sla": "at risk"}),
    Ask("The Room Bar in meeting room Cascade restarts during calls, and my whole team has it. Report it.",
        "create_incident", {
            "short_description": "Room Bar in meeting room Cascade restarts during calls",
            "description": "It happened three times today. We moved to another room.",
            "impact": "2 - Medium", "urgency": "2 - Medium", "category": "Hardware", "configuration_item": "Cascade"}),
    Ask("Escalate the label printer in Louisville. 120 parcels have to leave tonight.", "escalate_incident",
        {"incident": "Label printer", "reason": "120 parcels have to leave tonight, and the labels are blank."}),
    Ask("How do I get on the VPN from a hotel?", "search_knowledge", {"query": "VPN from a hotel"}),
    Ask("Order a second display for Grady Archie.", "order_catalog_item",
        {"item": "Contoso Display 27", "requested_for": "Grady Archie"}),
)  # fmt: skip

system = System(
    id="servicenow",
    product="ServiceNow",
    vendor="ServiceNow, Inc.",
    area="Service and support",
    segment="enterprise",
    about="Report IT problems, order equipment and access, follow changes, and approve what waits for you.",
    terms=(
        "An incident (INC) is something that broke. A request (REQ) holds requested items (RITM) from the service "
        "catalog. A change (CHG) alters a system in a planned window. A problem (PRB) is the cause behind incidents. "
        "Priority follows from impact and urgency. Callers see comments, but only IT sees work notes."
    ),
    screens=SCREENS,
    asks=ASKS,
    skill=Skill(
        name="it-service-desk",
        description=(
            "Use when the user asks about IT problems, tickets, outages, orders of equipment or access, changes or "
            "approvals in ServiceNow, or wants to report, escalate, resolve, reopen, order, approve or reject one."
        ),
        body="""Help the person get IT problems solved, orders delivered and approvals decided in ServiceNow.

## Find out

- "My tickets": call `check_status`. Start with what waits for the person.
- "What do I have to approve?": call `list_approvals`. Say what it is, for whom, what it costs or how risky it is, and
  what happens if nobody decides.
- Before you advise on a change, read it with `query_change_requests`: risk, window, way back, and who agreed already.
- For "why" and "what happened", call `get_incident_details` and read the work notes. The reason is usually there.
- For an order, call `get_request_details` and compare the due dates with the day on which the person needs it.

## Something is broken

1. Call `search_knowledge` first. If an article solves it, give the steps.
2. If not, ask how many people it affects and whether work has stopped. That sets impact and urgency, and they set the
   priority.
3. Offer to call `create_incident`.

## Change something

- Name the record, say what will change, and wait for the person to agree. This goes for every tool that writes.
- `resolve_incident` needs a resolution code and notes. Ask what fixed it, and don't guess.
- `escalate_incident` and a rejection with `task_approval_decision` need a reason in the person's own words.
- Callers read comments. Put anything internal in a work note with `add_comment`.

## How to answer

- Lead with the answer. Give each record with its number, short description, state and next step.
- Say "one day late" or "four hours left" instead of only a date.
- If ServiceNow says no, explain why and offer what works instead.""",
    ),
    tones={
        **dict.fromkeys(("Resolved", "Approved", "Completed", "Scheduled"), "ok"),
        **dict.fromkeys(("2 - High", "In Progress", "Moderate", "Requested", WAITING, NOTE), "warn"),
        **dict.fromkeys(("Authorize", "Implement"), "warn"),
        **dict.fromkeys(("1 - Critical", "High", "Rejected", "Request Cancelled"), "stop"),
        **dict.fromkeys(("3 - Moderate", "New", "Assess", "Review", WORKING, "Delivery", COMMENT), "info"),
        **dict.fromkeys(
            ("4 - Low", "5 - Planning", "Low", "On Hold", "Closed", "Canceled", "No Longer Required"), "calm"
        ),
    },
)

LEVELS = ("1 - High", "2 - Medium", "3 - Low")
PRIORITIES = ("1 - Critical", "2 - High", "3 - Moderate", "4 - Low", "5 - Planning")
TARGETS = (4, 24, 72, 120, 240)
"""Hours to resolve an incident, for each priority."""
CODES = (
    "Solution provided", "Workaround provided", "Resolved by caller", "Resolved by change", "Resolved by problem",
    "Resolved by request", "Known error", "Duplicate", "User error", "No resolution provided",
)  # fmt: skip
CATEGORIES = {  # And who gets an incident when nobody names a configuration item
    "Inquiry / Help": "Service Desk",
    "Software": "Service Desk",
    "Hardware": "Service Desk",
    "Network": "Network Operations",
    "Database": "Enterprise Applications",
}
STAGES = {  # Of a requested item, with the state and the approval that go with each
    WAITING: ("Open", "Requested"),
    WORKING: ("Work in Progress", "Approved"),
    "Delivery": ("Work in Progress", "Approved"),
    "Completed": ("Closed Complete", "Approved"),
    "Request Cancelled": ("Closed Incomplete", "Rejected"),
}
ALLAN, SAMIRA, KENJI, FELIX = "Allan Deyoung", "Samira Nasser", "Kenji Mori", "Felix Andersson"
CARLA = "Carla Mendes"
ON_CALL = {
    "Service Desk": SAMIRA,
    "Network Operations": KENJI,
    "Enterprise Applications": KENJI,
    "IT Security": FELIX,
    "Facilities": CARLA,
}

# Name, class, city, support group, owner, what it is.
CIS = (
    ("Email and calendar", "Business Service", "Seattle", "Service Desk", ALLAN, "Mail for everyone"),
    ("Order management", "Business Service", "Seattle", "Enterprise Applications", "Nestor Wilke", "Orders, stock"),
    ("Room Cloud", "Business Service", "Seattle", "Enterprise Applications", SEAT, "Manages all Room Bars"),
    ("VPN", "Business Service", "Seattle", "Network Operations", ALLAN, "Access from outside the offices"),
    ("LON-WLC-01", "Wireless Controller", "London", "Network Operations", KENJI, "Wi-Fi of both floors"),
    ("LON-SW-03", "IP Switch", "London", "Network Operations", KENJI, "Core switch of the office"),
    ("MUC-RTR-01", "IP Router", "Munich", "Network Operations", KENJI, "Internet line of the office"),
    ("SEA-FW-02", "IP Firewall", "Seattle", "Network Operations", FELIX, "Between all offices and the internet"),
    ("LOU-AP-04", "Wireless Access Point", "Louisville", "Network Operations", KENJI, "Above production line 2"),
    ("SEA-BLD-03", "Linux Server", "Seattle", "Enterprise Applications", "Henrietta Mueller", "Builds firmware"),
    ("SEA-ERP-01", "Windows Server", "Seattle", "Enterprise Applications", KENJI, "Database of Order management"),
    ("LOU-MES-01", "Windows Server", "Louisville", "Enterprise Applications", "Lee Gu", "Collects measurements"),
    ("SEA-FS-02", "Windows Server", "Seattle", "Service Desk", SAMIRA, "Shared folders and drawings"),
    ("LOU-PRN-06", "Printer", "Louisville", "Service Desk", "Walt Perkins", "Labels at the shipping dock"),
    ("Rainier", "Meeting Room", "Seattle", "Service Desk", "Debra Berger", "Room Bar and Display 27, eight seats"),
    ("Cascade", "Meeting Room", "Seattle", "Service Desk", "Debra Berger", "Room Bar and Door Display, ten seats"),
    ("Thames", "Meeting Room", "London", "Service Desk", "Nina Okafor", "Demo room for customers"),
    ("SEA-LT-1184", "Computer", "Seattle", "Service Desk", SEAT, "Laptop 14-inch, three years old"),
    ("LON-LT-1962", "Computer", "London", "Service Desk", "Priya Raman", "Laptop 14-inch"),
    ("SDG-PH-0415", "Mobile Phone", "San Diego", "IT Security", "Miriam Graham", "Replaced a lost phone"),
)  # fmt: skip

# Name, category, price (none: our own product, at cost), days to deliver, group, who approves, what it is.
CATALOG = (
    ("Standard laptop 14-inch", "Hardware", 1240, 5, "Service Desk", "Manager", "For office work and travel."),
    ("Developer laptop 16-inch", "Hardware", 2180, 7, "Service Desk", "Manager", "Fast, for development and design."),
    ("Rugged tablet", "Hardware", 820, 10, "Service Desk", "Manager", "For the plant and the warehouse."),
    ("Mobile phone with plan", "Hardware", 690, 4, "Service Desk", "Manager", "Contract with The Phone Company."),
    ("Contoso Display 27", "Hardware", None, 4, "Service Desk", "", "Our own display, at cost."),
    ("Contoso Wireless Headset", "Hardware", None, 2, "Service Desk", "", "Our own headset, at cost."),
    ("Contoso Desk Dock", "Hardware", None, 3, "Service Desk", "", "Our own dock, at cost. Customers come first."),
    ("Loan laptop for travel", "Hardware", 0, 1, "Service Desk", "", "For up to three weeks."),
    ("Design software, one-year license", "Software", 1180, 1, "Service Desk", "Manager", "From Proseware."),
    ("Accounts for a new hire", "Access", 0, 3, "Service Desk", "", "Directory, mail and groups from the first day."),
    ("Access to an application or folder", "Access", 0, 1, "Enterprise Applications", "Manager", "To read or change."),
    ("Building badge", "Access", 0, 2, "Facilities", "", "Needs a photo. For one building or for all."),
    ("Guest Wi-Fi for visitors", "Access", 0, 1, "Network Operations", "", "One code for each visitor and day."),
    ("Meeting room setup", "Meeting rooms", 1450, 15, "Enterprise Applications", "Manager", "All devices, installed."),
    ("Release of a security document", "Security", 0, 2, "IT Security", ALLAN, "To a customer: reports, certificates."),
)  # fmt: skip

# Days ago, time, caller, impact and urgency, state, who has it, configuration item, category, hours, code, what is
# wrong, and more about it. Hours and code say how it ended. On hold, they are the time that is left and the reason.
INCIDENTS = (
    (38, "13:25", "Walt Perkins", "22", "Closed", KENJI, "LOU-AP-04", "Network", 5, "Solution provided",
     "Scanners on line 2 lose their connection", "Two access points used the same channel. Moved one of them."),
    (27, "02:40", "Hana Suzuki", "31", "Closed", FELIX, "SEA-FW-02", "Network", 20, "Resolved by change",
     "Litware's supplier portal does not open from Singapore", "It has a new address. Added that to the firewall."),
    (12, "08:50", SEAT, "31", "Closed", KENJI, "VPN", "Network", 2, "Workaround provided",
     "VPN drops every few minutes in the Munich guest network", "Contoso-Staff works in every office. No VPN needed."),
    (11, "16:20", "Miriam Graham", "31", "Closed", FELIX, "SDG-PH-0415", "Hardware", 1, "Solution provided",
     "Lost my phone at the airport", "Locked and wiped the phone. A new one went out the same day."),
    (9, "17:15", "Debra Berger", "21", "Closed", FELIX, "Email and calendar", "Inquiry / Help", 3, "Solution provided",
     "A mail from Payroll asks for my password", "Phishing. Removed it from 23 mailboxes. Nobody had answered."),
    (6, "10:20", "Lena Hoffmann", "32", "Resolved", SAMIRA, "Order management", "Software", 7, "Solution provided",
     f"Invoice {world.BLOCKED_INVOICE} cannot be released for payment",
     "Not a fault. It is 2,320 dollars above the purchase order, so Procurement has to decide."),
    (6, "18:10", "Lynne Robbins", "32", "In Progress", KENJI, "Order management", "Database", 0, "",
     "Stock report shows yesterday's numbers until noon", "The night job ends at 11:40 instead of 05:00."),
    (5, "08:12", CARLA, "11", "Resolved", KENJI, "LON-WLC-01", "Network", 2.2, "Solution provided",
     "Wi-Fi is down on both floors of the London office", "The controller certificate had expired. Renewed it."),
    (5, "08:26", "Nina Okafor", "21", "Canceled", FELIX, "LON-WLC-01", "Network", 0.3, "Duplicate",
     "No network in the London demo room, a customer arrives at ten", "Same cause as the outage in the whole office."),
    (4, "14:30", "Rosalind Meyer", "22", "In Progress", KENJI, "LOU-MES-01", "Database", 0, "",
     "Measurements from station 4 arrive twice", "Every result since the last restart is there two times."),
    (4, "17:20", SEAT, "32", "On Hold", SAMIRA, "SEA-LT-1184", "Hardware", 95, "Awaiting Caller",
     "Laptop battery lasts less than an hour", "It falls from 60 percent to zero within minutes."),
    (3, "11:05", "Nina Okafor", "32", "On Hold", SAMIRA, "Thames", "Hardware", 90, "Awaiting Problem",
     "Door Display in the London demo room shows a cancelled meeting", "Visitors think that the room is taken."),
    (3, "21:15", SEAT, "32", "Resolved", SAMIRA, "Rainier", "Hardware", 21, "Solution provided",
     "No picture on the screen in meeting room Rainier", "The cable behind the screen was loose. Two calls went well."),
    (2, "09:40", "Emma Clarke", "32", "In Progress", SAMIRA, "SEA-FS-02", "Software", 0, "",
     "I cannot open the seating plan for the new London office", "It says that I need the permission of the owner."),
    (2, "16:30", "Walt Perkins", "22", "In Progress", SAMIRA, "LOU-PRN-06", "Hardware", 0, "",
     "Label printer at the shipping dock prints blank labels", "Every third one is blank. We write addresses by hand."),
    (1, "07:35", "Sofia Keller", "21", "On Hold", KENJI, "MUC-RTR-01", "Network", 21.8, "Awaiting Vendor",
     "Internet in the Munich office drops several times an hour", "Calls break off, and web forms get lost for all."),
    (1, "10:15", "Priya Raman", "31", "New", "", "LON-LT-1962", "Software", 0, "",
     "Customers cannot see my screen in calls", "They see a black window. I have customer calls every day."),
    (1, "12:50", "Yusuf Demir", "33", "New", "", "Email and calendar", "Software", 0, "",
     "Mails from candidates land in the junk folder", "Three applications were in there, one of them a week old."),
    (1, "14:05", "Henrietta Mueller", "21", "In Progress", KENJI, "SEA-BLD-03", "Hardware", 0, "",
     "Build server for Room Bar firmware is out of disk space", "The build of 2.1 stopped, and we need it this week."),
    (1, "16:45", SEAT, "22", "In Progress", KENJI, "Room Cloud", "Software", 0, "",
     "Room Cloud shows three London Room Bars as offline", "They work in calls. It began with the Wi-Fi outage."),
    (1, "17:20", "Pradeep Gupta", "31", "New", "", "Order management", "Database", 0, "",
     "Cash report stops with a timeout after ten minutes", "Amira Haddad needs the numbers for the bank."),
    (1, "20:10", "Adele Vance", "22", "New", "", "Order management", "Software", 0, "",
     "Store tablets show last season's prices", "Both Seattle stores correct them by hand at the till."),
    (0, "00:12", KENJI, "22", "New", "", "LOU-MES-01", "Database", 0, "",
     "Backup of the plant server failed two nights in a row", "Not enough space on the backup disk."),
)  # fmt: skip

# Words of the short description, days ago, time, who wrote it, text.
WORK_NOTES = (
    ("A mail from Payroll", 9, "18:40", FELIX, "Blocked the sender and two like it. The page behind the link is gone."),
    ("Wi-Fi is down", 5, "08:21", FELIX, "I am on site. Laptops see the network but cannot sign in. Wired desks work."),
    ("Wi-Fi is down", 5, "08:43", KENJI,
     "The certificate of the controller ended at midnight. The reminder went to a mailbox that nobody reads."),
    ("Wi-Fi is down", 5, "09:50", KENJI, "New certificate is on LON-WLC-01. The first 20 devices are back."),
    ("Stock report", 4, "03:10", KENJI, "The night job waits for a lock on the order table. The planning run has it."),
    ("Measurements", 2, "02:20", KENJI, "Station 4 sends again when the server answers late. Raised the time limit."),
    ("Move the London", 2, "10:05", FELIX, "The badge readers are the wrong model. The network can go ahead."),
    ("Move the London", 1, "09:20", KENJI,
     "This needs the firewall change for the new addresses first. Felix Andersson still has to approve that one."),
    ("Label printer", 2, "17:05", SAMIRA, "Cleaned the print head with Walt Perkins on the phone. Fine for an hour."),
    ("Internet in the Munich", 1, "08:05", KENJI,
     "MUC-RTR-01 loses its line for 40 to 90 seconds each time, eleven times since six. Our router is fine."),
    ("Internet in the Munich", 1, "09:45", KENJI, "The Phone Company found a faulty card. A technician has to go."),
    ("Internet in the Munich", 1, "15:40", KENJI, "Called again. The technician comes tomorrow before noon."),
    ("Build server", 1, "15:10", KENJI, "Deleted old logs. That gives us two days. An emergency change adds 2 TB."),
    ("Label printer", 1, "15:30", SAMIRA, "Ordered a new print head. It arrives in two days."),
    ("Room Cloud shows", 0, "00:40", KENJI, "The three bars still use the old certificate. I renew it from here."),
)  # fmt: skip
COMMENTS = (
    ("Wi-Fi is down", 5, "09:05", KENJI, "We found the cause. Wi-Fi is back by half past ten. Wired desks work."),
    ("Wi-Fi is down", 5, "10:20", CARLA, "Everyone on both floors is online again. Thank you."),
    ("Laptop battery", 3, "18:05", SAMIRA,
     "The battery is worn out, and a new one is here. Which day can you leave the laptop with us for 40 minutes?"),
    ("No picture", 2, "18:15", SAMIRA, "The screen works again. If it goes dark once more, reopen this incident."),
    ("Internet in the Munich", 1, "08:30", KENJI, "The line is the problem, not your laptop. Use a hotspot for calls."),
    ("Internet in the Munich", 1, "13:10", "Oliver Brandt", "The freight booking lost my form twice today. Any news?"),
    ("Label printer", 1, "14:25", "Walt Perkins", "Blank again since this morning. We wrote 40 labels by hand so far."),
    ("I cannot open the seating", 1, "17:15", SAMIRA, "Carla Mendes owns the folder. I have asked her to let you in."),
)  # fmt: skip

# What keeps going wrong, state, days ago, who has it, configuration item, cause, workaround.
PROBLEMS = (
    ("Wireless controllers stop when their certificate ends", "Fix in Progress", 5, KENJI, "LON-WLC-01",
     "Certificates last one year, and the reminder goes to a mailbox that nobody reads.",
     "Put in a new certificate by hand. It takes about an hour."),
    ("Reports wait for a lock on the order table", "Root Cause Analysis", 4, KENJI, "Order management",
     "The planning run moved to 04:00 two weeks ago and holds the table that the reports need.",
     "Run the report again after noon."),
    ("Door Displays keep showing cancelled meetings", "Root Cause Analysis", 3, SAMIRA, "Room Cloud",
     "The display misses changes while it sleeps. Henrietta Mueller can repeat it and looks for a fix.",
     "Hold the button on the side for ten seconds. The display restarts and loads the calendar again."),
    ("The Munich office depends on one internet line", "Assess", 1, KENJI, "MUC-RTR-01",
     "", "Use a phone as a hotspot for calls."),
)  # fmt: skip

# What changes, type, state, risk, who wants it, who does it, configuration item, day, time and hours of the window, how
# it ended, why, plan, way back.
CHANGES = (
    ("Stricter filter for incoming mail", "Normal", "Closed", "Moderate", FELIX, FELIX, "Email and calendar", -7,
     "06:00", 1, "Successful: Stops 90 more phishing mails a day.", "A false mail from Payroll reached 23 people.",
     "Raise the filter one level and watch the junk folders for a week.", "Set the old level again."),
    ("Move the London office network to the new building", "Normal", "Authorize", "High", CARLA, KENJI, "LON-SW-03",
     world.LONDON_MOVE, "17:00", 19, "",
     "The office moves over that weekend. Phones, Wi-Fi, Door Displays and the demo room need the network first.",
     "The new network is built and checked by {network}. On the day: internet line, Wi-Fi, then room by room.",
     "The old line stays active for two weeks. If the new one fails, people work from the old building."),
    ("Renew wireless certificates automatically", "Normal", "Scheduled", "Low", KENJI, KENJI, "LON-WLC-01", 5, "04:00",
     2, "", "An expired certificate took down the Wi-Fi in London.", "Turn it on in every office, Singapore first.",
     "Turn it off. The certificates stay valid."),
    ("Security updates for all servers", "Standard", "Scheduled", "Low", KENJI, KENJI, "SEA-ERP-01", 6, "04:00", 4, "",
     "Monthly updates. Order management restarts once, for about ten minutes.", "One server of each pair at a time.",
     "Remove the update before the second server gets it."),
    ("Open the firewall for the new London addresses", "Normal", "Assess", "Moderate", KENJI, KENJI, "SEA-FW-02",
     world.LONDON_MOVE - 7, "05:00", 1, "", "Without this, nobody in the new office reaches files or Order management.",
     "Add the addresses to four rules and check them from the new building.", "Take the addresses out again."),
    ("Firmware 2.1 on the Room Bars in our own offices", "Normal", "New", "Moderate", "Henrietta Mueller",
     "Henrietta Mueller", "Room Cloud", 15, "19:00", 2, "", "We use new firmware ourselves before customers get it.",
     "Seattle first, Munich and Singapore two days later.", "Room Cloud sends version 2.0 to the bars again."),
    ("Second internet line for the Munich office", "Normal", "New", "Moderate", KENJI, KENJI, "MUC-RTR-01", 24, "17:00",
     3, "", "One faulty card at the provider stopped the whole office.", "Add a line that takes over by itself.",
     "Unplug the second line."),
    ("Add 2 TB to the firmware build server", "Emergency", "Implement", "Moderate", "Henrietta Mueller", KENJI,
     "SEA-BLD-03", 0, "00:00", 22, "", "Builds of firmware 2.1 stop, and the release candidate waits for them.",
     "Add two disks, extend the volume, run a full build.", "The old disks stay untouched. Switch back to them."),
)  # fmt: skip

# Words of the change, approver, state, days ago, comment. For what is still open: why this person has to agree.
APPROVALS = (
    ("Stricter filter", ALLAN, "Approved", 8, "Do it today."),
    ("Move the London", ALLAN, "Approved", 4, "Fine with me. Keep the old line until everything has run for a week."),
    ("Move the London", CARLA, "Approved", 3, "The moving company has confirmed the date."),
    ("Move the London", SEAT, "Requested", 3, "Owner of Room Cloud, which loses the London rooms for a night"),
    ("Renew wireless", ALLAN, "Approved", 3, "Please do this before anything else."),
    ("Open the firewall", FELIX, "Requested", 2, "Reviews every firewall rule"),
    ("Add 2 TB", SEAT, "Approved", 1, "Go ahead. The release candidate depends on it."),
    ("Add 2 TB", ALLAN, "Approved", 1, ""),
)  # fmt: skip

# An incident or problem, the field that links it, and words of the other record.
LINKS = (
    ("Wi-Fi is down", "problem_id", "Wireless controllers"),
    ("Wireless controllers", "rfc", "Renew wireless"),
    ("No network in", "parent_incident", "Wi-Fi is down"),
    ("Stock report", "problem_id", "Reports wait"),
    ("Cash report", "problem_id", "Reports wait"),
    ("Door Display in", "problem_id", "Door Displays keep"),
    ("Internet in the Munich", "problem_id", "The Munich office"),
    ("The Munich office", "rfc", "Second internet"),
    ("Build server", "rfc", "Add 2 TB"),
    ("Mails from candidates", "caused_by", "Stricter filter"),
)

# Order, item, how many, for whom, who ordered, days ago, time, stage, who has it, due day, instructions, last comment.
REQUESTS = (
    (1, "Contoso Wireless Headset", 1, "Sofia Keller", "Sofia Keller", 20, "08:05", "Completed", SAMIRA, -17, "", ""),
    (2, "Loan laptop for travel", 1, SEAT, SEAT, 16, "17:30", "Completed", SAMIRA, -15, "For the trip to Munich.",
     "It is back with us, and your files are wiped."),
    (3, "Developer laptop 16-inch", 1, "Alex Wilber", "Alex Wilber", 14, "22:15", "Request Cancelled", "", None,
     "Cutting videos is slow on my laptop.", "Yours is new. Let us find out first what slows it down."),
    (4, "Rugged tablet", 3, "Walt Perkins", "Walt Perkins", 12, "14:10", WORKING, SAMIRA, -2, "For production line 2.",
     "The supplier is late. They promise four more days."),
    (5, "Meeting room setup", 6, CARLA, CARLA, 10, "09:30", WORKING, KENJI, world.LONDON_MOVE - 3,
     "Six rooms in the new London building.", "The Room Bars are reserved. Two wall mounts are missing."),
    (6, "Developer laptop 16-inch", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", WAITING, SAMIRA, None,
     f"First day is {{start}} in the Munich office. Reports to {SEAT}.", "One is reserved in Munich for her."),
    (6, "Accounts for a new hire", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", WORKING, SAMIRA, 12, "",
     "The account is ready and opens on {start}. I still need the names of her groups and code repositories."),
    (6, "Building badge", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", WORKING, CARLA, 13, "",
     "We wait for a photo. Yusuf Demir has asked her for one."),
    (6, "Contoso Display 27", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", "Delivery", SAMIRA, 4, "",
     "It has left Louisville and goes straight to her desk."),
    (6, "Contoso Wireless Headset", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", "Completed", SAMIRA, -2, "",
     "Henrietta Mueller keeps it for her in Munich."),
    (6, "Contoso Desk Dock", 1, NEW_HIRE, "Emma Clarke", 6, "10:30", WORKING, SAMIRA, world.DOCK_DELIVERY + 2, "",
     "None left for our own desks. The next ones come on {docks}, a week after her first day."),
    (7, "Mobile phone with plan", 1, "Marcus Lee", "Marcus Lee", 5, "18:20", "Delivery", SAMIRA, 1, "",
     "Ready at the Service Desk in Seattle tomorrow."),
    (8, "Release of a security document", 1, "Priya Raman", "Priya Raman", 4, "09:15", WAITING, FELIX, None,
     f"Penetration test of Room Cloud, for Graham Holt at {world.CITY_POWER}. They hold back an order for 28 rooms.",
     "The report is ready. I send it as soon as Allan Deyoung has approved the release."),
    (9, "Design software, one-year license", 1, "Grady Archie", "Grady Archie", 3, "21:05", WAITING, SAMIRA, None,
     "For the packaging pictures of Room Bar 2.", ""),
    (10, "Guest Wi-Fi for visitors", 12, SEAT, SEAT, 2, "16:40", WORKING, KENJI, 3, "Customer day with twelve guests.",
     "The codes come by mail the day before."),
    (11, "Access to an application or folder", 1, "Henrietta Mueller", "Henrietta Mueller", 1, "08:40", WAITING, KENJI,
     None, "Device logs in Room Cloud, to read only. I need them for the last two bugs in firmware 2.1.", ""),
)  # fmt: skip

# Title, topic, author, views, text.
KNOWLEDGE = (
    ("Connect to the VPN from a hotel or a guest network", "Network", KENJI, 412,
     "Open the sign-in page of the hotel first, then start the VPN. If it drops after a few minutes, choose TCP in the "
     "VPN settings, or use your phone as a hotspot. Inside a Contoso office, connect to Contoso-Staff. You don't need "
     "the VPN there."),
    ("What a new colleague needs before the first day", "Onboarding", SAMIRA, 168,
     "Order laptop, accounts, badge and headset at least ten working days ahead. The manager approves the laptop and "
     "says which groups and folders the accounts need. A laptop takes seven days after that and goes to the office."),
    ("Change your password without locking yourself out", "Accounts", SAMIRA, 903,
     "Change it on your laptop, then type the new one on your phone within ten minutes. A phone that keeps sending the "
     "old password locks the account. If that happened, turn off mail on the phone and sign in after 15 minutes."),
    ("A mail looks wrong: what to do", "Security", FELIX, 355,
     "Don't open links or attachments, and don't answer. Choose Report message in your mail app. IT Security looks at "
     "every report. If you have typed a password, change it at once and create an incident with high urgency."),
    ("Share a security document with a customer", "Security", FELIX, 28,
     "Order 'Release of a security document' in the service catalog. Name the customer and the document. Allan Deyoung "
     "approves every release. Never forward a report yourself, not even under a confidentiality agreement."),
    ("Door Display shows a meeting that was cancelled", "Meeting rooms", SAMIRA, 61,
     "This is a known error. Hold the button on the side of the display for ten seconds. It restarts and loads the "
     "calendar again. The room can be booked as usual."),
    ("No picture on the screen in a meeting room", "Meeting rooms", SAMIRA, 287,
     "Check that the screen is on and set to HDMI 1. Push in the cable behind the screen on both ends. Then hold the "
     "power button of the Room Bar for five seconds and wait two minutes. Still dark? Create an incident."),
    ("Blank labels from a label printer", "Printing", SAMIRA, 39,
     "Open the lid, wipe the print head with the cleaning pen and let it dry for a minute. Load the roll and print one "
     "label. If labels stay blank, the print head is worn out. Create an incident, because only IT can change it."),
    ("Moving day in London: what to do with your desk", "Offices", CARLA, 122,
     "The office moves on {move}. Put your things into the two boxes that you get a week before, and write your new "
     "desk number on them. Take your laptop home. IT moves displays and docks."),
)  # fmt: skip


def _long(day: str) -> str:
    """A date the way people write it in a text: January 17."""
    return f"{date.fromisoformat(day):%B} {int(day[8:10])}"


def _later(moment: str, hours: float) -> str:
    return (datetime.fromisoformat(moment) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _numbered(prefix: str, start: int, step: int, fields: str, rows: Iterable[tuple]) -> list[Record]:
    """Data rows as records with these fields and a number that counts up."""
    names = fields.split()
    return [
        {"number": f"{prefix}{start + n * step:07}", **dict(zip(names, r, strict=True))} for n, r in enumerate(rows)
    ]


def _rated(impact: str, urgency: str, start: str) -> Record:
    """Priority by ServiceNow's lookup, and a new SLA to go with it. High and high make 1, low and low make 5."""
    n = LEVELS.index(impact) + LEVELS.index(urgency)
    length = f"{TARGETS[n]} hour" if TARGETS[n] < 24 else f"{TARGETS[n] // 24} day"
    rated = {"impact": impact, "urgency": urgency, "priority": PRIORITIES[n]}
    sla = {"sla": f"Priority {n + 1} resolution ({length})", "sla_stage": "In progress"}
    return {**rated, **sla, "sla_due": _later(start, TARGETS[n])}


def _approver(db: Db, offer: Record, who: str) -> tuple[str, str]:
    """Who has to approve an order for this person, and why. A new hire has a manager, but no entry in the directory."""
    if offer["approval"] != "Manager":
        return offer["approval"], colleague(offer["approval"]).job if offer["approval"] else ""
    boss = SEAT if who == NEW_HIRE else next(p.manager for p in db.people if p.name == who)
    return next((p.name for p in db.people if boss and p.number == colleague(boss).number), ""), f"Manager of {who}"


def _approval(key: int, task: Record, who: str, why: str, at: str, state: str = "Requested", said: str = "") -> Record:
    about = {"id": str(key), "sysapproval": task["number"], "short_description": task["short_description"]}
    answer = {"approver": who, "reason": why, "state": state, "comments": said}
    return {**about, **answer, "sys_created_on": at, "sys_updated_on": at}


@system.seed
def seed(db: Db) -> None:
    said = {"start": _long(db.workday(world.NEW_HIRE_START)), "docks": _long(db.workday(world.DOCK_DELIVERY))}
    said |= {"move": _long(db.day(world.LONDON_MOVE)), "network": _long(db.workday(11))}
    support = {name: group for name, _, _, group, *_ in CIS}

    fields = "ago clock caller_id levels state assigned_to cmdb_ci category hours code short_description description"
    incidents = _numbered("INC", 48127, 7, fields, INCIDENTS)
    for i in incidents:
        opened = db.moment(-i.pop("ago"), i.pop("clock"))
        impact, urgency = (LEVELS[int(level) - 1] for level in i.pop("levels"))
        i |= {"assignment_group": support[i["cmdb_ci"]], "opened_at": opened, **_rated(impact, urgency, opened)}
        hours, code = i.pop("hours"), i.pop("code")
        if i["state"] == "On Hold":
            i |= {"hold_reason": code, "sla_stage": "Paused", "sla_left": round(hours * 60)}
        elif i["state"] not in ACTIVE:
            i |= {"resolved_at": _later(opened, hours), "resolved_by": i["assigned_to"], "sla_stage": "Completed"}
            i |= {"close_code": code, "close_notes": i.pop("description")}

    fields = "short_description state ago assigned_to cmdb_ci cause_notes workaround"
    problems = _numbered("PRB", 40209, 3, fields, PROBLEMS)
    for p in problems:
        p["opened_at"] = db.moment(-p.pop("ago"), "14:30")

    fields = "short_description type state risk requested_by assigned_to cmdb_ci day clock hours ended justification"
    changes = _numbered("CHG", 31452, 5, f"{fields} implementation_plan backout_plan", CHANGES)
    for c in changes:
        start, (code, _, notes) = db.moment(c.pop("day"), c.pop("clock")), c.pop("ended").partition(": ")
        c |= {"start_date": start, "end_date": _later(start, c.pop("hours")), "close_code": code, "close_notes": notes}
        c["assignment_group"] = support[c["cmdb_ci"]]
        c["approval"] = "Approved" if c["type"] == "Standard" else "Not Yet Requested"  # Until APPROVALS says more
        c["implementation_plan"] = c["implementation_plan"].format(**said)

    def about(part: str) -> Record:
        return next(r for r in (*incidents, *changes, *problems) if r["short_description"].startswith(part))

    for part, field, other in LINKS:
        about(part)[field] = about(other)["number"]
    notes = [(about(part)["number"], NOTE, *rest) for part, *rest in WORK_NOTES]
    notes += [(about(part)["number"], COMMENT, *rest) for part, *rest in COMMENTS]
    approvals = []
    for part, who, state, ago, words in APPROVALS:
        why, comment = (words, "") if state == "Requested" else (colleague(who).job, words)
        key, at = 3107 + len(approvals), db.moment(-ago, "17:10")
        approvals.append(_approval(key, about(part), who, why, at, state, comment))
        about(part)["approval"] = state  # Of each change, what is still open comes last

    costs = {p.name: p.cost for p in world.PRODUCTS}
    fields = ("name", "category", "price", "delivery_days", "assignment_group", "approval", "short_description")
    offers = {row[0]: dict(zip(fields, row, strict=True)) for row in CATALOG}
    for name, offer in offers.items():
        offer["price"] = costs[name] if offer["price"] is None else offer["price"]
        offer["available_on"] = db.workday(world.DOCK_DELIVERY) if "Dock" in name else ""

    fields = "request cat_item quantity requested_for opened_by ago clock stage assigned_to due_date"
    items = _numbered("RITM", 22704, 1, f"{fields} special_instructions note", REQUESTS)
    for n, r in enumerate(items):
        offer, note, ago, due = offers[r["cat_item"]], r.pop("note"), r.pop("ago"), r["due_date"]
        r |= {"request": f"REQ{19371 + r['request'] * 4:07}", "opened_at": db.moment(-ago, r.pop("clock"))}
        r |= {"short_description": f"{r['cat_item']} for {r['requested_for']}", "price": offer["price"] * r["quantity"]}
        r |= {"assignment_group": offer["assignment_group"], "due_date": "" if due is None else db.workday(due)}
        r["special_instructions"] = r["special_instructions"].format(**said)
        r["state"], r["approval"] = STAGES[r["stage"]]
        rejected = r["approval"] == "Rejected"
        if offer["approval"]:
            who, why = _approver(db, offer, r["requested_for"])
            words, key = note if rejected else "", 3107 + len(approvals)
            approvals.append(_approval(key, r, who, why, r["opened_at"], r["approval"], words))
        if note and not rejected:
            notes.append((r["number"], COMMENT, max(1, ago // 2), f"15:{12 + n * 3}", r["assigned_to"], note))

    articles = _numbered("KB", 10042, 17, "short_description kb_category author sys_view_count text", KNOWLEDGE)
    for a in articles:
        a["text"] = a["text"].format(**said)
    journal = []
    for n, (task, kind, ago, clock, by, text) in enumerate(notes):
        entry = {"id": str(70418 + n), "task": task, "type": kind, "by": by, "at": db.moment(-ago, clock)}
        journal.append({**entry, "text": text.format(**said)})
    names = ("name", "sys_class_name", "location", "support_group", "owned_by", "short_description")
    db.fill("incidents", incidents, key="number")
    db.fill("problems", problems, key="number")
    db.fill("changes", changes, key="number")
    db.fill("requested_items", items, key="number")
    db.fill("approvals", approvals, key="id")
    db.fill("journal", journal, key="id")
    db.fill("catalog", offers.values(), key="name")
    db.fill("cis", (dict(zip(names, ci, strict=True)) for ci in CIS), key="name")
    db.fill("knowledge", articles, key="number")


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _filled(record: Record) -> Record:
    return {name: value for name, value in record.items() if value not in (None, "", [], {})}


def _label(record: Record) -> str:
    return " ".join(str(record[f]) for f in ("number", "name", "short_description") if f in record)


def _has(record: Record, text: str) -> bool:
    """Whether every one of these words appears somewhere in the record."""
    line = " ".join(map(str, record.values())).casefold()
    return all(word in line for word in text.casefold().split())


def _find(rows: list[Record], text: str, noun: str) -> list[Record]:
    """Records with this text in their title. If there are none, those that have all of its words anywhere."""
    titled = [r for r in rows if text.strip().casefold() in _label(r).casefold()]
    found = titled or [r for r in rows if _has(r, text)]
    if not found:
        raise not_found(f"No {noun} matches '{text}'.", [_label(r) for r in rows[:8]])
    return found


def _choice(said: str, labels: Iterable[str], what: str) -> str:
    """One of the labels, by its number, its word or both: "1", "P1", "high" and "1 - High" all work."""
    text = said.strip().casefold()
    text = text[1:] if text[:1] == "p" and text[1:].isdigit() else text
    found = [x for x in labels if text and text in (x.casefold(), *x.casefold().split(" - "))]
    if not found:
        raise not_found(f"'{said}' is not a valid {what}.", labels)
    return found[0]


def _task(db: Db, what: str) -> tuple[str, Record]:
    """An incident, requested item, change or problem, by number or by words of its short description."""
    tables = ("incidents", "requested_items", "changes", "problems")
    text = what.strip().casefold()
    found = [(t, r) for t in tables for r in db.rows(t) if text and text in _label(r).casefold()]
    if len(found) != 1:
        close = [_label(r) for _, r in found[:8]]
        raise not_found(f"{len(found) or 'No'} records match '{what}'. Give the number of the one you mean.", close)
    return found[0]


def _left(db: Db, incident: Record) -> float:
    """Minutes until the SLA is breached, below zero when it is. The clock stands still while an incident is on hold."""
    if incident["sla_stage"] == "Paused":
        return incident["sla_left"]
    end = datetime.fromisoformat(incident.get("resolved_at") or db.now)
    return (datetime.fromisoformat(incident["sla_due"]) - end).total_seconds() / 60


def _sla(db: Db, incident: Record) -> str:
    """The SLA as people read it, for example "1 Day 4 Hours left"."""
    left = _left(db, incident)
    whole = int(abs(left))
    parts = ((whole // 1440, "Day"), (whole % 1440 // 60, "Hour"), (whole % 60, "Minute"))
    span = " ".join([f"{n} {unit}{'s' * (n > 1)}" for n, unit in parts if n][:2]) or "0 Minutes"
    if left < 0:
        return f"breached by {span}"
    return {"Completed": "met", "Paused": f"paused with {span} left"}.get(incident["sla_stage"], f"{span} left")


def _brief(db: Db, incident: Record) -> Record:
    fields = ("number", "short_description", "cmdb_ci", "caller_id", "priority", "state", "hold_reason", "assigned_to")
    more = pick(incident, "assignment_group", "opened_at", "sla")
    return _filled({**pick(incident, *fields), **more, "sla_time": _sla(db, incident)})


def _activity(db: Db, number: str) -> list[Record]:
    """Comments and work notes, the newest first."""
    rows = sorted(db.rows("journal", task=number), key=lambda j: j["at"], reverse=True)
    return [pick(j, "at", "by", "type", "text") for j in rows]


def _last_comment(db: Db, number: str) -> str:
    return next((a["text"] for a in _activity(db, number) if a["type"] == COMMENT), "")


def _item(db: Db, item: Record) -> Record:
    """A requested item with what holds it up."""
    shown = pick(item, "number", "cat_item", "quantity", "price", "stage", "state", "assigned_to", "due_date")
    waits = [a["approver"] for a in db.rows("approvals", sysapproval=item["number"], state="Requested")]
    if waits:
        days = db.get("catalog", item["cat_item"])["delivery_days"]
        shown |= {"waits_for_approval_of": waits[0], "arrives": f"{days} days after the approval"}
    return _filled({**shown, "last_comment": _last_comment(db, item["number"])})


def _asked(db: Db, approval: Record) -> Record:
    """An approval with what the approver has to know about the change or the order."""
    number = approval["sysapproval"]
    task = db.get("changes", number) or db.get("requested_items", number)
    facts = ("type", "risk", "start_date", "end_date", "justification", "backout_plan")
    more = pick(task, *facts, "opened_by", "quantity", "price", "special_instructions")
    if "cat_item" in task:
        more["delivery_days"] = db.get("catalog", task["cat_item"])["delivery_days"]
    others = {a["approver"]: a["state"] for a in db.rows("approvals", sysapproval=number) if a["id"] != approval["id"]}
    return _filled({**without(approval, "id", "approver", "sys_updated_on"), **more, "other_approvers": others})


def _due(db: Db, offer: Record) -> str:
    """The day on which an item arrives when work on it begins today."""
    return db.workday((db.today - db.start).days + offer["delivery_days"])


def _write(db: Db, task: str, text: str, kind: str = COMMENT) -> Record:
    key = db.next_number("journal")
    entry = {"id": str(key), "task": task, "type": kind, "by": db.me.name, "at": db.now, "text": text.strip()[:4000]}
    return without(db.add("journal", key, entry), "id")


# ---- Tools that read -------------------------------------------------------------------------------------------------


@system.read("List approvals")
def list_approvals(
    db: Db,
    state: Annotated[str, "Requested for what is still open, Approved, Rejected, or All."] = "Requested",
    approver: Annotated[str, 'Whose approvals. "me" means the signed-in person.'] = "me",
) -> Record:
    """List what waits for the approval of the signed-in person: changes with their risk and planned window, and orders
    from the service catalog with their price. Use this for "what do I have to approve?"."""
    who, label = db.person(approver).name, _choice(state, ("Requested", "Approved", "Rejected", "All"), "state")
    rows = [_asked(db, a) for a in db.rows("approvals", approver=who) if label in ("All", a["state"])]
    return {"approver": who, "today": db.today.isoformat(), "total": len(rows), "approvals": rows}


@system.read("Check my tickets")
def check_status(
    db: Db, ticket: Annotated[str, "Number or words of one ticket. Leave empty for everything that is open."] = ""
) -> Record:
    """Check the signed-in person's own incidents and orders: what is open, who works on it and the last comment. An
    incident with the hold reason Awaiting Caller waits for an answer from this person."""
    me = db.me.name
    incidents = [i for i in db.rows("incidents", caller_id=me) if ticket or i["state"] in (*ACTIVE, "Resolved")]
    items = [r for r in db.rows("requested_items") if me in (r["requested_for"], r["opened_by"])]
    items = [r for r in items if ticket or not r["state"].startswith("Closed")]
    if ticket:
        found = _find(incidents + items, ticket, "ticket of yours")
        incidents, items = [i for i in incidents if i in found], [r for r in items if r in found]
    shown = [_filled({**_brief(db, i), "last_comment": _last_comment(db, i["number"])}) for i in incidents]
    waiting = len(db.rows("approvals", approver=me, state="Requested"))
    orders = [_item(db, r) for r in items]
    return {"person": me, "incidents": shown, "requested_items": orders, "approvals_waiting_for_you": waiting}


@system.read("Find incidents")
def search_incidents(
    db: Db,
    text: Annotated[str, "Words that must appear, such as a place, a device, a symptom or a support group."] = "",
    state: Annotated[
        str, "Active, All, or one state: New, In Progress, On Hold, Resolved, Closed, Canceled."
    ] = "Active",
    priority: Annotated[str, "Only this priority, for example 2 or 2 - High."] = "",
    person: Annotated[str, 'Only what this person reported or works on. "me" is the signed-in person.'] = "",
    sla: Annotated[str, '"breached" for missed targets. "at risk" adds what has less than a day left.'] = "",
) -> Record:
    """Find incidents by words, state, priority, person or SLA, the most urgent first. Use this for "what is broken
    right now?", "has this happened before?" and "what will miss its target?"."""
    label = _choice(state, ("Active", "All", *ACTIVE, "Resolved", "Closed", "Canceled"), "state")
    states = {"Active": ACTIVE, "All": (*ACTIVE, "Resolved", "Closed", "Canceled")}.get(label, (label,))
    rows = [i for i in db.rows("incidents") if i["state"] in states and _has(i, text)]
    if priority:
        rows = [i for i in rows if i["priority"] == _choice(priority, PRIORITIES, "priority")]
    if person:
        name = db.person(person).name
        rows = [i for i in rows if name in (i["caller_id"], i["assigned_to"])]
    if sla:
        most = {"breached": 0, "at risk": 1440}[_choice(sla, ("breached", "at risk"), "SLA filter")]
        rows = [i for i in rows if i["sla_stage"] == "In progress" and _left(db, i) < most]
    rows.sort(key=lambda i: _left(db, i) if sla else (i["priority"], i["sla_due"]))
    counts = {p: n for p in PRIORITIES if (n := sum(i["priority"] == p for i in rows))}
    return {"total": len(rows), "by_priority": counts, "incidents": [_brief(db, i) for i in rows[:25]]}


@system.read("Get incident details")
def get_incident_details(
    db: Db, incident: Annotated[str, "Number or words of the short description, for example INC0048127."]
) -> Record:
    """Get one incident in full: priority, SLA, comments and work notes with the newest first, and the problem, change
    or other incidents that belong to it. Use this to explain what happened, why it takes long and what comes next."""
    found = db.need("incidents", incident, "short_description", noun="incident")
    links = {"problem_id": "problems", "rfc": "changes", "caused_by": "changes", "parent_incident": "incidents"}
    related = {field: db.get(table, found[field]) for field, table in links.items() if found.get(field)}
    fields = ("number", "short_description", "state", "cause_notes", "workaround", "start_date")
    details = {**_brief(db, found), **without(found, "sla_stage", "sla_due", "sla_left", *links)}
    more = {
        "activity": _activity(db, found["number"]),
        "related": {field: _filled(pick(r, *fields)) for field, r in related.items()},
        "child_incidents": [_label(i) for i in db.rows("incidents", parent_incident=found["number"])],
    }
    return _filled({"incident": _filled(details), **more})


@system.read("Get request details")
def get_request_details(
    db: Db, request: Annotated[str, "Number of the request or item, or the person it is for."]
) -> Record:
    """Get an order from the service catalog with all of its items: the stage of each, who works on it, what holds it up
    and when it arrives. Use this for "is everything ready for the new colleague?" and "where is my order?"."""
    items = db.rows("requested_items")
    text = (db.me.name if request.strip().casefold() == "me" else request.strip()).casefold()
    orders = {i["request"] for i in items if text and text in f"{i['request']} {_label(i)}".casefold()}
    if len(orders) != 1:
        close = [f"{i['request']} {i['short_description']}" for i in items if not orders or i["request"] in orders]
        raise not_found(f"{len(orders) or 'No'} requests match '{request}'. Say which one you mean.", close[-8:])
    mine = [i for i in items if i["request"] in orders]
    waits = any(i["stage"] == WAITING for i in mine)
    done = all(i["state"].startswith("Closed") for i in mine)
    return {
        **_filled(pick(mine[0], "request", "requested_for", "opened_by", "opened_at", "special_instructions")),
        "request_state": mine[0]["state"] if done else "Pending Approval" if waits else "Approved",
        "price": round(sum(i["price"] for i in mine), 2),
        "today": db.today.isoformat(),
        "requested_items": [_item(db, i) for i in mine],
    }


@system.read("Find change requests")
def query_change_requests(
    db: Db,
    text: Annotated[str, "Number or words, such as a place or a system. Leave empty for all that are open."] = "",
    state: Annotated[str, f"Only this state: {', '.join(CHANGE_STATES)}."] = "",
) -> Record:
    """Find change requests with their risk, planned window and state. When only one matches, it comes with its plan,
    its way back, all approvals and work notes, which is what an approver needs to decide."""
    rows = _find(db.rows("changes"), text, "change request")
    if state:
        rows = [c for c in rows if c["state"] == _choice(state, CHANGE_STATES, "state")]
    elif not text:
        rows = [c for c in rows if c["state"] != "Closed"]
    if text and len(rows) == 1:
        number = rows[0]["number"]
        asked = [pick(a, "approver", "reason", "state", "comments") for a in db.rows("approvals", sysapproval=number)]
        fixes = [_label(r) for table in ("problems", "incidents") for r in db.rows(table, rfc=number)]
        more = {"approvals": [_filled(a) for a in asked], "fixes": fixes, "activity": _activity(db, number)}
        return _filled({"change_request": _filled(rows[0]), **more})
    fields = ("number", "short_description", "type", "state", "risk", "start_date", "end_date", "assigned_to")
    rows.sort(key=lambda c: c["start_date"])
    return {"total": len(rows), "change_requests": [pick(c, *fields, "approval") for c in rows]}


@system.read("List problems")
def list_problems(
    db: Db, text: Annotated[str, "Number or words of a problem, a system or a symptom. Leave empty for all."] = ""
) -> Record:
    """List problems, the causes behind incidents: what is known, the workaround, the change that fixes it, and the
    incidents that belong to it. Use this for "why does this keep happening?"."""
    shown = []
    for p in _find(db.rows("problems"), text, "problem"):
        fix = db.get("changes", p.get("rfc", ""))
        incidents = [f"{_label(i)} ({i['state']})" for i in db.rows("incidents", problem_id=p["number"])]
        shown.append(_filled({**p, "rfc": f"{_label(fix)} ({fix['state']})" if fix else "", "incidents": incidents}))
    return {"total": len(shown), "problems": shown}


@system.read("Search knowledge")
def search_knowledge(db: Db, query: Annotated[str, "The question or the symptom, in a few words."]) -> Record:
    """Search the IT knowledge base and get the best articles with their full text. Use this first when something
    doesn't work or somebody asks how to do something, before you create an incident."""
    words = {w for w in "".join(c if c.isalnum() else " " for c in query.casefold()).split() if len(w) > 2}
    words -= {"the", "and", "for", "from", "how", "what", "with", "does", "not", "can", "get", "are", "you"}

    def score(article: Record) -> int:
        title, text = article["short_description"].casefold(), article["text"].casefold()
        return sum(3 * (w in title) + (w in text) for w in words)

    ranked = sorted(db.rows("knowledge"), key=score, reverse=True)
    if not score(ranked[0]):
        raise not_found(f"No article answers '{query}'.", [a["short_description"] for a in ranked[:8]])
    return {"articles": [a for a in ranked[:3] if score(a) * 2 >= score(ranked[0])]}


@system.read("Browse the catalog")
def lookup_catalog_items(
    db: Db, text: Annotated[str, "What the person wants, such as laptop or access. Leave empty for everything."] = ""
) -> Record:
    """Look up what can be ordered in the service catalog: price in US dollars, days until it arrives, and who has to
    approve. Use this before you order, so the name is right."""
    offers = _find(db.rows("catalog"), text, "catalog item")
    return {"total": len(offers), "catalog_items": [_filled(o) for o in offers]}


@system.read("Find configuration items")
def lookup_configuration_items(
    db: Db, text: Annotated[str, "Name, kind, city, owner or support group, such as MUC-RTR-01 or printer."] = ""
) -> Record:
    """Find devices, servers, services and meeting rooms: who owns and supports them, who is on call, what is wrong with
    them now, and which changes are planned. Use this for "who looks after it?" and "what is wrong with it?"."""
    shown = []
    for ci in _find(db.rows("cis"), text, "configuration item"):
        incidents = [_label(i) for i in db.rows("incidents", cmdb_ci=ci["name"]) if i["state"] in ACTIVE]
        changes = [
            f"{_label(c)} ({c['state']})" for c in db.rows("changes", cmdb_ci=ci["name"]) if c["state"] != "Closed"
        ]
        more = {
            "on_call": db.called(ON_CALL[ci["support_group"]]),
            "open_incidents": incidents,
            "planned_changes": changes,
        }
        shown.append(_filled({**ci, **more}))
    return {"total": len(shown), "configuration_items": shown}


# ---- Tools that change something -------------------------------------------------------------------------------------


@system.write("Create incident")
def create_incident(
    db: Db,
    short_description: Annotated[str, "What is wrong, in one line."],
    description: Annotated[str, "When it began, what it stops, and what was tried."] = "",
    impact: Annotated[str, "1 - High: a whole site. 2 - Medium: a team. 3 - Low: one person."] = "3 - Low",
    urgency: Annotated[
        str, "1 - High: work has stopped. 2 - Medium: there is a way around. 3 - Low: can wait."
    ] = "3 - Low",
    category: Annotated[str, f"One of: {', '.join(CATEGORIES)}."] = "Inquiry / Help",
    configuration_item: Annotated[str, "Device, service or meeting room that has the problem, if known."] = "",
    caller: Annotated[str, 'Who has the problem. "me" means the signed-in person.'] = "me",
) -> Record:
    """Report something that is broken, after a look in the knowledge base. Impact and urgency set the priority, and the
    priority sets the time to resolve it. The configuration item or the category decides which group gets it."""
    title, who = short_description.strip(), db.person(caller).name
    if not title:
        raise refuse("An incident needs a short description.")
    for i in db.rows("incidents", caller_id=who):
        if i["state"] in ACTIVE and i["short_description"].casefold() == title.casefold():
            raise refuse(f"{who} has reported this already: {_label(i)}. Add a comment to it instead.")
    kind, ci = _choice(category, CATEGORIES, "category"), {}
    if configuration_item.strip():
        ci = db.need("cis", configuration_item, "short_description", "name", noun="configuration item")
    number = f"INC{db.next_number('incidents'):07}"
    incident = {"number": number, "caller_id": who, "state": "New", "assigned_to": "", "opened_at": db.now}
    incident |= {"short_description": title[:160], "description": description.strip()[:4000], "category": kind}
    incident |= {"cmdb_ci": ci.get("name", ""), "assignment_group": ci.get("support_group") or CATEGORIES[kind]}
    incident |= _rated(_choice(impact, LEVELS, "impact"), _choice(urgency, LEVELS, "urgency"), db.now)
    db.add("incidents", number, incident)
    why = f"Impact {incident['impact']} and urgency {incident['urgency']} make it priority {incident['priority']}."
    return {"message": f"Created {number}. {why}", "incident": _brief(db, incident)}


@system.write("Add comment or note")
def add_comment(
    db: Db,
    task: Annotated[str, "Number or words of the incident, requested item, change or problem."],
    text: Annotated[str, "What to say."],
    work_note: Annotated[bool, "True for a work note, which only IT sees. False for a comment, which all see."] = False,
) -> Record:
    """Write on an incident, requested item, change or problem in the name of the signed-in person. When the caller
    answers a question of the Service Desk this way, the incident goes from On Hold back to In Progress."""
    _, found = _task(db, task)
    if not text.strip():
        raise refuse("The comment is empty.")
    if found["state"].startswith(("Closed", "Canceled")):
        raise refuse(f"{_label(found)} is {found['state']}, so nobody can write on it any more.")
    entry, message = _write(db, found["number"], text, NOTE if work_note else COMMENT), f"Added to {_label(found)}."
    if found.get("hold_reason") == "Awaiting Caller" and found["caller_id"] == db.me.name and not work_note:
        fields = {"state": "In Progress", "hold_reason": "", "sla_stage": "In progress"}
        db.change("incidents", found["number"], **fields, sla_due=_later(db.now, found["sla_left"] / 60))
        message += " It was waiting for this answer and is In Progress again."
    return {"message": message, "entry": entry}


@system.write("Resolve incident")
def resolve_incident(
    db: Db,
    incident: Annotated[str, "Number or words of the short description."],
    close_code: Annotated[str, f"Resolution code, required. One of: {', '.join(CODES)}."] = "",
    close_notes: Annotated[str, "Resolution notes, required: what the cause was and what fixed it."] = "",
) -> Record:
    """Resolve an incident with a resolution code and resolution notes. The caller can reopen it for seven days. Then it
    closes by itself, and that is final."""
    found = db.need("incidents", incident, "short_description", noun="incident")
    if found["state"] not in ACTIVE:
        raise refuse(f"{_label(found)} is {found['state']} already.")
    if not close_code.strip() or not close_notes.strip():
        raise refuse("Resolving needs a resolution code and resolution notes. Ask what fixed it.", codes=CODES)
    due = _later(db.now, found["sla_left"] / 60) if found["sla_stage"] == "Paused" else found["sla_due"]
    fields = {"state": "Resolved", "hold_reason": "", "sla_stage": "Completed", "sla_due": due, "resolved_at": db.now}
    fields |= {"close_code": _choice(close_code, CODES, "resolution code"), "close_notes": close_notes.strip()[:4000]}
    changed = db.change("incidents", found["number"], **fields, resolved_by=db.me.name)
    message = f"Resolved {_label(found)}. {found['caller_id']} gets a mail and can reopen it for seven days."
    return {"message": message, "incident": {**_brief(db, changed), **pick(changed, "close_code", "close_notes")}}


@system.write("Reopen incident")
def reopen_incident(
    db: Db,
    incident: Annotated[str, "Number or words of the short description."],
    reason: Annotated[str, "What still doesn't work, required. It becomes a comment."] = "",
) -> Record:
    """Reopen a resolved incident because the problem is still there or came back. It goes to the same person again,
    with a new target. A closed incident can't be reopened."""
    found = db.need("incidents", incident, "short_description", noun="incident")
    if found["state"] in ("Closed", "Canceled"):
        raise refuse(f"{_label(found)} is {found['state']}, which is final. Create a new incident that names this one.")
    if found["state"] in ACTIVE:
        raise refuse(f"{_label(found)} is still {found['state']}. Add a comment instead.")
    if not reason.strip():
        raise refuse("Say what still doesn't work, so that nobody has to start from zero.")
    fields = {"state": "In Progress", "reopen_count": found.get("reopen_count", 0) + 1, "reopened_by": db.me.name}
    fields |= dict.fromkeys(("close_code", "close_notes", "resolved_at", "resolved_by"), "")
    changed = db.change("incidents", found["number"], **fields, **_rated(found["impact"], found["urgency"], db.now))
    entry = _write(db, found["number"], reason)
    return {"message": f"Reopened {_label(found)}.", "incident": _brief(db, changed), "entry": entry}


@system.write("Escalate incident")
def escalate_incident(
    db: Db,
    incident: Annotated[str, "Number or words of the short description."],
    reason: Annotated[str, "What happens if this waits, required. It becomes a work note."] = "",
    impact: Annotated[str, "Only if more people are affected than before: 1 - High or 2 - Medium."] = "",
) -> Record:
    """Escalate an incident that can't wait. It raises the urgency to high, and a higher priority and a shorter target
    follow from that. Works once a day, and not when the urgency is high already."""
    found = db.need("incidents", incident, "short_description", noun="incident")
    on_call = f"{db.called(ON_CALL[found['assignment_group']])}, who is on call for {found['assignment_group']}"
    if found["state"] not in ACTIVE:
        raise refuse(f"{_label(found)} is {found['state']}. Only an open incident can be escalated.")
    if found.get("escalated_at", "") > _later(db.now, -24):
        raise refuse(f"{_label(found)} was escalated less than a day ago. The next step is to call {on_call}.")
    if found["urgency"] == LEVELS[0]:
        raise refuse(f"{_label(found)} has the highest urgency already. The next step is to call {on_call}.")
    if not reason.strip():
        raise refuse("An escalation needs a reason: what happens if this waits?")
    wider = _choice(impact, LEVELS, "impact") if impact.strip() else found["impact"]
    fields = _rated(min(wider, found["impact"]), LEVELS[0], db.now)
    if found["sla_stage"] == "Paused":
        fields |= {"sla_stage": "Paused", "sla_left": TARGETS[PRIORITIES.index(fields["priority"])] * 60}
    changed = db.change("incidents", found["number"], **fields, escalated_at=db.now)
    entry = _write(db, found["number"], f"Escalated from priority {found['priority']}. {reason.strip()}", NOTE)
    message = f"Escalated {_label(found)}. Priority {found['priority']} became {changed['priority']}."
    return {"message": message, "incident": _brief(db, changed), "entry": entry}


@system.write("Order from the catalog")
def order_catalog_item(
    db: Db,
    item: Annotated[str, "Name of the catalog item."],
    requested_for: Annotated[str, 'Who it is for. "me" means the signed-in person.'] = "me",
    quantity: Annotated[int, "How many."] = 1,
    special_instructions: Annotated[str, "What the person who handles it must know, such as a folder or a place."] = "",
) -> Record:
    """Order an item from the service catalog for the signed-in person or a colleague. Laptops, phones, software and
    access need the approval of that person's manager, unless the manager places the order."""
    offer = db.need("catalog", item, "short_description", "name", noun="catalog item")
    new_hire = requested_for.strip().casefold() in (NEW_HIRE.casefold(), NEW_HIRE.split()[0].casefold())
    who, name = NEW_HIRE if new_hire else db.person(requested_for).name, offer["name"]
    if not 1 <= quantity <= 20:
        raise refuse("One order can hold 1 to 20 pieces. Procurement handles larger amounts.")
    if offer["available_on"] > db.today.isoformat():
        raise refuse(f"{name} is out of stock. The next ones arrive on {offer['available_on']}. Order it after that.")
    items = db.rows("requested_items")
    for r in items:
        if (r["cat_item"], r["requested_for"]) == (name, who) and not r["state"].startswith("Closed"):
            raise refuse(f"{r['number']} already brings this to {who}.", requested_item=_item(db, r))
    approver, why = _approver(db, offer, who)
    stage = WORKING if approver in ("", db.me.name) else WAITING
    number, request = f"RITM{db.next_number('requested_items'):07}", int(max(r["request"] for r in items)[3:]) + 1
    record = {"number": number, "request": f"REQ{request:07}", "short_description": f"{name} for {who}"}
    record |= {"cat_item": name, "quantity": quantity, "price": round(offer["price"] * quantity, 2), "stage": stage}
    record |= {"requested_for": who, "opened_by": db.me.name, "opened_at": db.now, "assigned_to": ""}
    record |= {"assignment_group": offer["assignment_group"], "special_instructions": special_instructions.strip()}
    record |= {"state": STAGES[stage][0], "approval": STAGES[stage][1], "due_date": ""}
    if stage == WAITING:
        key = db.next_number("approvals")
        db.add("approvals", key, _approval(key, record, approver, why, db.now))
        then = f"{approver} has to approve it first."
    else:
        record["due_date"] = _due(db, offer)
        then = f"It should arrive by {record['due_date']}."
    db.add("requested_items", number, record)
    return {"message": f"Ordered as {record['request']}. {then}", "requested_item": _item(db, record)}


@system.write("Approve or reject")
def task_approval_decision(
    db: Db,
    task: Annotated[str, "Number or words of the change or the requested item, for example CHG0031462."],
    decision: Annotated[str, "approve or reject."],
    comments: Annotated[str, "Why. Required for a rejection."] = "",
) -> Record:
    """Approve or reject a change or an order that waits for the signed-in person. Read it with list_approvals first. An
    approved order is delivered, an approved change is scheduled, and a rejection stops either."""
    yes = _choice(decision, ("approve", "reject"), "decision") == "approve"
    table, found = _task(db, task)
    answers, name = db.rows("approvals", sysapproval=found["number"]), _label(found)
    mine = next((a for a in answers if a["approver"] == db.me.name), None)
    if found["state"] in ("Scheduled", "Implement", "Review"):
        raise refuse(f"{name} was approved before and is in state {found['state']} now. It can't be approved again.")
    if mine and mine["state"] != "Requested":
        raise refuse(f"You have {mine['state'].lower()} {name} already, on {mine['sys_updated_on'][:10]}.")
    if not mine:
        waits = " and ".join(a["approver"] for a in answers if a["state"] == "Requested")
        raise refuse(f"{name} waits for {waits}, not for you." if waits else f"{name} needs no approval now.")
    if not yes and not comments.strip():
        raise refuse("A rejection needs a comment, so that the others know what has to change.")
    answer = "Approved" if yes else "Rejected"
    decided = db.change("approvals", mine["id"], state=answer, comments=comments.strip(), sys_updated_on=db.now)
    if table == "changes":
        fields = {"state": "Scheduled" if yes else "New", "approval": answer}
        then = "It is scheduled now." if yes else "It goes back to New."
    else:
        stage = WORKING if yes else "Request Cancelled"
        fields = {"stage": stage, "state": STAGES[stage][0], "approval": answer}
        fields["due_date"] = _due(db, db.get("catalog", found["cat_item"])) if yes else ""
        then = f"It should arrive by {fields['due_date']}." if yes else "The order is cancelled."
    db.change(table, found["number"], **fields)
    return {"message": f"{answer} {name}. {then}", "approval": _asked(db, decided)}
