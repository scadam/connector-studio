"""Salesforce, as a demo: accounts, opportunities and the forecast, with the activities, leads and cases around them."""

from __future__ import annotations

import re
import string
from collections.abc import Iterable
from datetime import date, timedelta
from itertools import pairwise
from typing import Annotated, Literal

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import CITY_POWER, SEAT

HEADSETS = "Fabrikam - 620 headsets for service engineers"
STAGES = {  # Probability and forecast category
    "Prospecting": (10, "Pipeline"),
    "Qualification": (10, "Pipeline"),
    "Needs Analysis": (20, "Pipeline"),
    "Value Proposition": (50, "Pipeline"),
    "Id. Decision Makers": (60, "Pipeline"),
    "Perception Analysis": (70, "Best Case"),
    "Proposal/Price Quote": (75, "Best Case"),
    "Negotiation/Review": (90, "Commit"),
    "Closed Won": (100, "Closed"),
    "Closed Lost": (0, "Omitted"),
}
# The stages that these records use. A board with all ten would be too wide for most screens.
BOARD = ("Prospecting", "Needs Analysis", "Proposal/Price Quote", "Negotiation/Review", "Closed Won", "Closed Lost")
LOSS_REASONS = ("Price", "Lost to Competitor", "No Budget / Lost Funding", "No Decision / Non-Responsive", "Other")
LEAD_STATUS = ("Open - Not Contacted", "Working - Contacted", "Closed - Converted", "Closed - Not Converted")

system = System(
    id="salesforce",
    product="Salesforce",
    vendor="Salesforce, Inc.",
    area="Sales and marketing",
    segment="enterprise",
    about="Follow customers from the first lead to the signed order, with a forecast that everybody can check.",
    terms=(
        "An account is a company, a contact is a person there, and an opportunity is a possible sale. The stage of an "
        "opportunity sets its probability and forecast category. A lead is somebody who isn't an account yet. Tasks, "
        "calls, emails and events are activities. Totals are in US dollars, the corporate currency."
    ),
    screens=(
        Screen(
            "Opportunities",
            "opportunities",
            (
                Column("Opportunity Name", "Name", under="NextStep"),
                Column("Amount (USD)", "convertedAmount", "money"),
                Column("Close Date", "CloseDate", "date"),
                Column("Opportunity Owner", "Owner.Name", "person"),
                Column("Forecast Category", "ForecastCategoryName", "status"),
            ),
            group="StageName",
            order=BOARD,
            board=True,
            sort="-LastModifiedDate",
        ),
        Screen(
            "Accounts",
            "accounts",
            (
                Column("Account Name", "Name", under="Industry"),
                Column("Type", "Type", "status"),
                Column("Billing City", "BillingCity"),
                Column("Account Owner", "Owner.Name", "person"),
                Column("Last Activity", "LastActivityDate", "date"),
            ),
            sort="Name",
        ),
        Screen(
            "Contacts",
            "contacts",
            (
                Column("Name", "Name", under="Title"),
                Column("Account Name", "Account.Name"),
                Column("Email", "Email", under="Phone"),
                Column("Last Activity", "LastActivityDate", "date"),
            ),
            sort="Name",
        ),
        Screen(
            "Activities",
            "activities",
            (
                Column("Subject", "Subject", under="What.Name"),
                Column("Name", "Who.Name"),
                Column("Assigned To", "Owner.Name", "person"),
                Column("Date", "ActivityDate", "date"),
                Column("Status", "Status", "status"),
                Column("Priority", "Priority", "status"),
            ),
            group="ActivitySubtype",
            order=("Task", "Event", "Call", "Email"),
            sort="-ActivityDate",
        ),
        Screen(
            "Leads",
            "leads",
            (
                Column("Name", "Name", under="Title"),
                Column("Company", "Company", under="LeadSource"),
                Column("Lead Status", "Status", "status"),
                Column("Rating", "Rating", "status"),
                Column("Lead Owner", "Owner.Name", "person"),
            ),
            sort="-CreatedDate",
        ),
    ),
    asks=(
        Ask("I'm about to call Graham Holt. Brief me on his company.", "get_account_briefing", {"account": CITY_POWER}),
        Ask("Which opportunities slipped or went quiet?", "get_pipeline_inspection"),
        Ask("How does the forecast look for this quarter and the next one?", "get_forecast"),
        Ask("How much business is waiting for the Room Bar 2?", "query_opportunities", {"search": "Room Bar 2"}),
        Ask("What do I still have to do in Salesforce?", "list_tasks"),
        Ask("Which customers are waiting for Desk Docks?", "find", {"search": "dock"}),
        Ask("What is holding up the headset order from Fabrikam?", "get_opportunity", {"opportunity": HEADSETS}),
        Ask(
            "Give Fabrikam 12 percent off the headsets and move the deal to negotiation.",
            "update_opportunity",
            {
                "opportunity": HEADSETS,
                "stage": "Negotiation/Review",
                "amount": 103_118.40,
                "next_step": "Send Ola Nwosu the contract with 12 percent off.",
            },
        ),
        Ask(
            "Log my call with Graham: he can wait one more week for the report.",
            "log_activity",
            {
                "related_to": f"{CITY_POWER} - 28 meeting rooms",
                "subject": "One more week for the report",
                "comments": "Graham can wait one more week. After that he loses his installers to another site.",
                "contact": "Graham Holt",
            },
        ),
        Ask(
            "Turn the lead from Proseware into an opportunity for 11 meeting rooms.",
            "convert_lead",
            {"lead": "Hannah Prewett", "opportunity_name": "11 meeting rooms"},
        ),
    ),
    skill=Skill(
        name="accounts-and-pipeline",
        description=(
            "Use when the user asks about customers, opportunities, the pipeline or the forecast in Salesforce, wants "
            "to prepare for a meeting with a customer, or wants to update an opportunity, log a call, create a task or "
            "a contact, or convert a lead."
        ),
        body="""Help the person prepare for customers and keep the pipeline honest in Salesforce.

## Find out

- Before a meeting: call `get_account_briefing`. Start with the next event and what to watch out for. Then give the
  open opportunities, open tasks and cases, and who is who.
- "How does the quarter look?": call `get_forecast`. Compare Closed Only with the quota first, then Commit and Best
  Case.
- "What is at risk?": call `get_pipeline_inspection`, and say why each opportunity is on the list.
- Why a deal is stuck: call `get_opportunity` and read the latest calls and emails. The reason is usually there.
- "What do I have to do?": call `list_tasks`. For the deals that the person sponsors, call `query_opportunities` with
  the person "me".
- Who is interested, and what a campaign brought: call `query_leads`.
- If you have only a name or a word, call `find`. It also finds cases and campaigns.

## Change something

1. Find the record first. One account can have several opportunities, so use the exact name.
2. Say what will change, from what to what. A new stage also changes the probability and the forecast. Wait for the
   person to agree.
3. Call `update_opportunity`, `create_opportunity`, `create_task`, `create_contact` or `convert_lead`.
4. Closed Lost needs a reason. Ask for it. Never guess it.
5. After a call or a meeting, offer to log it with `log_activity` and to set the next step. When a task is done with
   that, offer `complete_task`.

## How to answer

- Lead with the answer. Then list at most seven records, each with its owner, amount and close date.
- Give amounts in the currency of the customer, and totals in US dollars.
- Say "pushed twice, quiet for 34 days" instead of only giving dates.""",
    ),
    tones={
        **dict.fromkeys(("Closed", "Customer - Direct", "Closed - Converted", "Completed"), "ok"),
        **dict.fromkeys(("Best Case", "Prospect", "Open - Not Contacted", "In Progress"), "info"),
        **dict.fromkeys(("Commit", "Warm", "Working - Contacted", "Waiting on someone else"), "warn"),
        **dict.fromkeys(("Hot", "High", "Omitted"), "stop"),
        **dict.fromkeys(("Pipeline", "Cold", "Closed - Not Converted", "Not Started", "Normal", "Low"), "calm"),
    },
)

# What one US dollar buys, and what each account executive should sell in a quarter, in dollars.
RATES = {"USD": 1, "GBP": 0.79, "EUR": 0.92, "CHF": 0.88, "SGD": 1.34, "CAD": 1.37}
QUOTAS = {"Priya Raman": 180_000, "Isaiah Langer": 230_000, "Marcus Lee": 480_000, "Sofia Keller": 120_000}

# Account, name, stage, amount in the currency of the account, close dates from the first to the current one, created,
# in this stage since, next step or the reason why it was lost. Dates are days from today.
OPPORTUNITIES = (
    (CITY_POWER, "28 meeting rooms", "Negotiation/Review", 86_240, (-55, -21, 12), -96, -20,
     "Decide who may read the penetration test. Graham Holt signs after that."),
    (CITY_POWER, "180 headsets for field crews", "Closed Lost", 25_740, (-77,), -112, -77, "Lost to Competitor"),
    ("Northwind Traders", "340 headsets for the depots", "Negotiation/Review", 48_960, (3,), -44, -6,
     "Dana Whitfield signs when her lawyer has read the terms."),
    ("Northwind Traders", "51 meeting rooms", "Closed Won", 113_900, (-95,), -188, -95, ""),
    ("Northwind Traders", "31 door displays", "Closed Won", 6_343, (-40,), -63, -40, ""),
    ("Relecloud", "Presence sensors in three towers", "Proposal/Price Quote", 121_900, (24,), -71, -13,
     "Call Wei Ling Tan after her budget meeting. She has a second offer."),
    ("Relecloud", "88 meeting rooms", "Closed Won", 314_600, (-130,), -241, -130, ""),
    ("Margie's Travel", "Headsets and webcams for 60 agents", "Needs Analysis", 16_900, (-14, 19), -83, -58,
     "Find out whether the budget is free again."),
    ("Fabrikam", "620 headsets for service engineers", "Proposal/Price Quote", 117_180, (4,), -61, -8,
     "Ola Nwosu signs if she gets 12 percent off. Somebody has to decide that."),
    ("Fabrikam", "Room Bar 2 for the Chicago headquarters", "Needs Analysis", 118_915, (81,), -38, -15,
     "Show the new bar next to the old one before Greta Lindqvist plans her budget."),
    ("Fabrikam", "22 meeting rooms in Milwaukee", "Closed Lost", 61_300, (-35,), -102, -35, "Lost to Competitor"),
    ("Adventure Works Cycles", "120 desk docks and displays", "Proposal/Price Quote", 72_960, (-10, 26), -57, -24,
     "Promise Renata Solberg a day for the docks. Only 38 are in stock."),
    ("Bellows College", "42 classrooms", "Closed Won", 112_980, (-16,), -140, -16, ""),
    ("Bellows College", "Room Bar 2 for the library", "Needs Analysis", 11_192, (92,), -9, -2,
     "Count the group rooms with Tessa Lindholm."),
    ("Woodgrove Bank", "Room Bar 2 for five floors", "Proposal/Price Quote", 201_312, (68,), -21, -9,
     "Quote the bar with two speakers as soon as the bundle has a price."),
    ("Woodgrove Bank", "120 meeting rooms", "Closed Won", 338_400, (-48,), -203, -48, ""),
    ("Humongous Insurance", "64 meeting rooms", "Closed Won", 187_450, (-9,), -118, -9, ""),
    ("Humongous Insurance", "260 displays for the claims teams", "Negotiation/Review", 98_540, (17,), -46, -5,
     "Agree on two delivery dates with Oliver Brandt."),
    ("Tailspin Toys", "85 desk docks", "Closed Won", 19_465, (-19,), -37, -19, ""),
    ("Tailspin Toys", "14 meeting rooms in Austin", "Needs Analysis", 31_584, (-40, -6), -88, -52,
     "Get fifteen minutes with Lucia Alvarez. Ben Tran can't decide this alone."),
    ("Fourth Coffee", "75 headsets for shop managers", "Closed Lost", 19_420, (-22,), -70, -22, "Price"),
    ("Alpine Ski House", "9 meeting rooms", "Closed Won", 22_900, (-26,), -79, -26, ""),
    ("Alpine Ski House", "Door displays for four hotels", "Prospecting", 10_960, (87,), -11, -11,
     "Ask Matthias Gruber for the floor plans of the hotels."),
    ("Lucerne Publishing", "110 headsets for the newsroom", "Proposal/Price Quote", 18_300, (-46, -11), -74, -47,
     "Call Noemi Frei. She didn't answer the last two emails."),
    ("Wide World Importers", "36 meeting rooms in Rotterdam", "Proposal/Price Quote", 84_700, (40,), -58, -12,
     "Let Pieter Bakker talk to Northwind Traders about their rooms."),
    ("Wide World Importers", "150 desk docks", "Negotiation/Review", 31_600, (-10, 22), -45, -7,
     "Book 150 docks from the next delivery. Pieter Bakker takes them all at once."),
    ("Wide World Importers", "130 displays for the new office", "Closed Won", 45_300, (-55,), -101, -55, ""),
)  # fmt: skip

# Who works on an opportunity, apart from its owner.
TEAMS = {
    "28 meeting rooms": {SEAT: "Executive Sponsor", "Felix Andersson": "Pre-Sales Consultant"},
    "620 headsets for service engineers": {SEAT: "Executive Sponsor", "Priya Raman": "Sales Manager"},
    "Room Bar 2 for five floors": {SEAT: "Executive Sponsor", "Lidia Holloway": "Pre-Sales Consultant"},
}

# Kind, opportunity, contact, day, subject, what was said. The last two are still to come.
ACTIVITIES = (
    ("Event", "28 meeting rooms", "Graham Holt", -34, "Walk through the rooms in Leeds",
     "Six long rooms need a second speaker. Graham wants bars and door displays from one supplier."),
    ("Email", "28 meeting rooms", "Graham Holt", -20, "Re: Offer for 28 rooms",
     "Graham is fine with 86,240 pounds. He signs once information security agrees."),
    ("Event", "28 meeting rooms", "Nadine Ashworth", -6, "Questions from information security",
     "Nadine has to read the latest penetration test before anything goes on their network."),
    ("Call", "28 meeting rooms", "Graham Holt", -1, "When does the report come?",
     "Graham holds his installers for two more weeks. Felix has the report, but nobody has said what we may share."),
    ("Call", "340 headsets for the depots", "Dana Whitfield", -2, "Terms are with the lawyer",
     "Price and delivery are agreed. Dana expects the terms back in a day or two."),
    ("Call", "51 meeting rooms", "Imran Shah", -28, "A week after the last room",
     "All 51 rooms are in use. Imran offers to tell other customers how it went."),
    ("Call", "Presence sensors in three towers", "Wei Ling Tan", -8, "A second offer",
     "The other one is 8 percent cheaper, but needs gateways on every floor. She decides after her budget meeting."),
    ("Email", "Headsets and webcams for 60 agents", "Margie Doyle", -41, "Re: Offer for your agents",
     "Margie likes the headset. She can't spend anything until her books are closed."),
    ("Event", "620 headsets for service engineers", "Ola Nwosu", -12, "Two weeks with 20 engineers",
     "18 of 20 want to keep the headset. Two found it heavy under a helmet."),
    ("Email", "620 headsets for service engineers", "Ola Nwosu", -2, "Re: Your offer",
     "Ola signs right away with 12 percent off. Otherwise she spreads the order over two years."),
    ("Call", "Room Bar 2 for the Chicago headquarters", "Greta Lindqvist", -5, "Greta wants to compare",
     "She can wait until the new bar is on sale, but she has to see one before she plans her budget."),
    ("Call", "120 desk docks and displays", "Renata Solberg", -10, "New date for the docks",
     "We have 38 docks and she needs 120. Renata waits for the next delivery if we name a day."),
    ("Call", "Room Bar 2 for the library", "Tessa Lindholm", -2, "First call with the library",
     "Eight group rooms, all with glass walls. Tessa saw our film and asked for the new bar."),
    ("Event", "Room Bar 2 for five floors", "Helena Ruiz", -9, "Last day of the beta test",
     "Helena wants the new bar on all five floors. Arjun asks whether the old ones can move to the branches."),
    ("Call", "Room Bar 2 for five floors", "Helena Ruiz", -3, "One price for the bundle",
     "Helena needs a single price for a bar with two speakers. I promised it with the final price list."),
    ("Call", "260 displays for the claims teams", "Colette Dubois", -5, "Delivery in two parts",
     "Colette has room for 130 boxes at a time. She takes the second half two weeks later."),
    ("Call", "75 headsets for shop managers", "Yara Costa", -23, "She took the cheaper one",
     "The shops pay for headsets themselves, so the price decided. Yara wants to hear from us again next year."),
    ("Email", "14 meeting rooms in Austin", "Ben Tran", -34, "Re: 14 rooms",
     "Ben likes the idea. Lucia wants to see what the rooms cost over five years before she talks to us."),
    ("Event", "Door displays for four hotels", "Matthias Gruber", world.TRIP_START + 1, "Roadmap in the Munich office",
     f"{SEAT} showed what comes next. Matthias asked for door displays in four hotels."),
    ("Email", "110 headsets for the newsroom", "Noemi Frei", -29, "Second try", "Sent the offer again. No answer."),
    ("Event", "36 meeting rooms in Rotterdam", "Pieter Bakker", -15, "Tour of the new building",
     "36 rooms on four floors. Pieter wants to hear from a customer who has used our rooms for a while."),
    ("Call", "150 desk docks", "Pieter Bakker", -10, "The docks come later", "Pieter agrees, if all 150 come at once."),
    ("Event", "28 meeting rooms", "Graham Holt", 3, "Call about the security review",
     f"With Nadine Ashworth and {SEAT}. They want to know what they get to read, and when."),
    ("Event", "340 headsets for the depots", "Dana Whitfield", world.LONDON_MOVE - 7, "Visit to the London demo room",
     "Has to happen before the office moves. The demo room is packed a few days later."),
)  # fmt: skip

# Owner, opportunity, contact, due, priority, status, who asked for it, subject, details
TASKS = (
    (SEAT, "28 meeting rooms", "Nadine Ashworth", -1, "High", "Not Started", "Priya Raman",
     "Decide what to share of the penetration test", "Felix can send a short version the same day."),
    (SEAT, "620 headsets for service engineers", "Ola Nwosu", 1, "High", "Not Started", "Isaiah Langer",
     "Decide on 12 percent off for Fabrikam", "117,180 dollars at list price, 103,118.40 with the discount."),
    (SEAT, "Room Bar 2 for five floors", "Helena Ruiz", 4, "Normal", "Not Started", "Marcus Lee",
     "Give Helena Ruiz a date for the Room Bar 2", "Certification is late, so check with Irvin Sayers first."),
    (SEAT, "Door displays for four hotels", "Matthias Gruber", 9, "Low", "In Progress", "Sofia Keller",
     "Send Matthias Gruber the roadmap from Munich", "Without the prices. He shows it to his hotel managers."),
    ("Priya Raman", "Headsets and webcams for 60 agents", "Margie Doyle", -8, "Normal", "Not Started", "Priya Raman",
     "Ask Margie Doyle about her budget", "Her books should be closed by now."),
    ("Isaiah Langer", "120 desk docks and displays", "Renata Solberg", 2, "High", "In Progress", "Isaiah Langer",
     "Book 120 docks from the next delivery", "600 come in three weeks. Daniel Osei keeps the list."),
    ("Marcus Lee", "14 meeting rooms in Austin", "Lucia Alvarez", -12, "High", "Not Started", "Priya Raman",
     "Work out what 14 rooms cost over five years", "Lucia Alvarez won't meet us without it."),
    ("Marcus Lee", "Room Bar 2 for five floors", "Helena Ruiz", 6, "High", "Waiting on someone else", "Marcus Lee",
     "Quote 96 bars with 192 speakers", "Lidia Holloway still works on the price of the bundle."),
    ("Sofia Keller", "110 headsets for the newsroom", "Noemi Frei", -4, "High", "Not Started", "Priya Raman",
     "Call Noemi Frei instead of writing", "Look at her open case first. She asked something and never heard back."),
)  # fmt: skip

LEAD_FIELDS = ("Name", "Title", "Company", "City", "Country", "Status", "LeadSource", "Campaign.Name", "Rating",
               "CreatedDate", "Owner.Name", "Description")  # fmt: skip
LEADS = (
    ("Hannah Prewett", "Office Manager", "Proseware", "London", "United Kingdom", "Working - Contacted",
     "Advertisement", "Quiet offices", "Hot", -8, "Priya Raman", "New office in four months. Asks for the Room Bar 2."),
    ("Chloe Bergevin", "IT Buyer", "A. Datum Corporation", "Toronto", "Canada", "Working - Contacted", "Web", None,
     "Hot", -5, "Marcus Lee", "Asks for 200 docks. She knows that the next delivery comes in three weeks."),
    ("Victor Haldane", "Plant Manager", "Fabrikam", "Milwaukee", "United States", "Open - Not Contacted",
     "Advertisement", "Quiet offices", "Hot", -2, "Isaiah Langer", "Not happy with the rooms he just got elsewhere."),
    ("Derek Vosburgh", "Office Director", "First Up Consultants", "Chicago", "United States", "Open - Not Contacted",
     "Advertisement", "Quiet offices", "Warm", -6, "Isaiah Langer", "One open floor, 90 people. Read our guide twice."),
    ("Curtis Blakemore", "Plant Manager", "VanArsdel", "Detroit", "United States", "Open - Not Contacted",
     "Advertisement", "Quiet offices", "Warm", -7, "Isaiah Langer", "Has a meeting room right next to the press shop."),
    ("Joanne Whitlow", "Head of Branches", "Woodgrove Bank", "Boston", "United States", "Working - Contacted",
     "Employee Referral", None, "Warm", -12, "Marcus Lee", "40 branches. Helena Ruiz told her about the beta test."),
    ("Tessa Lindholm", "Library Director", "Bellows College", "Boston", "United States", "Closed - Converted",
     "Advertisement", "Quiet offices", "Hot", -11, "Isaiah Langer", "Group rooms with glass walls. Too much echo."),
    ("Melissa Grantham", "Partner Manager", "The Phone Company", "Seattle", "United States", "Closed - Not Converted",
     "Web", None, "Cold", -33, "Marcus Lee", "Wants to resell, not to buy. Passed on to Priya Raman."),
)  # fmt: skip

CASE_FIELDS = ("Account.Name", "Contact.Name", "Subject", "Status", "Priority", "Origin", "Owner.Name", "CreatedDate",
               "Description")  # fmt: skip
CASES = (
    ("Wide World Importers", "Anouk Visser", "Three displays have the wrong plug", "Closed", "Medium", "Phone",
     "Oliver Brandt", -37, "Swapped the cables. The warehouse now checks the country first."),
    ("Lucerne Publishing", "Noemi Frei", "Does the headset work with our recording software?", "New", "Medium", "Web",
     "Kenji Mori", -31, "Nobody has answered yet."),
    ("Woodgrove Bank", "Arjun Patel", "Echo in the long boardroom", "On Hold", "Medium", "Phone", "Johanna Lorenz", -18,
     "The room is 36 feet long. Firmware 2.1 fixes it. They are first in line for it."),
    ("Fabrikam", "Greta Lindqvist", "Two headsets are empty after four hours", "Working", "Medium", "Email",
     "Rosalind Meyer", -10, "Both come from the same batch. New ones are on the way."),
    ("Tailspin Toys", "Ben Tran", "85 desk docks have not arrived", "On Hold", "High", "Phone", "Samira Nasser", -6,
     "Only 38 docks are in stock. His ship from the next delivery, in about three weeks."),
    (CITY_POWER, "Nadine Ashworth", "Please send your latest penetration test", "Escalated", "High", "Email",
     "Felix Andersson", -6, "The report is ready. Nobody has decided what a customer may read."),
    ("Northwind Traders", "Imran Shah", "Room bar in depot 4 restarts every night", "Working", "High", "Phone",
     "Kenji Mori", -5, "It happens when their network switches restart. Imran moves it to another switch."),
)  # fmt: skip

CAMPAIGN_FIELDS = ("Name", "Type", "Status", "StartDate", "EndDate", "BudgetedCost", "ActualCost", "NumberOfLeads",
                   "NumberOfResponses", "Owner.Name", "Description")  # fmt: skip
CAMPAIGNS = (
    ("Quiet offices", "Advertisement", "In Progress", -12, 33, 18_000, 12_772, 412, 688, "Megan Bowen",
     "A film and pictures about noise at work. Sales gets only the leads that asked for a call."),
    ("Desk Dock back in stock", "Email", "In Progress", -3, 40, 2_500, 0, 0, 0, "Alex Wilber",
     "On hold. The email goes out when the next 600 docks are in the warehouse."),
    ("Room Bar 2 teaser", "Other", "Planned", 27, world.LAUNCH, 32_000, 0, 0, 0, "Megan Bowen",
     "A short video for the weeks before the launch."),
    ("Facilities trade fair", "Trade Show", "Completed", -62, -60, 22_000, 23_415, 96, 214, "Megan Bowen",
     "214 visitors at our stand. Most of them asked about desks, not rooms."),
)  # fmt: skip

# Contacts that only this system knows
MORE_CONTACTS = {
    CITY_POWER: (("Nadine Ashworth", "Information Security Manager"),),
    "Adventure Works Cycles": (("Renata Solberg", "Office Manager"),),
    "Bellows College": (("Tessa Lindholm", "Library Director"),),
}


@system.seed
def seed(db: Db) -> None:
    for table in PREFIX:
        db.fill(table, [], key="Id")
    phones, links = iter(f"555-01{n:02}" for n in range(100)), {}
    for c in world.CUSTOMERS:
        won = any(o[0] == c.name and o[2] == "Closed Won" for o in OPPORTUNITIES)
        account = {
            "Name": c.name,
            "Type": "Customer - Direct" if won else "Prospect",
            "Industry": c.industry,
            "BillingCity": c.city,
            "BillingCountry": c.country,
            "NumberOfEmployees": c.employees,
            "Phone": next(phones),
            "CurrencyIsoCode": c.currency,
            "Owner.Name": c.owner,
        }
        _add(db, "accounts", account)
        for name, title in (*c.contacts, *MORE_CONTACTS.get(c.name, ())):
            contact = {"Name": name, "Title": title, "Account.Name": c.name, "Email": world.email_at(c.name, name)}
            _add(db, "contacts", contact | {"Phone": next(phones)})
    for account, name, stage, amount, closes, created, since, step in OPPORTUNITIES:
        found, dates = db.rows("accounts", Name=account)[0], [_weekday(db, c) for c in closes]
        pushes = sum(new[:7] > old[:7] for old, new in pairwise(dates))
        more = {
            "PushCount": pushes,
            "Loss_Reason__c" if stage == "Closed Lost" else "NextStep": step or None,
            "OpportunityTeam": [{"Name": who, "TeamMemberRole": role} for who, role in TEAMS.get(name, {}).items()],
            "CreatedDate": _weekday(db, created, "09:20"),
            "LastStageChangeDate": _weekday(db, since, "16:10"),
            "LastModifiedDate": _weekday(db, since, "16:10"),
        }
        deal = _add_opportunity(db, found, name, _worth(stage, amount, found["CurrencyIsoCode"]), dates[-1], more)
        links[name] = {"What.Name": deal["Name"], **pick(deal, "Account.Name", "Owner.Name")}
    for kind, about, who, day, subject, text in ACTIVITIES:
        more = links[about] | {"Who.Name": who, "Description": text}
        _add_activity(db, kind, subject, _weekday(db, day), more)
    for owner, about, who, due, priority, status, by, subject, text in TASKS:
        more = links[about] | {"Who.Name": who, "Owner.Name": owner, "CreatedBy.Name": by, "Description": text}
        _add_activity(db, "Task", subject, _weekday(db, due), {"Priority": priority, "Status": status, **more})
    for o in db.rows("opportunities"):  # After a call, the owner writes down the next step
        if day := o.get("LastActivityDate"):
            db.change("opportunities", o["Id"], LastModifiedDate=max(f"{day}T17:00:00Z", o["LastModifiedDate"]))
    for row in LEADS:
        lead = dict(zip(LEAD_FIELDS, row, strict=True))
        more = {"Email": world.email_at(lead["Company"], lead["Name"]), "Phone": next(phones)}
        _add(db, "leads", lead | more | {"CreatedDate": _weekday(db, lead["CreatedDate"], "11:05")})
    for n, row in enumerate(CASES):
        case = {"CaseNumber": f"{1204 + n * 7:08}", **dict(zip(CASE_FIELDS, row, strict=True))}
        _add(db, "cases", case | {"CreatedDate": _weekday(db, case["CreatedDate"], "10:15")})
    for row in CAMPAIGNS:
        campaign = dict(zip(CAMPAIGN_FIELDS, row, strict=True))
        _add(db, "campaigns", campaign | {f: db.day(campaign[f]) for f in ("StartDate", "EndDate")})


# ---- Helpers ---------------------------------------------------------------------------------------------------------

PREFIX = {"accounts": "001", "contacts": "003", "opportunities": "006", "leads": "00Q", "activities": "00T",
          "cases": "500", "campaigns": "701"}  # fmt: skip
LINE = ("Id", "Name", "StageName", "Probability", "Amount", "CurrencyIsoCode", "convertedAmount", "CloseDate",
        "ForecastCategoryName", "Owner.Name", "NextStep", "LastActivityDate")  # fmt: skip


def _id(prefix: str, n: int) -> str:
    """The n-th record ID of a kind. As in the product, the last three characters tell which others are capitals."""
    number, text = 2_000_000_000 + int(prefix, 36) * 1_299_709 + n * 7_919, ""
    while number:
        number, digit = divmod(number, 62)
        text = (string.digits + string.ascii_uppercase + string.ascii_lowercase)[digit] + text
    text = f"{prefix}Hs{text:0>10}"
    capitals = [sum(text[i + k].isupper() << k for k in range(5)) for i in (0, 5, 10)]
    return text + "".join((string.ascii_uppercase + "012345")[c] for c in capitals)


def _add(db: Db, table: str, record: Record, prefix: str = "") -> Record:
    key = _id(prefix or PREFIX[table], len(db.rows(table)))
    return db.add(table, key, {"Id": key, **{f: v for f, v in record.items() if v not in (None, "")}})


def _worth(stage: str, amount: float | None, currency: str) -> Record:
    """The stage and the amount, with everything that follows from them."""
    if amount is not None and amount <= 0:
        raise refuse("The amount has to be more than zero.")
    (chance, category), closed = STAGES[stage], stage.startswith("Closed")
    stages = {"StageName": stage, "Probability": chance, "ForecastCategoryName": category, "IsClosed": closed}
    dollars = round((amount or 0) / RATES[currency])
    return {**stages, "Amount": amount, "CurrencyIsoCode": currency, "convertedAmount": dollars}


def _add_opportunity(db: Db, account: Record, what: str, worth: Record, close: str, more: Record) -> Record:
    """Adds an opportunity. Its name starts with the account, which is how most sales teams do it."""
    what = what.strip().removeprefix(account["Name"]).strip(" -:")[:80]
    deal = {"Name": f"{account['Name']} - {what}", "Account.Name": account["Name"], **worth, "CloseDate": close}
    if not what or db.rows("opportunities", Name=deal["Name"]):
        raise refuse(f"It needs a name that no other opportunity of {account['Name']} has.")
    new = {"PushCount": 0, "OpportunityTeam": []}
    new |= dict.fromkeys(("CreatedDate", "LastStageChangeDate", "LastModifiedDate"), db.now)
    return _add(db, "opportunities", deal | pick(account, "Owner.Name") | new | more)


def _add_activity(db: Db, kind: str, subject: str, day: str, more: Record) -> Record:
    """Adds a task, a call, an email or an event. Calls and emails are done as soon as they are logged."""
    logged = {"Status": "Completed", "Priority": "Normal"} if kind in ("Call", "Email") else {}
    activity = {"ActivitySubtype": kind, "Subject": subject, "ActivityDate": day, **logged, **more}
    added = _add(db, "activities", activity, "00U" if kind == "Event" else "00T")
    if _is_over(db, added):
        _touch(db, added, day)
    return added


def _touch(db: Db, activity: Record, day: str) -> None:
    """What is done counts as the last activity of everything that it belongs to."""
    links = {"opportunities": "What.Name", "accounts": "Account.Name", "contacts": "Who.Name", "leads": "Who.Name"}
    for table, link in links.items():
        for r in db.rows(table, Name=activity.get(link, "")):
            if r.get("LastActivityDate", "") < day:
                db.change(table, r["Id"], LastActivityDate=day)


def _is_over(db: Db, a: Record) -> bool:
    past = a["ActivitySubtype"] == "Event" and a["ActivityDate"] < db.today.isoformat()
    return past or a.get("Status") == "Completed" or a.get("IsClosed", False)


def _timeline(db: Db, **where: str) -> tuple[list[Record], list[Record]]:
    """What is still to do, the next one first, and what is done, the latest first."""
    rows = sorted(db.rows("activities", **where), key=lambda a: a["ActivityDate"])
    done = [without(a, "Status", "Priority") for a in reversed(rows) if _is_over(db, a)]
    return [a for a in rows if not _is_over(db, a)], done


def _total(deals: Iterable[Record]) -> int:
    return sum(o["convertedAmount"] for o in deals)


def _weekday(db: Db, offset: int, clock: str = "") -> str:
    """That day, moved off a weekend: back to Friday in the past, on to Monday in the future."""
    weekday = date.fromisoformat(db.day(offset)).weekday()
    day = db.day(offset - max(0, weekday - 4)) if offset < 0 else db.workday(offset)
    return f"{day}T{clock}:00Z" if clock else day


def _days_since(db: Db, day: str) -> int:
    return (db.today - date.fromisoformat(day[:10])).days


def _day(db: Db, text: str) -> str:
    try:
        return date.fromisoformat(text.strip()[:10]).isoformat()
    except ValueError:
        raise refuse(f"'{text}' is not a date. Write it like {db.today.isoformat()}.") from None


def _quarter(db: Db, text: str) -> tuple[str, str, str]:
    """Name, first and last day of a quarter."""
    words = text.casefold()
    months = db.today.year * 12 + (db.today.month - 1) // 3 * 3 + 3 * ("next" in words) - 3 * ("last" in words)
    if named := re.search(r"q([1-4])\D*(20\d\d)", words):
        months = int(named[2]) * 12 + int(named[1]) * 3 - 3
    elif not any(word in words for word in ("this", "next", "last")):
        raise refuse(f"'{text}' is not a quarter. Say this quarter, next quarter, last quarter or Q1 2027.")
    first, after = (date(m // 12, m % 12 + 1, 1) for m in (months, months + 3))
    return f"Q{months % 12 // 3 + 1} FY {first.year}", first.isoformat(), (after - timedelta(days=1)).isoformat()


def _choice(text: str, options: Iterable[str], noun: str) -> str:
    """The option that is meant. Part of it is enough when it fits only one."""
    folded = text.strip().casefold()
    found = [o for o in options if o.casefold() == folded] or [o for o in options if folded and folded in o.casefold()]
    if len(found) != 1:
        raise not_found(f"'{text}' is not one {noun}.", found or options)
    return found[0]


def _opportunity(db: Db, text: str) -> Record:
    """An opportunity by name or ID. When several match and only one of them is open, that one is meant."""
    matches = [o for o in db.rows("opportunities", IsClosed=False) if text.strip().casefold() in o["Name"].casefold()]
    return matches[0] if len(matches) == 1 else db.need("opportunities", text, "Name", noun="opportunity")


def _about(db: Db, text: str) -> Record:
    """Links an activity to a lead or an account with exactly this name, or to an opportunity."""
    known = {key.casefold(): r for t in ("accounts", "leads") for r in db.rows(t) for key in (r["Name"], r["Id"])}
    r = known.get(text.strip().casefold()) or _opportunity(db, text)
    link = "Who.Name" if "Company" in r else "What.Name"
    return {link: r["Name"], "Account.Name": r.get("Account.Name") or r.get("Company") or r["Name"]}


def _concerns(db: Db, o: Record) -> list[str]:
    """What should worry somebody about an open opportunity."""
    late, quiet = (_days_since(db, day) for day in (o["CloseDate"], o.get("LastActivityDate", o["CreatedDate"])))
    pushed = {1: "once", 2: "twice"}.get(o["PushCount"], f"{o['PushCount']} times")
    concerns = [f"Close date passed {late} days ago"] if late > 0 else []
    concerns += [f"Close date pushed {pushed}"] if o["PushCount"] else []
    concerns += [f"No activity for {quiet} days"] if quiet >= 21 else []
    for a in _timeline(db, ActivitySubtype="Task", **{"What.Name": o["Name"]})[0]:
        if (days := _days_since(db, a["ActivityDate"])) > 0:
            concerns.append(f"Task {days} days late: {a['Subject']} ({a['Owner.Name']})")
    return concerns


# ---- Tools -----------------------------------------------------------------------------------------------------------

Account = Annotated[str, "Name or ID of the account."]
Deal = Annotated[str, "Name or ID of the opportunity. Part of the name is enough."]
About = Annotated[str, "The opportunity, account or lead that it is about. Its name or ID."]
CloseDate = Annotated[str, "Expected day of the signature, for example 2027-01-29."]
NextStep = Annotated[str, "What happens next, in one sentence."]
Limit = Annotated[int, "How many records to return at most."]


@system.read("Get account briefing")
def get_account_briefing(db: Db, account: Account) -> Record:
    """Get what a person needs before they talk to a customer: the next event, open opportunities and what to watch out
    for, open tasks, cases and leads, contacts, and the latest calls, emails and meetings. Use this for "brief me"."""
    found = db.need("accounts", account, "Name", noun="account")
    mine = {"Account.Name": found["Name"]}
    deals = sorted(db.rows("opportunities", **mine), key=lambda o: o["CloseDate"], reverse=True)
    ahead, past = _timeline(db, **mine)
    closed = ("Name", "StageName", "Amount", "CurrencyIsoCode", "CloseDate", "Loss_Reason__c")
    return {
        "account": found,
        "next_event": next((a for a in ahead if a["ActivitySubtype"] == "Event"), None),
        "open_opportunities": [{**pick(o, *LINE), "watch_out": _concerns(db, o)} for o in deals if not o["IsClosed"]],
        "closed_opportunities": [pick(o, *closed) for o in deals if o["IsClosed"]],
        "open_tasks": [a for a in ahead if a["ActivitySubtype"] == "Task"],
        "open_cases": [c for c in db.rows("cases", **mine) if c["Status"] != "Closed"],
        "open_leads": [x for x in db.rows("leads", Company=found["Name"]) if not x["Status"].startswith("Closed")],
        "contacts": db.rows("contacts", **mine),
        "latest_activities": past[:5],
    }


@system.read("Query opportunities")
def query_opportunities(
    db: Db,
    search: Annotated[str, "Words in the name or the next step, for example Room Bar 2 or docks."] = "",
    person: Annotated[str, 'Only those that this person owns or works on as a team member. Or "me".'] = "",
    stage: Annotated[str, "Only this stage, for example Closed Won. Leave empty for all open ones."] = "",
    quarter: Annotated[str, "Only those that close this quarter, next quarter, or for example in Q1 2027."] = "",
    limit: Limit = 15,
) -> Record:
    """List opportunities, the largest first, with stage, amount, close date and next step, and add up what they are
    worth in US dollars. Use this for "which deals ...?" and "how much ...?"."""
    name, who = _choice(stage, STAGES, "stage") if stage else "", db.person(person).name if person else ""
    _, first, last = _quarter(db, quarter) if quarter else ("", "", "9999")

    def fits(o: Record) -> bool:
        line = f"{o['Name']} {o.get('NextStep')}".casefold()
        people = ("", o["Owner.Name"], *(m["Name"] for m in o["OpportunityTeam"]))
        in_stage = o["StageName"] == name if name else not o["IsClosed"]
        return in_stage and who in people and first <= o["CloseDate"] <= last and all(w in line for w in words)

    words = search.casefold().split()
    deals = sorted(filter(fits, db.rows("opportunities")), key=lambda o: -o["convertedAmount"])
    expected = round(sum(o["convertedAmount"] * o["Probability"] / 100 for o in deals))
    records = [pick(o, *LINE) for o in deals[: max(1, limit)]]
    return {"totalSize": len(deals), "total_usd": _total(deals), "expected_revenue_usd": expected, "records": records}


@system.read("Get opportunity")
def get_opportunity(db: Db, opportunity: Deal) -> Record:
    """Get one opportunity with its team, the people at the customer, open tasks and cases, and past calls, emails and
    meetings. Use this to find out why a deal is stuck or what was agreed."""
    found = _opportunity(db, opportunity)
    ahead, past = _timeline(db, **{"What.Name": found["Name"]})
    names = {a.get("Who.Name") for a in [*ahead, *past]}
    return {
        "opportunity": found,
        "watch_out": [] if found["IsClosed"] else _concerns(db, found),
        "contacts": [c for c in db.rows("contacts", **pick(found, "Account.Name")) if c["Name"] in names],
        "open_activities": ahead,
        "activity_history": past,
        "open_cases": [c for c in db.rows("cases", **pick(found, "Account.Name")) if c["Status"] != "Closed"],
    }


@system.read("Get forecast")
def get_forecast(
    db: Db,
    quarter: Annotated[str, "this quarter, next quarter or Q1 2027. Leave empty for this one and the next."] = "",
) -> Record:
    """Get the forecast of each account executive for a quarter, in US dollars. Commit includes what is closed, best
    case includes both, and open pipeline is all that is still open."""

    def row(name: str, quota: int, deals: list[Record]) -> Record:
        closed, commit, best = (
            _total(o for o in deals if o["ForecastCategoryName"] in ("Closed", "Commit", "Best Case")[:n])
            for n in (1, 2, 3)
        )
        return {
            "Owner.Name": name,
            "Quota": quota,
            "Closed Only": closed,
            "Commit Forecast": commit,
            "Best Case Forecast": best,
            "Open Pipeline": _total(o for o in deals if not o["IsClosed"]),
            "attainment_percent": round(100 * closed / quota),
        }

    periods = []
    for name, first, last in [_quarter(db, q) for q in ([quarter] if quarter else ["this", "next"])]:
        deals = [o for o in db.rows("opportunities") if first <= o["CloseDate"] <= last]
        quotas = {db.called(who): quota for who, quota in QUOTAS.items()}
        rows = [row(who, quota, [o for o in deals if o["Owner.Name"] == who]) for who, quota in quotas.items()]
        periods.append({"period": name, "ends": last, "rows": [*rows, row("Total", sum(QUOTAS.values()), deals)]})
    return {"today": db.today.isoformat(), "currency": "USD", "periods": periods}


@system.read("Get pipeline inspection")
def get_pipeline_inspection(
    db: Db, owner: Annotated[str, "Only opportunities of this account executive."] = ""
) -> Record:
    """Check the open pipeline. Lists the opportunities whose close date slipped or passed, that had no activity for
    three weeks, or that have a late task, each with its reasons. Also shows how much there is in each stage."""
    who = db.person(owner).name if owner else ""
    deals = [o for o in db.rows("opportunities", IsClosed=False) if who in ("", o["Owner.Name"])]
    stages = {s: [o for o in deals if o["StageName"] == s] for s in STAGES}
    worries = [{**pick(o, *LINE), "reasons": _concerns(db, o)} for o in deals if _concerns(db, o)]
    return {
        "open_pipeline": {"opportunities": len(deals), "total_usd": _total(deals)},
        "by_stage": [{"StageName": s, "opportunities": len(d), "total_usd": _total(d)} for s, d in stages.items() if d],
        "needs_attention_usd": _total(worries),
        "needs_attention": sorted(worries, key=lambda w: -w["convertedAmount"])[:12],
    }


@system.read("List tasks")
def list_tasks(db: Db, owner: Annotated[str, 'Whose tasks. "me" means the signed-in person.'] = "me") -> Record:
    """List a person's open tasks, sorted into overdue, due in the next seven days, and later. Answers "what do I have
    to do?" and "what is waiting for me?"."""
    who = db.person(owner).name
    tasks: dict[str, list[Record]] = {"overdue": [], "next_seven_days": [], "later": []}
    for a in _timeline(db, ActivitySubtype="Task", **{"Owner.Name": who})[0]:
        late = _days_since(db, a["ActivityDate"])
        group = "overdue" if late > 0 else "next_seven_days" if late >= -7 else "later"
        tasks[group].append({**a, "days_late": late} if late > 0 else a)
    return {"owner": who, "today": db.today.isoformat(), **tasks}


@system.read("Query leads")
def query_leads(
    db: Db,
    status: Annotated[str, "Only this status, for example Open - Not Contacted. Leave empty for all."] = "",
    campaign: Annotated[str, "Only leads from this campaign. Also returns what it cost and brought."] = "",
    limit: Limit = 10,
) -> Record:
    """List leads, the hottest first, with company, status, source, rating and what they asked for. With a campaign,
    also returns its budget, its cost, and how many leads and responses it brought in all."""
    wanted = _choice(status, LEAD_STATUS, "lead status") if status else ""
    found = db.need("campaigns", campaign, "Name", noun="campaign") if campaign else {}
    leads = [x for x in db.rows("leads") if wanted in ("", x["Status"])]
    leads = [x for x in leads if not found or x.get("Campaign.Name") == found["Name"]]
    leads.sort(key=lambda x: (("Hot", "Warm", "Cold").index(x["Rating"]), x["CreatedDate"]))
    more = {"campaign": found} if found else {}
    return {**more, "totalSize": len(leads), "records": leads[: max(1, limit)]}


@system.read("Find records")
def find(db: Db, search: Annotated[str, "A name, an email address, a case number or a few words."]) -> Record:
    """Search all fields of accounts, contacts, leads, opportunities, activities, cases and campaigns. Use this when it
    isn't clear what kind of record the user means, and for cases, such as "who is waiting for docks?"."""
    words, hits = search.casefold().split(), {}
    for table in PREFIX:
        rows = [r for r in db.rows(table) if words and all(w in str(list(r.values())).casefold() for w in words)]
        if rows:
            hits[table] = {"totalSize": len(rows), "records": rows[:6]}
    if not hits:
        raise not_found(f"Nothing in Salesforce matches '{search}'.")
    return hits


@system.write("Update opportunity", idempotent=True)
def update_opportunity(
    db: Db,
    opportunity: Deal,
    stage: Annotated[str, "New stage, for example Negotiation/Review or Closed Won."] = "",
    amount: Annotated[float | None, "New amount, in the currency of the opportunity."] = None,
    close_date: CloseDate = "",
    next_step: NextStep = "",
    loss_reason: Annotated[str, f"Only for Closed Lost: {', '.join(LOSS_REASONS)}."] = "",
) -> Record:
    """Change the stage, amount, close date or next step of an opportunity. The stage also sets the probability and the
    forecast category. Closed Lost needs a reason. A closed opportunity is locked until it gets an open stage and a new
    close date."""
    found, today = _opportunity(db, opportunity), db.today.isoformat()
    name, to = found["Name"], _choice(stage, STAGES, "stage") if stage else found["StageName"]
    values = _worth(to, found.get("Amount") if amount is None else amount, found["CurrencyIsoCode"])
    closing, close = values["IsClosed"], _day(db, close_date) if close_date else found["CloseDate"]
    if found["IsClosed"] and (closing or not close_date):
        how = "To open it again, give it an open stage and a new close date in one step."
        raise refuse(f"{name} is {found['StageName']} and locked. {how}")
    if close_date and close < today and not closing:
        raise refuse(f"An open opportunity can't close in the past. Give a date from {today} on.")
    if to == "Closed Won" and not values["Amount"]:
        raise refuse(f"{name} has no amount yet. Closed Won needs one.")
    if to == "Closed Lost" and not loss_reason:
        raise refuse("Closed Lost needs a reason. Ask the user which one it is.", loss_reasons=LOSS_REASONS)
    close = min(close, today) if closing else close
    values |= {
        "CloseDate": close,
        "NextStep": next_step.strip()[:255] or found.get("NextStep"),
        "Loss_Reason__c": _choice(loss_reason, LOSS_REASONS, "loss reason") if to == "Closed Lost" else None,
        "PushCount": found["PushCount"] + (close[:7] > found["CloseDate"][:7]),
        "LastStageChangeDate": found["LastStageChangeDate"] if to == found["StageName"] else db.now,
    }
    before = {field: found.get(field) for field in LINE if field in values and values[field] != found.get(field)}
    if all(found.get(field) == value for field, value in values.items()):
        raise refuse(f"{name} has these values already.")
    changed = db.change("opportunities", found["Id"], **values, LastModifiedDate=db.now)
    for account in db.rows("accounts", Name=found["Account.Name"], Type="Prospect") if to == "Closed Won" else ():
        db.change("accounts", account["Id"], Type="Customer - Direct")
    return {"message": f"Updated {name}.", "before": before, "opportunity": pick(changed, *LINE)}


@system.write("Create opportunity")
def create_opportunity(
    db: Db,
    account: Account,
    name: Annotated[str, "What it is about, for example 12 meeting rooms in Denver."],
    close_date: CloseDate,
    amount: Annotated[float | None, "Amount in the currency of the account, if somebody knows it."] = None,
    stage: Annotated[str, "Stage to start in."] = "Prospecting",
    next_step: NextStep = "",
) -> Record:
    """Create an opportunity on an account. It belongs to the owner of the account, and its name starts with the
    account. For somebody who is still a lead, use convert_lead."""
    found = db.need("accounts", account, "Name", noun="account")
    stage, close = _choice(stage, STAGES, "stage"), _day(db, close_date)
    if stage.startswith("Closed") or close < db.today.isoformat():
        raise refuse("A new opportunity needs an open stage, and a close date that isn't in the past.")
    worth = _worth(stage, amount, found["CurrencyIsoCode"])
    deal = _add_opportunity(db, found, name, worth, close, {"NextStep": next_step.strip()[:255]})
    return {"message": f"Created {deal['Name']} for {deal['Owner.Name']}.", "opportunity": pick(deal, *LINE)}


@system.write("Log an activity")
def log_activity(
    db: Db,
    related_to: About,
    subject: Annotated[str, "What it was about, in a few words."],
    comments: Annotated[str, "What was said or agreed."],
    kind: Annotated[Literal["Call", "Meeting", "Email"], "What it was."] = "Call",
    contact: Annotated[str, "Who it was with, if it was one person."] = "",
    day: Annotated[str, "The day it happened. Leave empty for today."] = "",
) -> Record:
    """Log a call, a meeting or an email that already happened. It joins the activity history of the opportunity and
    the account, and counts as their last activity. For something that is still to do, use create_task."""
    kind = _choice(kind, ("Call", "Meeting", "Email"), "kind of activity").replace("Meeting", "Event")
    more, when = _about(db, related_to), _day(db, day or db.today.isoformat())
    if when > db.today.isoformat() or not subject.strip():
        raise refuse("It needs a subject and a day that isn't in the future. To plan something, create a task.")
    if contact:
        more["Who.Name"] = db.need("contacts", contact, "Name", "Email", noun="contact")["Name"]
    more |= {"Owner.Name": db.me.name, "Description": comments.strip()[:4000], "IsClosed": True}
    logged = _add_activity(db, kind, subject.strip()[:255], when, more)
    return {"message": f"Logged '{logged['Subject']}'.", "activity": logged}


@system.write("Create task")
def create_task(
    db: Db,
    subject: Annotated[str, "What has to be done, as short as on a list."],
    related_to: About,
    due_date: Annotated[str, "When it has to be done, for example 2027-01-08."],
    owner: Annotated[str, 'Who has to do it. "me" means the signed-in person.'] = "me",
    priority: Annotated[Literal["High", "Normal", "Low"], "How urgent it is."] = "Normal",
    comments: Annotated[str, "Details, if there are any."] = "",
) -> Record:
    """Create a task for the signed-in person or a colleague, linked to an opportunity, an account or a lead."""
    due, urgent = _day(db, due_date), _choice(priority, ("High", "Normal", "Low"), "priority")
    if due < db.today.isoformat() or not subject.strip():
        raise refuse("A task needs a subject and a due date from today on.")
    who = {"Owner.Name": db.person(owner).name, "CreatedBy.Name": db.me.name, "Description": comments.strip()[:4000]}
    more = {"Status": "Not Started", "Priority": urgent, **_about(db, related_to), **who}
    task = _add_activity(db, "Task", subject.strip()[:255], due, more)
    return {"message": f"Created a task for {task['Owner.Name']}.", "task": task}


@system.write("Complete task")
def complete_task(db: Db, task: Annotated[str, "Subject or ID of the task. Part of the subject is enough."]) -> Record:
    """Mark a task as completed. It moves from the open tasks to the activity history. Offer this when the user has done
    or decided what the task was about."""
    found = db.need("activities", task, "Subject", noun="task")
    if found["ActivitySubtype"] != "Task" or found["Status"] == "Completed":
        raise refuse(f"'{found['Subject']}' is not an open task.")
    changed = db.change("activities", found["Id"], Status="Completed")
    _touch(db, changed, db.today.isoformat())
    return {"message": f"Completed '{found['Subject']}'.", "task": changed}


@system.write("Create contact")
def create_contact(
    db: Db,
    account: Account,
    name: Annotated[str, "First and last name."],
    title: Annotated[str, "Job title."] = "",
    email: Annotated[str, "Work email address."] = "",
    phone: Annotated[str, "Phone number."] = "",
) -> Record:
    """Create a contact, which is a person at an account. Refuses people who are there already."""
    found = db.need("accounts", account, "Name", noun="account")
    name, title, email, phone = (text.strip() for text in (name, title, email, phone))
    if len(name.split()) < 2 or (email and not re.fullmatch(r"\S+@\S+\.\S+", email)):
        raise refuse("A contact needs a first and a last name. If there is an email address, it has to be complete.")
    for c in db.rows("contacts"):
        same = c["Name"].casefold() == name.casefold() and c["Account.Name"] == found["Name"]
        if same or (email and c.get("Email", "").casefold() == email.casefold()):
            raise refuse(f"This would be a duplicate of {c['Name']} at {c['Account.Name']}.", existing_contact=c)
    contact = {"Name": name, "Title": title, "Account.Name": found["Name"], "Email": email, "Phone": phone}
    return {"message": f"Created {name} at {found['Name']}.", "contact": _add(db, "contacts", contact)}


@system.write("Convert lead")
def convert_lead(
    db: Db,
    lead: Annotated[str, "Name, company or ID of the lead."],
    opportunity_name: Annotated[str, "What the deal is about, for example 11 meeting rooms."] = "New business",
) -> Record:
    """Convert a lead into an account, a contact and an opportunity. An account with the same name is used again. The
    opportunity starts in the first stage, without an amount, and closes on the last day of the quarter until somebody
    changes that."""
    found = db.need("leads", lead, "Name", "Company", "Email", noun="lead")
    if found["Status"].startswith("Closed"):
        raise refuse(f"{found['Name']} is {found['Status']}. Only an open lead can be converted.")
    currency = {"Canada": "CAD", "United Kingdom": "GBP"}.get(found["Country"], "USD")
    place = {"BillingCity": found["City"], "BillingCountry": found["Country"], "CurrencyIsoCode": currency}
    company = {"Name": found["Company"], "Type": "Prospect", **pick(found, "Owner.Name"), **place}
    person = pick(found, "Name", "Title", "Email", "Phone") | {"Account.Name": found["Company"]}
    accounts, contacts = db.rows("accounts", Name=company["Name"]), db.rows("contacts", Email=person["Email"])
    account = accounts[0] if accounts else company
    worth, close = _worth("Prospecting", None, account["CurrencyIsoCode"]), _quarter(db, "this")[2]
    deal = _add_opportunity(db, account, opportunity_name, worth, close, pick(found, "LeadSource", "Description"))
    account = account if accounts else _add(db, "accounts", company)
    contact = contacts[0] if contacts else _add(db, "contacts", person)
    db.change("leads", found["Id"], Status="Closed - Converted", ConvertedDate=db.today.isoformat())
    message = f"Converted {found['Name']}. Next, set the amount and a realistic close date."
    opportunity = pick(deal, *LINE, "LeadSource", "Description")
    return {"message": message, "account": account, "contact": contact, "opportunity": opportunity}
