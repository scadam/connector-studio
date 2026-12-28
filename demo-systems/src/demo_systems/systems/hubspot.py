"""HubSpot, as a demo: contacts, companies and deals with their timeline, and the campaigns and emails behind them."""

from __future__ import annotations

import re
import uuid
from calendar import monthrange
from collections.abc import Iterable
from datetime import date
from typing import Annotated, Any, Literal

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse
from ..world import CITY_POWER, SEAT

STAGES = {  # Label and probability
    "appointmentscheduled": ("Appointment scheduled", 20),
    "qualifiedtobuy": ("Qualified to buy", 40),
    "presentationscheduled": ("Presentation scheduled", 60),
    "decisionmakerboughtin": ("Decision maker bought-in", 80),
    "contractsent": ("Contract sent", 90),
    "closedwon": ("Closed won", 100),
    "closedlost": ("Closed lost", 0),
}
LIFECYCLE = ("subscriber", "lead", "marketingqualifiedlead", "salesqualifiedlead", "opportunity", "customer",
             "evangelist")  # fmt: skip
LEAD_STATUS = ("NEW", "OPEN", "IN_PROGRESS", "OPEN_DEAL", "UNQUALIFIED", "ATTEMPTED_TO_CONTACT", "CONNECTED",
               "BAD_TIMING")  # fmt: skip
LABELS = {
    "marketingqualifiedlead": "Marketing Qualified Lead",
    "salesqualifiedlead": "Sales Qualified Lead",
    "ATTEMPTED_TO_CONTACT": "Attempted to Contact",
    "TODO": "To-do",
    **{name: label for name, (label, _) in STAGES.items()},
}
# Names of properties that come up often
ENTERED, NEW = "hs_v2_date_entered_current_stage", "new_contacts_last_touch"
BUDGET, SPEND = "hs_budget_items_sum_amount", "hs_spend_items_sum_amount"
COUNTS = ("sent", "delivered", "open", "click", "unsubscribed")
RATIOS = ("openratio", "clickratio", "clickthroughratio")

system = System(
    id="hubspot",
    product="HubSpot",
    vendor="HubSpot, Inc.",
    area="Sales and marketing",
    segment="smb",
    about="Run campaigns and emails, and follow the contacts and deals that come out of them, all in one place.",
    terms=(
        "A contact belongs to a company and moves through lifecycle stages. A deal moves through the stages of a "
        "pipeline. Notes, emails, calls and meetings form the timeline of a record. A segment is a list of contacts: "
        "an active one fills itself, a static one is filled by hand. Totals are in US dollars, the company currency."
    ),
    screens=(
        Screen(
            "Deals",
            "deals",
            (
                Column("Deal name", "dealname", under="hs_next_step"),
                Column("Amount (USD)", "amount_in_home_currency", "money"),
                Column("Close date", "closedate", "date"),
                Column("Deal owner", "owner", "person"),
                Column("Priority", "hs_priority_label", "status"),
            ),
            group="dealstage_label",
            order=tuple(label for label, _ in STAGES.values()),
            board=True,
            sort="-hs_lastmodifieddate",
        ),
        Screen(
            "Contacts",
            "contacts",
            (
                Column("Name", "name", under="jobtitle"),
                Column("Company", "company"),
                Column("Lifecycle stage", "lifecyclestage_label", "status"),
                Column("Lead status", "hs_lead_status_label", "status"),
                Column("Contact owner", "owner", "person"),
                Column("Last contacted", "notes_last_contacted", "date"),
                Column("Segments", "segments"),
            ),
            sort="-createdate",
        ),
        Screen(
            "Campaigns",
            "campaigns",
            (
                Column("Campaign", "hs_name", under="hs_audience"),
                Column("Status", "hs_campaign_status_label", "status"),
                Column("Owner", "owner", "person"),
                Column("Start date", "hs_start_date", "date"),
                Column("Budget", BUDGET, "money"),
                Column("Spend", SPEND, "money"),
                Column("Contacts", NEW, "number"),
            ),
            sort="-hs_start_date",
        ),
        Screen(
            "Marketing email",
            "emails",
            (
                Column("Email", "name", under="subject"),
                Column("State", "state_label", "status"),
                Column("Send date", "publishDate", "date"),
                Column("Sent", "sent", "number"),
                Column("Open rate", "openratio", "percent"),
                Column("Click rate", "clickratio", "percent"),
            ),
            sort="-publishDate",
        ),
        Screen(
            "Tasks",
            "tasks",
            (
                Column("Title", "hs_task_subject", under="about"),
                Column("Assigned to", "owner", "person"),
                Column("Type", "hs_task_type_label"),
                Column("Priority", "hs_task_priority_label", "status"),
                Column("Status", "hs_task_status_label", "status"),
                Column("Due date", "hs_timestamp", "date"),
            ),
            sort="hs_timestamp",
        ),
    ),
    asks=(
        Ask("How is Quiet offices doing, and what works best?", "read_campaign_data", {"campaign": "Quiet offices"}),
        Ask("Which of our marketing emails do people really click on?", "get_marketing_email_analytics"),
        Ask("Why is the Desk Dock email still not out?", "read_campaign_data", {"campaign": "Desk Dock back in stock"}),
        Ask("Show me the deal board with the weighted amounts.", "get_deal_board"),
        Ask(
            "Which new leads has nobody called yet?",
            "search_crm_objects",
            {"object_type": "contacts", "filters": {"hs_lead_status": "NEW"}},
        ),
        Ask(
            "Tell me about Hannah Prewett before I call her.",
            "get_crm_object",
            {"object_type": "contacts", "record": "Hannah Prewett"},
        ),
        Ask("What is on my list in HubSpot?", "get_user_details"),
        Ask(
            "Put Chloe Bergevin and Ben Tran on the waiting list for the Desk Dock.",
            "add_to_segment",
            {"segment": "Desk Dock waiting list", "contacts": ["Chloe Bergevin", "Ben Tran"]},
        ),
        Ask(
            "Fabrikam gets the discount. Move the headset deal to Contract sent.",
            "move_deal",
            {
                "deal": "620 headsets for Fabrikam",
                "dealstage": "contractsent",
                "amount": 103_118.40,
                "hs_next_step": "Get the signature from Ola Nwosu",
            },
        ),
        Ask(
            "I just spoke to Victor Haldane. He is a real prospect, so mark him as connected and sales qualified.",
            "create_or_update_contact",
            {
                "contact": "Victor Haldane",
                "properties": {"hs_lead_status": "CONNECTED", "lifecyclestage": "salesqualifiedlead"},
            },
        ),
    ),
    skill=Skill(
        name="campaigns-and-contacts",
        description=(
            "Use when the user asks about marketing campaigns, emails, contacts, companies, deals or segments in "
            "HubSpot, wants to know a contact before a call, or wants to create or update a contact, create or move a "
            "deal, add a note or a task, or put people on a list."
        ),
        body="""Help the person follow campaigns, contacts and deals in HubSpot.

## Find out

- How a campaign does: call `read_campaign_data`. Give the new contacts, what one costs, and which asset works best.
- Which emails work: call `get_marketing_email_analytics`. Open rate and click rate are shares of the delivered emails.
  Click-through rate is the share of those who opened it.
- Before a call: call `get_crm_object` and read the timeline. Say where the contact came from and what was said last.
- The state of sales: call `get_deal_board`. Give the total and the weighted amount.
- Groups of people: call `search_crm_objects` with filters such as lifecyclestage and hs_lead_status, or
  `query_segments` when there is a list for them.
- What people said about something: call `search_communications`.
- "What do I have to do?": call `get_user_details`.

## Change something

1. Find the record first, so you change the right one.
2. Say what will change, and wait for the person to agree.
3. Call `create_or_update_contact`, `create_deal`, `move_deal`, `create_note`, `create_task` or `add_to_segment`.
4. Closed lost needs a reason. Ask for it.
5. A lifecycle stage only moves forward. Only static segments take contacts by hand.
6. When a task is done with that, offer `complete_task`.

## How to answer

- Write stages and statuses as people read them: "Contract sent", not contractsent.
- Give rates with one decimal, and compare them with another email or campaign.
- Lead with the answer. Then list at most seven records, each with its owner.""",
    ),
    tones={
        **dict.fromkeys(("Customer", "Evangelist", "Connected", "Active", "Published", "Completed"), "ok"),
        **dict.fromkeys(("Opportunity", "Sales Qualified Lead", "Open Deal", "In Progress", "Scheduled"), "info"),
        **dict.fromkeys(("Marketing Qualified Lead", "New", "Medium", "Waiting", "Attempted to Contact"), "warn"),
        **dict.fromkeys(("High", "Paused", "Unqualified"), "stop"),
        **dict.fromkeys(("Subscriber", "Lead", "Open", "Bad Timing", "Low", "Planned", "Draft", "Not Started"), "calm"),
        "Deferred": "calm",
    },
)

# What one US dollar buys.
RATES = {"USD": 1, "GBP": 0.79, "EUR": 0.92, "CHF": 0.88, "SGD": 1.34, "CAD": 1.37}
# The industries of the shared customers, in the words of HubSpot and in the same order.
INDUSTRIES = ("WHOLESALE", "MACHINERY", "SPORTING_GOODS", "CONSUMER_GOODS", "BANKING", "INSURANCE", "HOSPITALITY",
              "PUBLISHING", "IMPORT_AND_EXPORT", "LEISURE_TRAVEL_TOURISM", "HIGHER_EDUCATION", "TELECOMMUNICATIONS",
              "UTILITIES", "RESTAURANTS")  # fmt: skip

# Companies that haven't bought anything yet: name, industry, city, country, people, owner
PROSPECTS = (
    ("Proseware", "COMPUTER_SOFTWARE", "London", "United Kingdom", 140, "Priya Raman"),
    ("A. Datum Corporation", "COMPUTER_HARDWARE", "Toronto", "Canada", 620, "Marcus Lee"),
    ("First Up Consultants", "MANAGEMENT_CONSULTING", "Chicago", "United States", 90, "Isaiah Langer"),
    ("VanArsdel", "MECHANICAL_OR_INDUSTRIAL_ENGINEERING", "Detroit", "United States", 480, "Isaiah Langer"),
    ("Graphic Design Institute", "DESIGN", "Berlin", "Germany", 75, "Sofia Keller"),
    ("The Phone Company", "TELECOMMUNICATIONS", "Seattle", "United States", 3100, "Marcus Lee"),
)

# Name, job title, company, lifecycle stage, lead status, form they sent last, first seen. Dates are days from today.
CONTACTS = (
    ("Hannah Prewett", "Office Manager", "Proseware", "salesqualifiedlead", "CONNECTED", "Quiet offices guide", -8),
    ("Chloe Bergevin", "IT Buyer", "A. Datum Corporation", "salesqualifiedlead", "IN_PROGRESS", "Talk to sales", -5),
    ("Victor Haldane", "Plant Manager", "Fabrikam", "marketingqualifiedlead", "NEW", "Quiet offices guide", -2),
    ("Derek Vosburgh", "Office Director", "First Up Consultants", "lead", "NEW", "Quiet offices guide", -6),
    ("Curtis Blakemore", "Plant Manager", "VanArsdel", "marketingqualifiedlead", "NEW", "Quiet offices guide", -7),
    ("Lukas Brennecke", "Studio Manager", "Graphic Design Institute", "lead", "OPEN", "Talk to sales", -9),
    ("Joanne Whitlow", "Head of Branches", "Woodgrove Bank", "salesqualifiedlead", "CONNECTED", "Talk to sales", -12),
    ("Tessa Lindholm", "Library Director", "Bellows College", "opportunity", "OPEN_DEAL", "Quiet offices guide", -11),
    ("Melissa Grantham", "Partner Manager", "The Phone Company", "lead", "UNQUALIFIED", "Talk to sales", -33),
    ("Nadine Ashworth", "Information Security Manager", CITY_POWER, "opportunity", "OPEN_DEAL", None, -30),
    ("Renata Solberg", "Office Manager", "Adventure Works Cycles", "opportunity", "OPEN_DEAL", "Talk to sales", -58),
)
UNSUBSCRIBED = ("Anouk Visser", "Jonas Berg")

DEAL_FIELDS = ("company", "dealname", "dealstage", "amount", "closedate", "createdate", ENTERED, "contact",
               "hs_priority", "hs_next_step", "closed_lost_reason")  # fmt: skip
DEALS = (
    (CITY_POWER, "28 meeting rooms", "contractsent", 86_240, 12, -96, -20, "Graham Holt", "high",
     "Decide what their security team may read"),
    (CITY_POWER, "180 headsets", "closedlost", 25_740, -77, -112, -77, "Graham Holt", None, None,
     "Another one fits better under their helmets"),
    ("Northwind Traders", "340 headsets", "contractsent", 48_960, 3, -44, -6, "Dana Whitfield", "high",
     "Wait for the lawyer"),
    ("Northwind Traders", "51 meeting rooms", "closedwon", 113_900, -95, -188, -95, "Imran Shah"),
    ("Northwind Traders", "31 door displays", "closedwon", 6_343, -40, -63, -40, "Imran Shah"),
    ("Relecloud", "Presence sensors", "presentationscheduled", 121_900, 24, -71, -13, "Wei Ling Tan", "medium",
     "Show what the gateways of the other offer cost"),
    ("Relecloud", "88 meeting rooms", "closedwon", 314_600, -130, -241, -130, "Wei Ling Tan"),
    ("Margie's Travel", "Headsets and webcams", "qualifiedtobuy", 16_900, 19, -83, -58, "Margie Doyle", "low",
     "Ask about the budget again"),
    ("Fabrikam", "620 headsets", "decisionmakerboughtin", 117_180, 4, -61, -8, "Ola Nwosu", "high",
     "Decide on 12 percent off"),
    ("Fabrikam", "Room Bar 2", "qualifiedtobuy", 118_915, 81, -38, -15, "Greta Lindqvist", "medium",
     "Bring a demo unit to Chicago"),
    ("Fabrikam", "22 meeting rooms", "closedlost", 61_300, -35, -102, -35, "Greta Lindqvist", None, None,
     "The plant in Milwaukee took a cheaper offer"),
    ("Adventure Works Cycles", "Docks and displays", "decisionmakerboughtin", 72_960, 26, -57, -24, "Renata Solberg",
     "high", "Name a day for 120 docks"),
    ("Bellows College", "42 classrooms", "closedwon", 112_980, -16, -140, -16, "Ruth Ellison"),
    ("Bellows College", "Room Bar 2", "appointmentscheduled", 11_192, 92, -9, -2, "Tessa Lindholm", "low",
     "Count the group rooms in the library"),
    ("Woodgrove Bank", "Room Bar 2", "decisionmakerboughtin", 201_312, 68, -21, -9, "Helena Ruiz", "high",
     "Quote the bar with two speakers"),
    ("Woodgrove Bank", "120 meeting rooms", "closedwon", 338_400, -48, -203, -48, "Helena Ruiz"),
    ("Humongous Insurance", "64 meeting rooms", "closedwon", 187_450, -9, -118, -9, "Colette Dubois"),
    ("Humongous Insurance", "260 displays", "contractsent", 98_540, 17, -46, -5, "Colette Dubois", "medium",
     "Agree on two delivery dates"),
    ("Tailspin Toys", "85 docks", "closedwon", 19_465, -19, -37, -19, "Ben Tran"),
    ("Tailspin Toys", "14 meeting rooms", "presentationscheduled", 31_584, -6, -88, -52, "Ben Tran", "medium",
     "Get a meeting with Lucia Alvarez"),
    ("Fourth Coffee", "75 headsets", "closedlost", 19_420, -22, -70, -22, "Yara Costa", None, None, "Too expensive"),
    ("Alpine Ski House", "9 meeting rooms", "closedwon", 22_900, -26, -79, -26, "Matthias Gruber"),
    ("Alpine Ski House", "Door displays", "appointmentscheduled", 10_960, 87, -11, -11, "Matthias Gruber", "low",
     "Get the floor plans of four hotels"),
    ("Lucerne Publishing", "110 headsets", "presentationscheduled", 18_300, -11, -74, -47, "Noemi Frei", "medium",
     "Answer her question first, then call"),
    ("Wide World Importers", "36 meeting rooms", "presentationscheduled", 84_700, 40, -58, -12, "Pieter Bakker",
     "medium", "Let him talk to Northwind Traders"),
    ("Wide World Importers", "150 docks", "contractsent", 31_600, 22, -45, -7, "Pieter Bakker", "medium",
     "Book them from the next delivery"),
    ("Wide World Importers", "130 displays", "closedwon", 45_300, -55, -101, -55, "Pieter Bakker"),
)  # fmt: skip
# Deals where the seat helps the owner
COLLABORATIONS = (f"28 meeting rooms for {CITY_POWER}", "620 headsets for Fabrikam", "Room Bar 2 for Woodgrove Bank")

# Kind, contact, deal if there is one, day, title, text
ACTIVITIES = (
    ("EMAIL", "Graham Holt", "28 meeting rooms", -20, "Contract for 28 rooms",
     "Sent the contract over 86,240 pounds. Graham signs when information security is happy."),
    ("MEETING", "Nadine Ashworth", "28 meeting rooms", -6, "Security questions",
     "She wants to read the penetration test before our devices go on their network."),
    ("CALL", "Graham Holt", "28 meeting rooms", -1, "Any news?",
     f"Felix Andersson has the report. {SEAT} decides what we share. Graham can wait two more weeks."),
    ("MEETING", "Ola Nwosu", "620 headsets", -12, "Two weeks of trying", "18 of 20 want to keep it."),
    ("EMAIL", "Ola Nwosu", "620 headsets", -2, "Re: Your offer", "12 percent off, and she signs right away."),
    ("CALL", "Greta Lindqvist", "Room Bar 2", -5, "Old bar, new bar", "She has to hear both before she decides."),
    ("MEETING", "Helena Ruiz", "Room Bar 2", -9, "End of the beta test", "All five floors, please."),
    ("CALL", "Renata Solberg", "Docks and displays", -10, "No docks yet", "She waits if we name a day."),
    ("CALL", "Dana Whitfield", "340 headsets", -2, "Nearly there", "Price is fine. Her lawyer still reads the terms."),
    ("CALL", "Wei Ling Tan", "Presence sensors", -8, "A second offer", "8 percent cheaper, but it needs gateways."),
    ("EMAIL", "Margie Doyle", "Headsets and webcams", -41, "Re: Your offer", "Nothing before her books are closed."),
    ("CALL", "Yara Costa", "75 headsets", -23, "She took the cheaper one", "The shops pay, so the price decided."),
    ("EMAIL", "Ben Tran", "14 meeting rooms", -34, "Re: 14 rooms", "Lucia asks for the cost over five years."),
    ("CALL", "Colette Dubois", "260 displays", -5, "Two deliveries", "She has room for 130 boxes at a time."),
    ("MEETING", "Matthias Gruber", "Door displays", world.TRIP_START + 1, "Roadmap in Munich",
     f"{SEAT} showed what comes next. Matthias wants door displays in four hotels."),
    ("EMAIL", "Noemi Frei", "110 headsets", -29, "Second try", "Sent the offer again. No answer."),
    ("MEETING", "Pieter Bakker", "36 meeting rooms", -15, "Tour of the building", "He wants to talk to a customer."),
    ("CALL", "Pieter Bakker", "150 docks", -10, "All at once", "The later date is fine if all 150 come together."),
    ("CALL", "Tessa Lindholm", "Room Bar 2", -2, "The library", "Eight group rooms with glass walls. Too much echo."),
    ("CALL", "Hannah Prewett", "", -6, "First call", "New office in four months. 11 rooms with the Room Bar 2."),
    ("EMAIL", "Hannah Prewett", "", -3, "Two dates in London", "She can hear the bar before our London office moves."),
    ("EMAIL", "Chloe Bergevin", "", -4, "200 docks", "Told her when they come. Two parts would be fine."),
    ("CALL", "Joanne Whitlow", "", -10, "40 branches", "Helena Ruiz sent her. One small room in each branch."),
    ("CALL", "Lukas Brennecke", "", -7, "Nobody there", "Left a message about a screen that he can borrow."),
    ("NOTE", "Melissa Grantham", "", -30, "", "Wants to resell, not to buy. Priya takes it from here."),
)  # fmt: skip

TASK_FIELDS = ("owner", "about", "hs_task_type", "hs_timestamp", "hs_task_priority", "hs_task_status",
               "hs_task_subject", "hs_task_body")  # fmt: skip
TASKS = (
    (SEAT, f"28 meeting rooms for {CITY_POWER}", "TODO", -1, "HIGH", "NOT_STARTED",
     "Penetration test: what do we share?", "They wait for it. Felix sends a short version when you agree."),
    (SEAT, "620 headsets for Fabrikam", "TODO", 1, "HIGH", "NOT_STARTED", "Decide on 12 percent off for Fabrikam",
     "117,180 dollars at list price, 103,118.40 with the discount."),
    (SEAT, "Room Bar 2 teaser", "TODO", 3, "MEDIUM", "NOT_STARTED", "Read the script for the Room Bar 2 film",
     "Megan needs to know what we may say before the certificate is there."),
    (SEAT, "Webinar: rooms people like", "TODO", 5, "MEDIUM", "IN_PROGRESS", "Send Nina two slides for the webinar",
     "What we learned from the beta test at Woodgrove Bank."),
    ("Isaiah Langer", "Victor Haldane", "CALL", 0, "HIGH", "NOT_STARTED", "Call Victor Haldane",
     "He bought rooms from somebody else last month and isn't happy with them."),
    ("Priya Raman", "Hannah Prewett", "CALL", 1, "HIGH", "NOT_STARTED", "Ask Hannah Prewett which date suits her",
     "She hasn't answered yet, and the demo room is packed soon."),
    ("Megan Bowen", "Quiet offices", "TODO", 2, "MEDIUM", "NOT_STARTED", "Move the rest of the budget to the film",
     "5,228 dollars are left. A contact from the pictures costs more than twice as much."),
    ("Alex Wilber", "Desk Dock back in stock", "EMAIL", world.DOCK_DELIVERY + 1, "HIGH", "WAITING",
     "Send the Desk Dock email", "Only when Oliver Brandt says that the docks are in the warehouse."),
    ("Sofia Keller", "110 headsets for Lucerne Publishing", "CALL", -4, "HIGH", "NOT_STARTED", "Call Noemi Frei",
     "Her ticket has been open for a month. No wonder that she doesn't answer."),
)  # fmt: skip

TICKET_FIELDS = ("contact", "hs_pipeline_stage", "hs_ticket_priority", "source_type", "owner", "createdate", "subject",
                 "content")  # fmt: skip
TICKETS = (
    ("Noemi Frei", "New", "MEDIUM", "FORM", "Kenji Mori", -31, "Does the headset work with our recording software?",
     "Nobody has answered yet."),
    ("Matthias Gruber", "Closed", "LOW", "EMAIL", "Pradeep Gupta", -21, "Invoice shows ten rooms instead of nine",
     "Corrected and sent again."),
    ("Greta Lindqvist", "Waiting on us", "MEDIUM", "EMAIL", "Rosalind Meyer", -10,
     "Two headsets are empty after four hours", "Both come from the same batch. New ones are on the way."),
    ("Ben Tran", "Waiting on us", "HIGH", "PHONE", "Samira Nasser", -6, "85 docks have not arrived",
     "They go out with the next delivery, in about three weeks."),
    ("Nadine Ashworth", "Waiting on us", "HIGH", "EMAIL", "Felix Andersson", -6, "Penetration test of the Room Bar",
     "The report is there. Somebody has to decide what she may read."),
    ("Imran Shah", "Waiting on contact", "HIGH", "CHAT", "Kenji Mori", -5, "Room bar restarts every night",
     "We asked him to move it to another switch."),
)  # fmt: skip

CAMPAIGN_FIELDS = ("hs_name", "hs_campaign_status", "owner", "hs_start_date", "hs_end_date", "hs_audience", BUDGET,
                   SPEND, "sessions", "new_contacts_first_touch", NEW, "influenced_contacts", "hs_notes")  # fmt: skip
CAMPAIGNS = (
    ("Quiet offices", "active", "Megan Bowen", -12, 33, "Office managers who hear too much", 18_000, 12_772, 9_846, 371,
     412, 688, "On LinkedIn and by email. The film works better than the pictures."),
    ("Desk Dock back in stock", "paused", "Alex Wilber", -3, 40, "People who asked for a dock", 2_500, 0, 212, 2, 3, 23,
     "On hold. There are 38 docks left, and 600 more come in about three weeks."),
    ("Webinar: rooms people like", "active", "Nina Okafor", -18, 8, "Everybody who plans meeting rooms", 6_400, 1_150,
     1_930, 41, 58, 402, "286 people signed up. Imran Shah talks about 51 rooms at Northwind Traders."),
    ("Room Bar 2 teaser", "planned", "Megan Bowen", 27, world.LAUNCH, "Customers with ten rooms or more", 32_000, 0, 0,
     0, 0, 97, "A short video for the weeks before the launch."),
    ("Headset week", "completed", "Alex Wilber", -84, -78, "All customers", 4_000, 3_862, 6_204, 118, 153, 611,
     "Two emails in one week. The second one did better."),
)  # fmt: skip
# Campaign, name of the ad, clicks, contacts, spend
ADS = (
    ("Quiet offices", "Film, 45 seconds", 5_214, 296, 7_940),
    ("Quiet offices", "Five pictures", 2_038, 74, 4_832),
)

# The counts are missing where nothing was sent yet.
EMAIL_FIELDS = ("name", "subject", "state", "publishDate", "campaign", "segment", *COUNTS)
EMAILS = (
    ("Quiet offices 1", "What does your office sound like?", "PUBLISHED", -11, "Quiet offices", "Newsletter readers",
     3_862, 3_791, 1_523, 318, 14),
    ("Quiet offices 2", "Five ways to a quieter floor", "PUBLISHED", -4, "Quiet offices", "Newsletter readers",
     3_895, 3_829, 1_302, 249, 11),
    ("Quiet offices 3", "Listen for yourself", "SCHEDULED", 3, "Quiet offices", "Newsletter readers"),
    ("The Desk Dock is back", "It's back", "DRAFT", world.DOCK_DELIVERY + 1, "Desk Dock back in stock",
     "Desk Dock waiting list"),
    ("Webinar invitation", "What makes a room that people like?", "PUBLISHED", -16, "Webinar: rooms people like",
     "Newsletter readers", 3_810, 3_747, 1_424, 391, 9),
    ("Webinar reminder", "See you tomorrow", "SCHEDULED", 7, "Webinar: rooms people like", "Webinar sign-ups"),
    ("Newsletter 41", "Rooms, docks and one long cable", "PUBLISHED", -9, None, "Newsletter readers", 3_889, 3_824,
     1_182, 142, 19),
    ("Newsletter 40", "How Relecloud fitted out 88 rooms", "PUBLISHED", -37, None, "Newsletter readers", 3_841, 3_768,
     1_244, 199, 12),
    ("Headset week 1", "One headset for the whole day", "PUBLISHED", -84, "Headset week", "Customers", 3_744, 3_671,
     1_140, 187, 16),
    ("Headset week 2", "We wore it for nine hours", "PUBLISHED", -80, "Headset week", "Customers", 3_728, 3_663, 1_506,
     342, 10),
)  # fmt: skip

# Name, campaign, views, submissions, where the people who send it come from
FORMS = (
    ("Quiet offices guide", "Quiet offices", 8_430, 398, "PAID_SOCIAL"),
    ("Tell me when the Desk Dock is back", "Desk Dock back in stock", 164, 7, "EMAIL_MARKETING"),
    ("Webinar sign-up", "Webinar: rooms people like", 1_205, 286, "EMAIL_MARKETING"),
    ("Room Bar 2: tell me first", "Room Bar 2 teaser", 640, 97, "DIRECT_TRAFFIC"),
    ("Talk to sales", None, 2_310, 64, "ORGANIC_SEARCH"),
)

# Name, type, filters or contacts, people in it who only get emails, campaign, what it is for
SEGMENTS = (
    ("Newsletter readers", "DYNAMIC", {"hs_email_optout": "false"}, 3_873, None, "Everybody who may get our emails"),
    ("Customers", "DYNAMIC", {"lifecyclestage": "customer"}, 3_702, None, "People at companies that bought something"),
    ("Qualified, but nobody called", "DYNAMIC", {"lifecyclestage": "marketingqualifiedlead", "hs_lead_status": "NEW"},
     0, None, "Contacts that marketing found good enough for sales"),
    ("Desk Dock waiting list", "MANUAL", ["Renata Solberg", "Pieter Bakker", "Yara Costa", "Imran Shah", "Noemi Frei",
     "Greta Lindqvist", "Lukas Brennecke"], 0, "Desk Dock back in stock", "Gets the email when the docks are here"),
    ("Room Bar 2: tell me first", "MANUAL", ["Helena Ruiz", "Greta Lindqvist", "Tessa Lindholm", "Hannah Prewett"], 93,
     "Room Bar 2 teaser", "People who asked for news about the launch"),
    ("Webinar sign-ups", "MANUAL", ["Colette Dubois", "Yara Costa", "Ruth Ellison"], 283, "Webinar: rooms people like",
     "Gets the reminder and the recording"),
)  # fmt: skip


@system.seed
def seed(db: Db) -> None:
    for table in FIRST_ID:
        db.fill(table, [], key="hs_object_id")
    phones, forms = iter(f"555-01{n:02}" for n in range(100)), {f[0]: f[4] for f in FORMS}
    bought = {d[0] for d in DEALS if d[2] == "closedwon"}
    buying = {d[0] for d in DEALS if not d[2].startswith("closed")}
    asked = {d[0] for d in DEALS}  # A lifecycle stage never moves back, not even when a deal is lost
    known = zip(world.CUSTOMERS, INDUSTRIES, strict=True)
    known = [(c.name, industry, c.city, c.country, c.employees, c.owner) for c, industry in known]
    for name, industry, city, country, people, owner in (*known, *PROSPECTS):
        stage = "customer" if name in bought else "opportunity" if name in asked else "lead"
        where = {"city": city, "country": country, "numberofemployees": people, "owner": owner}
        domain = world.email_at(name, "x").partition("@")[2]
        _put(db, "companies", {"name": name, "domain": domain, "industry": industry, "lifecyclestage": stage, **where})
    companies = {c["name"]: c for c in db.rows("companies")}
    known = [
        (who, title, c.name, None, None, None, -210 - 23 * n - len(title))
        for n, c in enumerate(world.CUSTOMERS)
        for who, title in c.contacts
    ]
    for name, title, company, stage, status, form, created in (*known, *CONTACTS):
        who = {"name": name, "email": world.email_at(company, name), "phone": next(phones), "jobtitle": title}
        usual, where = "OPEN_DEAL" if company in buying else "CONNECTED", companies[company]
        state = {"lifecyclestage": stage or where["lifecyclestage"], "hs_lead_status": status or usual}
        came = {"hs_analytics_source": forms.get(form, "OFFLINE"), "recent_conversion_event_name": form}
        more = {"hs_email_optout": name in UNSUBSCRIBED, "createdate": _weekday(db, created, "08:40")}
        more["segments"] = [s[0] for s in SEGMENTS if s[1] == "MANUAL" and name in s[2]] or None
        _put(db, "contacts", {**who, "company": company, "owner": where["owner"], **state, **came, **more})
    contacts = {c["name"]: c for c in db.rows("contacts")}
    for row in DEALS:
        deal = dict(zip(DEAL_FIELDS, row, strict=False))
        company = companies[deal["company"]]
        deal["dealname"] = f"{deal['dealname']} for {company['name']}"
        deal |= {**_money(deal["amount"], company["country"]), "closedate": _weekday(db, deal["closedate"])}
        deal |= {"createdate": _weekday(db, deal["createdate"], "09:20"), ENTERED: _weekday(db, deal[ENTERED], "16:10")}
        helpers = [SEAT] if deal["dealname"] in COLLABORATIONS else []
        deal |= {"owner": company["owner"], "collaborators": helpers, "hs_lastmodifieddate": deal[ENTERED]}
        _put(db, "deals", deal)
    for n, (kind, contact, what, day, title, text) in enumerate(ACTIVITIES):
        company, at = contacts[contact]["company"], _weekday(db, day, f"{9 + n % 8:02}:{n * 13 % 60:02}")
        links = {"contact": contact, "company": company, "deal": f"{what} for {company}" if what else None}
        _log(db, kind, title, text, at, companies[company]["owner"], links)
    for row in TASKS:
        task = dict(zip(TASK_FIELDS, row, strict=True))
        _put(db, "tasks", {**task, "hs_timestamp": _weekday(db, task["hs_timestamp"], "17:00")})
    for row in TICKETS:
        ticket = dict(zip(TICKET_FIELDS, row, strict=True))
        when = {"createdate": _weekday(db, ticket["createdate"], "10:15")}
        _put(db, "tickets", {**ticket, **when, "company": contacts[ticket["contact"]]["company"]})
    for row in CAMPAIGNS:
        campaign = dict(zip(CAMPAIGN_FIELDS, row, strict=True))
        _put(db, "campaigns", campaign | {day: db.day(campaign[day]) for day in ("hs_start_date", "hs_end_date")})
    for row in EMAILS:
        email = dict(zip(EMAIL_FIELDS, row, strict=False))
        _put(db, "emails", {**email, **_ratios(email), "publishDate": _weekday(db, email["publishDate"], "09:30")})
    for name, campaign, views, submissions, _ in FORMS:
        _put(db, "forms", {"name": name, "campaign": campaign, "views": views, "submissions": submissions})
    for name, kind, rule, others, campaign, about in SEGMENTS:
        what = {"name": name, "processingType": kind, "description": about, "campaign": campaign, "others": others}
        _put(db, "segments", what | ({"filters": rule} if kind == "DYNAMIC" else {}))


# ---- Helpers ---------------------------------------------------------------------------------------------------------

FIRST_ID = {"companies": 21_907_334_120, "contacts": 78_314_205_511, "deals": 33_618_402_907, "tickets": 5_912_077_340,
            "activities": 71_440_186_233, "tasks": 71_902_551_870, "segments": 214, "emails": 187_402_331_806,
            "campaigns": 0, "forms": 0}  # fmt: skip
NAME = {"deals": "dealname", "companies": "name", "contacts": "name", "tickets": "subject", "campaigns": "hs_name"}
LINK = {"deals": "deal", "companies": "company", "contacts": "contact", "tickets": "ticket", "campaigns": "campaign"}
LABELLED = ("dealstage", "lifecyclestage", "hs_lead_status", "hs_priority", "hs_campaign_status", "state",
            "hs_task_type", "hs_task_priority", "hs_task_status")  # fmt: skip
TEXTS = {  # Where the title and the text of an activity go
    "NOTE": ("", "hs_note_body"),
    "EMAIL": ("hs_email_subject", "hs_email_text"),
    "CALL": ("hs_call_title", "hs_call_body"),
    "MEETING": ("hs_meeting_title", "hs_internal_meeting_notes"),
}
CARD = ("dealname", "dealstage", "amount", "deal_currency_code", "closedate", "owner", "hs_next_step",
        "closed_lost_reason")  # fmt: skip
CURRENCIES = {c.country: c.currency for c in world.CUSTOMERS}


def _label(value: str | None) -> str:
    """What people see for an internal name."""
    return LABELS.get(value) or str(value or "").replace("_", " ").title()


def _labelled(values: Record) -> Record:
    """Adds the labels, because the screens show them."""
    return values | {f"{p}_label": _label(v) for p, v in values.items() if p in LABELLED}


def _put(db: Db, table: str, record: Record) -> Record:
    """Adds a record. Campaigns and forms have a GUID, everything else has a number."""
    number, name = FIRST_ID[table], record.get("hs_name") or record.get("name", "")
    key = str(number + len(db.rows(table)) * 7_919) if number else str(uuid.uuid5(uuid.NAMESPACE_DNS, name))
    known = {p: v for p, v in record.items() if v not in (None, "")}
    return db.add(table, key, {"hs_object_id": key, **_labelled(known)})


def _set(db: Db, table: str, record: Record, **values: Any) -> Record:
    return db.change(table, record["hs_object_id"], **_labelled(values))


def _shown(record: Record) -> Record:
    return {p: v for p, v in record.items() if not p.endswith("_label")}


def _money(amount: float | None, country: str) -> Record:
    if amount is not None and amount <= 0:
        raise refuse("The amount has to be more than zero.")
    currency = CURRENCIES.get(country, "EUR")
    dollars = round((amount or 0) / RATES[currency])
    return {"amount": amount, "deal_currency_code": currency, "amount_in_home_currency": dollars}


def _ratios(e: Record) -> Record:
    """Open and click rate are shares of what was delivered. The click-through rate is a share of what was opened."""
    parts = zip(RATIOS, ("open", "click", "click"), ("delivered", "delivered", "open"), strict=True)
    return {name: round(100 * e[part] / e[whole], 1) for name, part, whole in parts} if "sent" in e else {}


def _log(db: Db, kind: str, title: str, text: str, at: str, owner: str, links: Record) -> Record:
    """Puts a note, an email, a call or a meeting on the timeline of all that it belongs to."""
    heading, body = TEXTS[kind]
    what = {"type": kind, "hs_timestamp": at, "owner": owner, heading: title, body: text}
    activity = _put(db, "activities", what | links)
    fields = ("notes_last_updated",) if kind == "NOTE" else ("notes_last_updated", "notes_last_contacted")
    for table in ("deals", "contacts", "companies"):
        dates = ("hs_lastmodifieddate", *fields) if table == "deals" else fields
        for r in db.rows(table, **{NAME[table]: links.get(LINK[table]) or "-"}):
            _set(db, table, r, **{p: max(at, r.get(p, "")) for p in dates})
    return activity


def _advance(db: Db, deal: Record, stage: str) -> None:
    """Moves the company and the contact of a deal forward to a lifecycle stage, but never back."""
    for table in ("companies", "contacts"):
        for r in db.rows(table, name=deal.get(LINK[table], "-")):
            if LIFECYCLE.index(r.get("lifecyclestage") or "subscriber") < LIFECYCLE.index(stage):
                _set(db, table, r, lifecyclestage=stage)


def _members(db: Db, segment: Record) -> list[Record]:
    """The contacts of a segment. An active one looks for them every time."""
    if rules := segment.get("filters"):
        return [c for c in db.rows("contacts") if all(_fits(c.get(p), v) for p, v in rules.items())]
    return [c for c in db.rows("contacts") if segment["name"] in c.get("segments", [])]


def _fits(value: object, wanted: str) -> bool:
    """A filter as people write it: a value, or < or > and a number or a date."""
    if wanted[:1] not in ("<", ">"):
        return wanted.casefold() in (str(value).casefold(), _label(str(value)).casefold())
    limit = wanted[1:].strip()
    number = isinstance(value, int | float) and re.fullmatch(r"[\d.]+", limit)
    less = value < float(limit) if number else str(value or "") < limit
    return less == (wanted[0] == "<")


def _weekday(db: Db, offset: int, clock: str = "") -> str:
    """That day, moved off a weekend: back to Friday in the past, on to Monday in the future."""
    weekday = date.fromisoformat(db.day(offset)).weekday()
    day = db.day(offset - max(0, weekday - 4)) if offset < 0 else db.workday(offset)
    return f"{day}T{clock}:00Z" if clock else day


def _coming(db: Db, text: str) -> str:
    try:
        day = date.fromisoformat(text.strip()[:10])
    except ValueError:
        raise refuse(f"'{text}' is not a date. Write it like {db.today.isoformat()}.") from None
    if day < db.today:
        raise refuse(f"{day.isoformat()} is in the past. Give a date from {db.today.isoformat()} on.")
    return day.isoformat()


def _choice(text: str, options: Iterable[str], noun: str) -> str:
    """The internal name of an option. Its label, or a part of either, is enough when it fits only one."""
    folded, names = text.strip().casefold(), {o: (o.casefold(), _label(o).casefold()) for o in options}
    found = [o for o, n in names.items() if folded in n] or [o for o, n in names.items() if folded and folded in str(n)]
    if len(found) != 1:
        raise not_found(f"'{text}' is not one {noun}.", found or names)
    return found[0]


def _deal(db: Db, text: str) -> Record:
    """A deal by name or ID. When several match and only one of them is open, that one is meant."""
    matches = [d for d in db.rows("deals") if text.strip().casefold() in d["dealname"].casefold()]
    is_open = [d for d in matches if not d["dealstage"].startswith("closed")]
    return is_open[0] if len(is_open) == 1 else db.need("deals", text, "dealname", noun="deal")


def _about(db: Db, text: str) -> Record:
    """Links to the deal, company, contact, ticket or campaign with this name."""
    folded, rows = text.strip().casefold(), [(t, r) for t in NAME for r in db.rows(t)]
    near = [(t, r) for t, r in rows if folded in (r["hs_object_id"], r[NAME[t]].casefold(), r.get("email"))]
    near = near or [(t, r) for t, r in rows if folded and folded in r[NAME[t]].casefold()]
    if len(near) != 1:
        names = [r[NAME[t]] for t, r in near[:8]]
        raise not_found(f"{len(near) or 'No'} records match '{text}'. Say which one.", names)
    table, r = near[0]
    return {**pick(r, "company", "contact"), LINK[table]: r[NAME[table]], "about": r[NAME[table]]}


# ---- Tools -----------------------------------------------------------------------------------------------------------

Kind = Annotated[Literal["contacts", "companies", "deals", "tickets"], "What kind of record."]
Amount = Annotated[float | None, "Amount in the currency of the company, if it is known or changes."]
Limit = Annotated[int, "How many records to return at most."]


@system.read("Read campaign data")
def read_campaign_data(
    db: Db, campaign: Annotated[str, "Name of the campaign. Leave empty to compare all of them."] = ""
) -> Record:
    """Get how a marketing campaign does: status, budget and spend, sessions, new and influenced contacts, what a new
    contact costs, and its assets, such as ads, emails, forms and segments. Without a name it compares all campaigns and
    all forms."""
    rows = [_shown(c) for c in db.rows("campaigns")]
    for c in rows:
        c["cost_per_new_contact"] = round(c[SPEND] / c[NEW], 2) if c[NEW] else None
    name = db.need("campaigns", campaign, "hs_name", noun="campaign")["hs_name"] if campaign else ""
    forms = [f for f in db.rows("forms") if name in ("", f.get("campaign"))]
    forms = [{**f, "conversion_rate": round(100 * f["submissions"] / f["views"], 1)} for f in forms]
    if not campaign:
        fields = ("hs_name", "hs_campaign_status", "owner", "hs_start_date", BUDGET, SPEND, NEW, "cost_per_new_contact")
        return {"total": len(rows), "results": [pick(c, *fields) for c in rows], "forms": forms}
    emails = [pick(e, *EMAIL_FIELDS[:4], *COUNTS, *RATIOS) for e in db.rows("emails", campaign=name)]
    segments = db.rows("segments", campaign=name)
    segments = [{"name": s["name"], "contacts": len(_members(db, s)) + s["others"]} for s in segments]
    ads = [dict(zip(("name", "clicks", "contacts", "spend"), ad, strict=True)) for owner, *ad in ADS if owner == name]
    ads = [{**ad, "cost_per_contact": round(ad["spend"] / ad["contacts"], 2)} for ad in ads]
    assets = {"AD_CAMPAIGN": ads, "MARKETING_EMAIL": emails, "FORM": forms, "OBJECT_LIST": segments}
    return {
        "campaign": next(c for c in rows if c["hs_name"] == name),
        "assets": {kind: found for kind, found in assets.items() if found},
        "tasks": [_shown(t) for t in db.rows("tasks", about=name)],
    }


@system.read("Get marketing email analytics")
def get_marketing_email_analytics(
    db: Db, email: Annotated[str, "Only this email. Its name or its subject."] = ""
) -> Record:
    """Compare marketing emails by open rate, click rate, click-through rate and unsubscribes, the best click rate
    first. Also gives the rates of the whole account to compare with, and the emails that are not sent yet."""
    everything = [_shown(e) for e in db.rows("emails")]
    total = {count: sum(e.get(count, 0) for e in everything) for count in COUNTS}
    emails = [_shown(db.need("emails", email, "name", "subject", noun="email"))] if email else everything
    return {
        "whole_account": total | _ratios(total),
        "sent": sorted((e for e in emails if "sent" in e), key=lambda e: -e["clickratio"]),
        "not_sent_yet": [e for e in emails if "sent" not in e],
    }


@system.read("Get deal board")
def get_deal_board(
    db: Db, owner: Annotated[str, 'Only deals of this owner. "me" means the signed-in person.'] = ""
) -> Record:
    """Get the sales pipeline as a board: the deals in each stage with owner, close date and next step, the total of the
    stage, and the weighted amount, which is the total times the chance to win. Use this for "how are sales going?"."""
    who, board = db.person(owner).name if owner else "", []
    for stage, (label, chance) in STAGES.items():
        deals = [d for d in db.rows("deals", dealstage=stage) if who in ("", d["owner"])]
        deals.sort(key=lambda d: -d["amount_in_home_currency"])
        total = sum(d["amount_in_home_currency"] for d in deals)
        cards = [pick(d, *CARD, ENTERED) for d in deals[:6]]
        column = {"dealstage": stage, "label": label, "deals": len(deals), "total_amount": total}
        board.append({**column, "weighted_amount": round(total * chance / 100), "cards": cards})
    totals = {f: sum(column[f] for column in board[:5]) for f in ("deals", "total_amount", "weighted_amount")}
    return {"pipeline": "Sales Pipeline", "currency": "USD", "all_open_stages": totals, "stages": board}


@system.read("Search CRM records")
def search_crm_objects(
    db: Db,
    object_type: Kind,
    query: Annotated[str, "Words that have to appear anywhere in the record."] = "",
    filters: Annotated[
        dict[str, str] | None,
        'Values by property name, for example {"lifecyclestage": "customer", "owner": "me"}. Numbers and dates can '
        'have a < or > in front, for example {"amount": ">50000"}.',
    ] = None,
    limit: Limit = 10,
) -> Record:
    """Find contacts, companies, deals or tickets by words and by properties, such as lifecyclestage, hs_lead_status,
    dealstage, owner, closedate or notes_last_contacted. Covers the people that sales works with. Those who only get
    emails are counted in segments."""
    table = _choice(object_type, NAME, "type of record")
    rows, words = [_shown(r) for r in db.rows(table)], query.casefold().split()
    known = sorted({p for r in rows for p in r})
    for name, wanted in (filters or {}).items():
        name = "owner" if name == "hubspot_owner_id" else name
        if name not in known:
            raise not_found(f"{table.capitalize()} have no property '{name}'.", known)
        wanted = db.person(str(wanted)).name if name == "owner" else str(wanted)
        rows = [r for r in rows if _fits(r.get(name), wanted)]
    rows = [r for r in rows if all(w in str(list(r.values())).casefold() for w in words)]
    results = [{"id": r.pop("hs_object_id"), "properties": r} for r in rows[: max(1, limit)]]
    return {"total": len(rows), "results": results}


@system.read("Get a CRM record")
def get_crm_object(
    db: Db,
    object_type: Kind,
    record: Annotated[str, "Its name, its ID, or the email address of a contact."],
) -> Record:
    """Get one contact, company, deal or ticket with its properties, what it is associated with, its tasks, and its
    timeline of notes, emails, calls and meetings. Use this before a call, or to find out what was said last."""
    table = _choice(object_type, NAME, "type of record")
    found = _deal(db, record) if table == "deals" else db.need(table, record, NAME[table], "email", noun=LINK[table])
    company, name = found.get("company", found.get("name")), found[NAME[table]]
    fields = ("name", "jobtitle", "email", *CARD, "subject", "hs_pipeline_stage")
    near = {t: [pick(r, *fields) for r in db.rows(t, company=company) if r != found] for t in NAME if t != "companies"}
    timeline = db.rows("activities", **{LINK[table]: name})
    if form := found.get("recent_conversion_event_name"):
        timeline.append({"type": "FORM_SUBMISSION", "hs_timestamp": found["createdate"], "form": form})
    timeline.sort(key=lambda a: a["hs_timestamp"], reverse=True)
    return {
        "id": found["hs_object_id"],
        "properties": _shown(found),
        "associations": {"company": company, **{t: rows for t, rows in near.items() if rows}},
        "tasks": [_shown(t) for t in db.rows("tasks", about=name)],
        "timeline": timeline[:8],
    }


@system.read("Search communications")
def search_communications(
    db: Db, query: Annotated[str, "Words to look for, for example dock or second offer."], limit: Limit = 10
) -> Record:
    """Search the content of notes, emails, calls and meetings, the latest first. Use this when the user remembers what
    was said, but not where, or asks what customers say about something."""
    words = query.casefold().split()
    hits = [a for a in db.rows("activities") if words and all(w in str(list(a.values())).casefold() for w in words)]
    hits.sort(key=lambda a: a["hs_timestamp"], reverse=True)
    return {"total": len(hits), "results": hits[: max(1, limit)]}


@system.read("Query segments")
def query_segments(
    db: Db, segment: Annotated[str, "Name of the segment. Leave empty to list all of them."] = "", limit: Limit = 15
) -> Record:
    """List the segments, which used to be called lists, with their type and size. With a name, also shows the contacts
    that sales works with. DYNAMIC segments fill themselves, MANUAL ones are filled by hand."""
    results = []
    for s in [db.need("segments", segment, "name", noun="segment")] if segment else db.rows("segments"):
        people = _members(db, s)
        shown = pick(s, "name", "processingType", "description", "filters", "campaign")
        results.append({"listId": s["hs_object_id"], **shown, "size": len(people) + s["others"]})
        if segment:
            fields = ("name", "jobtitle", "company", "email", "hs_email_optout")
            results[0]["contacts"] = [pick(c, *fields) for c in people[: max(1, limit)]]
    return {"total": len(results), "results": results}


@system.read("Get user details")
def get_user_details(db: Db, user: Annotated[str, 'A colleague. "me" means the signed-in person.'] = "me") -> Record:
    """Get who somebody is in HubSpot and what is waiting for them: overdue tasks, tasks due today and later, the open
    deals that they own, and the deals that they collaborate on. Use this for "what do I have to do?"."""
    who, today = db.person(user), db.today.isoformat()
    tasks: dict[str, list[Record]] = {"overdue": [], "due_today": [], "upcoming": []}
    for t in sorted(db.rows("tasks", owner=who.name), key=lambda t: t["hs_timestamp"]):
        due, is_open = t["hs_timestamp"][:10], t["hs_task_status"] != "COMPLETED"
        if is_open:
            tasks["overdue" if due < today else "due_today" if due == today else "upcoming"].append(_shown(t))
    deals = [d for d in db.rows("deals") if not d["dealstage"].startswith("closed")]
    return {
        "user": {"name": who.name, "email": who.email, "jobtitle": who.job, "team": who.department},
        "tasks": tasks,
        "deals_owned": [pick(d, *CARD) for d in deals if d["owner"] == who.name],
        "deals_collaborating_on": [pick(d, *CARD) for d in deals if who.name in d["collaborators"]],
    }


@system.write("Create or update contact", idempotent=True)
def create_or_update_contact(
    db: Db,
    contact: Annotated[str, "Name, email address or ID of the contact. For a new one, the email address."],
    properties: Annotated[
        dict[str, str],
        "Values by property name: lifecyclestage, hs_lead_status, jobtitle, phone or owner. A new contact also needs "
        'firstname, lastname and company. For example {"hs_lead_status": "CONNECTED"}.',
    ],
) -> Record:
    """Change a contact, such as its lead status after a call, its lifecycle stage or its owner. With an email address
    that HubSpot doesn't know yet, it creates a contact at a company. A lifecycle stage only moves forward. To move it
    back, clear it first with an empty value."""
    email, values = contact.strip().lower(), {name.strip(): str(value).strip() for name, value in properties.items()}
    is_new = bool(re.fullmatch(r"\S+@\S+\.\S+", email)) and not db.rows("contacts", email=email)
    who = [values.pop(name, "") for name in ("firstname", "lastname", "company")]
    if is_new:
        if not all(who):
            raise refuse(f"{email} is new, so it needs a firstname, a lastname and a company.")
        company = db.need("companies", who[2], "name", "domain", noun="company")
        found = {"name": f"{who[0]} {who[1]}", "email": email, "company": company["name"], "owner": company["owner"]}
        found |= {"lifecyclestage": "lead", "hs_lead_status": "NEW", "hs_email_optout": False, "createdate": db.now}
        if db.rows("contacts", name=found["name"]):
            raise refuse(f"{found['name']} is a contact already, with another email address. Update that one.")
    else:
        found = db.need("contacts", contact, "name", "email", noun="contact")
        if any(who):
            raise refuse(
                f"{found['name']} at {found['company']} is a contact already. Name and company stay as they are."
            )
    for name, value in values.items():
        if name not in ("lifecyclestage", "hs_lead_status", "jobtitle", "phone", "owner"):
            raise refuse(f"'{name}' can't be set here. Try lifecyclestage, hs_lead_status, jobtitle, phone or owner.")
        if name == "owner":
            values[name] = db.person(value).name
        if name == "hs_lead_status":
            values[name] = _choice(value, LEAD_STATUS, "lead status")
        if name == "lifecyclestage" and value:
            values[name], now = _choice(value, LIFECYCLE, "lifecycle stage"), found.get(name) or "subscriber"
            if LIFECYCLE.index(values[name]) < LIFECYCLE.index(now):
                raise refuse(f"A lifecycle stage only moves forward, and this one is {_label(now)}. Clear it first.")
    if is_new:
        return {"message": f"Created {found['name']}.", "contact": _shown(_put(db, "contacts", found | values))}
    before = {name: found.get(name) for name, value in values.items() if found.get(name) != value}
    if not before:
        raise refuse(f"{found['name']} has these values already.")
    changed = _set(db, "contacts", found, **values)
    return {"message": f"Updated {found['name']}.", "before": before, "contact": _shown(changed)}


@system.write("Create deal")
def create_deal(
    db: Db,
    dealname: Annotated[str, "What it is about, for example 12 meeting rooms for Fabrikam."],
    company: Annotated[str, "Name of the company."],
    contact: Annotated[str, "Name of the contact who buys, if there is one."] = "",
    amount: Amount = None,
    closedate: Annotated[str, "Expected close date. Leave empty for the end of this month."] = "",
    dealstage: Annotated[str, "Open stage to start in."] = "appointmentscheduled",
) -> Record:
    """Create a deal in the sales pipeline for a company. It belongs to the owner of the company, and moves the company
    and the contact on to the lifecycle stage opportunity."""
    where, name = db.need("companies", company, "name", "domain", noun="company"), dealname.strip()[:200]
    who = db.need("contacts", contact, "name", "email", noun="contact")["name"] if contact else None
    stage = _choice(dealstage, STAGES, "deal stage")
    if not name or stage.startswith("closed") or db.rows("deals", dealname=name):
        raise refuse("A new deal needs an open stage and a name that no other deal has.")
    month_end = db.today.replace(day=monthrange(db.today.year, db.today.month)[1]).isoformat()
    deal = {"dealname": name, "dealstage": stage, **_money(amount, where["country"]), "company": where["name"]}
    deal |= {"closedate": _coming(db, closedate) if closedate else month_end, "contact": who, "owner": where["owner"]}
    deal |= dict.fromkeys(("createdate", ENTERED, "hs_lastmodifieddate"), db.now)
    created = _put(db, "deals", deal | {"collaborators": []})
    _advance(db, created, "opportunity")
    return {"message": f"Created '{name}' for {where['owner']}.", "deal": _shown(created)}


@system.write("Move deal", idempotent=True)
def move_deal(
    db: Db,
    deal: Annotated[str, "Name or ID of the deal."],
    dealstage: Annotated[str, "New stage, such as contractsent or Contract sent. Leave empty to keep the stage."] = "",
    amount: Amount = None,
    closedate: Annotated[str, "New close date, if it changes."] = "",
    hs_next_step: Annotated[str, "What happens next, in a few words."] = "",
    closed_lost_reason: Annotated[str, "Why the deal is lost. Needed for closedlost."] = "",
) -> Record:
    """Move a deal to another stage of the board, or change its amount, close date or next step. Closing a deal sets the
    close date to today. A won deal makes the company a customer. A lost one needs a reason."""
    found = _deal(db, deal)
    name, old = found["dealname"], found["dealstage"]
    stage = _choice(dealstage, STAGES, "deal stage") if dealstage else old
    closing, country = stage.startswith("closed"), db.rows("companies", name=found["company"])[0]["country"]
    values = _money(found.get("amount") if amount is None else amount, country)
    if old.startswith("closed") and (stage == old or not (closing or closedate)):
        raise refuse(f"'{name}' is closed. To open it again, give it an open stage and a new close date.")
    if stage == "closedlost" and not closed_lost_reason.strip():
        raise refuse("Closed lost needs a closed_lost_reason. Ask the user why the deal is lost.")
    if stage in ("contractsent", "closedwon") and not values["amount"]:
        raise refuse(f"'{name}' has no amount. {_label(stage)} needs one.")
    if stage != old:
        values |= {"dealstage": stage, ENTERED: db.now}
    if closing or closedate:
        values["closedate"] = db.today.isoformat() if closing else _coming(db, closedate)
    if hs_next_step.strip():
        values["hs_next_step"] = hs_next_step.strip()[:255]
    if stage == "closedlost":
        values["closed_lost_reason"] = closed_lost_reason.strip()[:255]
    if all(found.get(p) == value for p, value in values.items()):
        raise refuse(f"'{name}' is in {_label(stage)} already, with these values.")
    changed = _set(db, "deals", found, **values, hs_lastmodifieddate=db.now)
    if stage == "closedwon":
        _advance(db, changed, "customer")
    moved = f"Moved '{name}' from {_label(old)} to {_label(stage)}." if stage != old else f"Updated '{name}'."
    before = {p: found.get(p) for p, value in values.items() if found.get(p) != value}
    return {"message": moved, "before": before, "deal": _shown(changed)}


@system.write("Create note")
def create_note(
    db: Db,
    record: Annotated[str, "Name of the deal, company, contact or ticket that it belongs to."],
    hs_note_body: Annotated[str, "What to remember, as the person would write it."],
) -> Record:
    """Add a note to the timeline of a deal, a company, a contact or a ticket, in the name of the signed-in person."""
    links = _about(db, record)
    if "campaign" in links or not hs_note_body.strip():
        raise refuse("A note needs a text and a deal, company, contact or ticket. For a campaign, create a task.")
    note = _log(db, "NOTE", "", hs_note_body.strip()[:5000], db.now, db.me.name, links)
    return {"message": f"Added a note to {links['about']}.", "note": note}


@system.write("Create task")
def create_task(
    db: Db,
    hs_task_subject: Annotated[str, "What has to be done, as short as on a list."],
    record: Annotated[str, "Name of the deal, company, contact, ticket or campaign that it belongs to."],
    due_date: Annotated[str, "Day when it is due, for example 2027-01-08."],
    owner: Annotated[str, 'Who has to do it. "me" means the signed-in person.'] = "me",
    hs_task_type: Annotated[Literal["TODO", "CALL", "EMAIL"], "Kind of task."] = "TODO",
    hs_task_priority: Annotated[Literal["LOW", "MEDIUM", "HIGH"], "How urgent it is."] = "MEDIUM",
) -> Record:
    """Create a task for the signed-in person or a colleague, on a deal, company, contact, ticket or campaign."""
    if not hs_task_subject.strip():
        raise refuse("The task needs a title.")
    kind = _choice(hs_task_type, ("TODO", "CALL", "EMAIL"), "type of task")
    priority = _choice(hs_task_priority, ("LOW", "MEDIUM", "HIGH"), "priority")
    what = {"hs_task_subject": hs_task_subject.strip()[:200], "hs_task_type": kind, "hs_task_priority": priority}
    when = {"hs_task_status": "NOT_STARTED", "hs_timestamp": f"{_coming(db, due_date)}T17:00:00Z"}
    task = _put(db, "tasks", {**what, **when, "owner": db.person(owner).name, **_about(db, record)})
    return {"message": f"Created a task for {task['owner']}.", "task": _shown(task)}


@system.write("Complete task")
def complete_task(db: Db, task: Annotated[str, "Title or ID of the task. Part of the title is enough."]) -> Record:
    """Mark a task as completed. Offer this when the user has done or decided what the task was about."""
    found = db.need("tasks", task, "hs_task_subject", noun="task")
    if found["hs_task_status"] == "COMPLETED":
        raise refuse(f"'{found['hs_task_subject']}' is completed already.")
    changed = _set(db, "tasks", found, hs_task_status="COMPLETED")
    return {"message": f"Completed '{found['hs_task_subject']}'.", "task": _shown(changed)}


@system.write("Add to segment", idempotent=True)
def add_to_segment(
    db: Db,
    segment: Annotated[str, "Name of a static segment, for example Desk Dock waiting list."],
    contacts: Annotated[list[str], "Names or email addresses of the contacts."],
) -> Record:
    """Add contacts to a static segment, which used to be called a list. Active segments fill themselves from their
    filters, so nobody can be added to them by hand."""
    found = db.need("segments", segment, "name", noun="segment")
    if "filters" in found:
        rule = " and ".join(f"{p} is {v}" for p, v in found["filters"].items())
        raise refuse(f"'{found['name']}' is an active segment. It fills itself with every contact whose {rule}.")
    people = [db.need("contacts", c, "name", "email", noun="contact") for c in contacts]
    new = [c for c in people if found["name"] not in c.get("segments", [])]
    if not new:
        raise refuse(f"They are all in '{found['name']}' already.")
    for c in new:
        _set(db, "contacts", c, segments=[*c.get("segments", []), found["name"]])
    return {
        "message": f"Added {len(new)} to '{found['name']}'.",
        "size": len(_members(db, found)) + found["others"],
        "added": [c["name"] for c in new],
        "unsubscribed_and_get_no_emails": [c["name"] for c in people if c["hs_email_optout"]],
    }
