"""SAP Concur, as a demo: expense reports with receipts and exceptions, card charges, trips and approvals."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated

from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import CITY_POWER, DOCK_DELIVERY, LAUNCH, LONDON_MOVE, PEOPLE, SEAT, SITES, TRIP_END, TRIP_START

# Approval status, then payment status
OPEN = "Not Submitted"
PENDING = "Submitted & Pending Approval"
REVIEW = "Approved & In Accounting Review"
APPROVED = "Approved"
BACK = "Sent Back to Employee"
UNPAID, PROCESSING, EXTRACTED, PAID = "Not Paid", "Processing Payment", "Extracted for Payment", "Payment Confirmed"
STATUSES = [OPEN, PENDING, REVIEW, APPROVED, BACK, UNPAID, PROCESSING, EXTRACTED, PAID]
# Receipt status
ATTACHED, MISSING, DECLARED, NOT_NEEDED = "Attached", "Missing", "Declared missing", "Not required"

MUNICH = "Munich team visit"


def _code(n: int) -> str:
    """Six letters and digits, the way Concur writes report numbers and record locators."""
    letters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
    n = (n * 48_271_193 + 391_939_133) % 31**6
    return "".join(letters[n // 31**place % 31] for place in range(6))


system = System(
    id="concur",
    product="SAP Concur",
    vendor="SAP SE",
    area="Finance and ERP",
    segment="both",
    about="Travel and spend by the rules: expense reports, receipts, card charges, trips and approvals.",
    terms=(
        "An expense report has expenses, and each expense has a receipt status. Card charges that are on no report yet "
        "are available expenses. An exception marks what breaks the policy: a blocking one stops the report, a warning "
        "is for the approver to see. A report goes to the manager, then to accounting review, then to payment."
    ),
    screens=(
        Screen(
            "Report Library",
            "reports",
            (
                Column("Report", "name", under="reportNumber"),
                Column("Employee", "owner", "person"),
                Column("Submitted", "submitDate", "date"),
                Column("Requested", "claimedAmount", "money", under="currencyCode"),
                Column("Exceptions", "exceptions", "status"),
                Column("Payment", "paymentStatus", "status"),
            ),
            group="approvalStatus",
            order=(OPEN, BACK, PENDING, REVIEW, APPROVED),
            sort="-startDate",
        ),
        Screen(
            "Required Approvals",
            "reports",
            (
                Column("Report", "name", under="businessPurpose"),
                Column("Employee", "owner", "person"),
                Column("Approver", "approver", "person"),
                Column("Submitted", "submitDate", "date"),
                Column("Requested", "claimedAmount", "money", under="currencyCode"),
                Column("Exceptions", "exceptions", "status"),
            ),
            sort="submitDate",
            only={"approvalStatus": PENDING},
        ),
        Screen(
            MUNICH,
            "expenses",
            (
                Column("Expense", "expenseType", under="vendor"),
                Column("Date", "transactionDate", "date"),
                Column("Amount", "transactionAmount", "money", under="transactionCurrency"),
                Column("Requested", "postedAmount", "money"),
                Column("Payment type", "paymentType"),
                Column("Receipt", "receiptStatus", "status"),
            ),
            sort="transactionDate",
            only={"reportNumber": _code(0)},
        ),
        Screen(
            "Available Expenses",
            "available_expenses",
            (
                Column("Vendor", "vendor", under="city"),
                Column("Employee", "owner", "person"),
                Column("Expense type", "expenseType"),
                Column("Date", "transactionDate", "date"),
                Column("Amount", "transactionAmount", "money", under="transactionCurrency"),
                Column("Receipt", "receiptStatus", "status"),
            ),
            sort="-transactionDate",
        ),
        Screen(
            "Trips",
            "trips",
            (
                Column("Trip", "tripName", under="recordLocator"),
                Column("Traveler", "traveler", "person"),
                Column("Destination", "destination"),
                Column("From", "startDate", "date"),
                Column("To", "endDate", "date"),
                Column("Status", "status", "status"),
            ),
            sort="startDate",
        ),
    ),
    asks=(
        Ask("Why is my Munich expense report not submitted yet?", "get_report", {"report": MUNICH}),
        Ask("What is waiting for me in Concur?", "get_my_tasks"),
        Ask(
            "I lost the hotel receipt from Munich, and the hotel can't send it again. Explain that in my report.",
            "declare_missing_receipt",
            {
                "report": MUNICH,
                "expense": "Hotel",
                "reason": "I lost the invoice on the way home, and the hotel can't send it again.",
            },
        ),
        Ask(
            "Add the taxi charge from Munich to my Munich report.",
            "add_expense",
            {"report": MUNICH, "available_expense": "Airport taxi"},
        ),
        Ask("Which reports do I have to approve, and is anything odd in them?", "list_reports_to_approve"),
        Ask(
            "Approve Lidia's report for New York.",
            "approve_report",
            {"report": "Woodgrove Bank beta, New York"},
        ),
        Ask(
            "Send Irvin's report back to him, because the courier is in there twice.",
            "send_back_report",
            {
                "report": "Parcels to Trey Research and Louisville",
                "comment": "The courier for the second parcel is in here twice. Please take one out and submit again.",
            },
        ),
        Ask(
            "How much can I spend on a hotel in Munich?",
            "get_expense_policy",
            {"expense_type": "Hotel", "city": "Munich"},
        ),
        Ask("What did my team spend in the last 90 days?", "get_spend_summary", {"owner": "my team", "days": 90}),
        Ask("Which trips do I have coming up?", "list_trips", {"traveler": "me", "when": "upcoming"}),
    ),
    skill=Skill(
        name="travel-and-expenses",
        description=(
            "Use when the user asks about expense reports, receipts, card charges, trips, limits or approvals in "
            "SAP Concur, wants to know why a report is stuck or when it is paid, or wants to create, complete, submit, "
            "approve or send back a report."
        ),
        body="""Help the person get trips and expenses done in SAP Concur.

## Find out

- "What is waiting for me?": call `get_my_tasks`. Name reports to approve first, then own reports that are stuck.
- "Why is my report not submitted or paid?": call `get_report`. Blocking exceptions are the reason. Say what fixes each
  of them. Mention card charges from the same days that are not on the report yet.
- "What may I spend?": call `get_expense_policy` before you answer. Limits depend on the city.
- For approvals, call `list_reports_to_approve`, then `get_report` for anything with an exception.

## Change something

1. Look the report up first, and use its number after that.
2. Say what will change, with amounts and currency, and wait for the person to agree.
3. Then call `create_report`, `add_expense`, `attach_receipt`, `declare_missing_receipt`, `submit_report`,
   `approve_report` or `send_back_report`.
4. Afterwards, say who has the report now.

A Missing Receipt Declaration is a personal statement. Ask what happened, use the person's own words, and only sign it
when they say so. Never invent a reason, a guest or an amount.

Before somebody approves a report, tell them about every exception in it. Sending a report back needs a comment that
says what to correct.

## How to answer

- Lead with the answer: the status, the amount, and the one thing to do next.
- Give amounts with their currency. If they were converted, give both.
- List at most seven expenses. Sum up the rest.""",
    ),
    tones={
        **dict.fromkeys(("None", ATTACHED, "Completed", PAID, APPROVED), "ok"),
        **dict.fromkeys(("Warning", DECLARED, PROCESSING, EXTRACTED, PENDING), "warn"),
        **dict.fromkeys(("Blocking", MISSING, BACK), "stop"),
        **dict.fromkeys(("Confirmed", REVIEW), "info"),
        **dict.fromkeys((NOT_NEEDED, UNPAID, OPEN), "calm"),
    },
)

# ---- Records. A date is a number of days from today. -----------------------------------------------------------------

USD, EUR, GBP, SGD = "USD", "EUR", "GBP", "SGD"
RATES = {USD: 1.0, EUR: 1.09, GBP: 1.27, SGD: 0.75}  # One unit in US dollars
CARD, CASH = "Corporate Card", "Cash"

# Expense type: spend category, limit in US dollars, what the limit counts for
TYPES = {
    "Airfare": ("AIRFR", None, "Economy, or premium economy on flights of more than eight hours."),
    "Hotel": ("LODGX", None, "Per night. The limit depends on the city."),
    "Breakfast": ("MEALS", 25, "Per person, unless the hotel includes it."),
    "Lunch": ("MEALS", 35, "Per person."),
    "Dinner": ("MEALS", 70, "Per person."),
    "Business Meal": ("MEALS", 95, "Per person, with the names of all guests."),
    "Train": ("RAILX", None, "Second class, or first class on trips of more than four hours."),
    "Taxi": ("GRTRN", None, "When public transport takes much longer."),
    "Car Rental": ("CARRT", None, "Compact or mid-size."),
    "Fuel": ("GASXX", None, "For rental cars only."),
    "Parking": ("PRKNG", None, "At the airport or at a customer."),
    "Phone and Internet": ("TELEC", 90, "Per month."),
    "Shipping": ("SHIPG", None, "Parcels up to 30 kilos. Freight goes through Logistics."),
    "Office Supplies": ("OFFIC", None, "Small things only. Orders go through Procurement."),
    "Printing": ("PRNTG", None, "Flyers, invitations and signs."),
}
HOTELS = {
    **{"New York": 340, "London": 290, "Singapore": 270, "Seattle": 260, "San Diego": 250, "Munich": 240},
    **{"Chicago": 240, "Cambridge": 230, "Dallas": 220, "Louisville": 190},
}
OTHER_CITY = 200
RULES = [
    "A receipt is required from 25 US dollars, and always for flights and hotels.",
    "A lost receipt needs a signed Missing Receipt Declaration. Not for flights: the agency sends the ticket again.",
    "Above a limit, a comment has to say why. The approver decides.",
    "Expenses that are older than 90 days are not paid.",
    "Nobody approves their own report.",
]

# Name, employee, purpose, first and last day, submitted, approval status, payment status, expenses. An expense has a
# type, vendor, city, date, amount, currency, payment type, and whatever is special about it.
REPORTS = (
    (MUNICH, SEAT, "Planning with the team, demo in the long room", TRIP_START, TRIP_END, None, OPEN, UNPAID, (
        ("Airfare", "Margie's Travel", "Munich", -34, 1284.60, USD, CARD, {}),
        ("Business Meal", "Bavarian restaurant", "Munich", -12, 268.50, EUR, CARD, {"attendees": [
            "Henrietta Mueller", "Sofia Keller", "Oliver Brandt", "Yusuf Demir", "Lena Hoffmann"]}),
        ("Train", "City trains, day pass", "Munich", -11, 9.20, EUR, CASH, {}),
        ("Lunch", "Canteen next door", "Munich", -11, 18.90, EUR, CASH, {}),
        ("Dinner", "Noodle bar", "Munich", -11, 31.40, EUR, CASH, {}),
        ("Hotel", "City hotel", "Munich", -10, 372.00, EUR, CARD, {"nights": 2, "receiptStatus": MISSING}),
        ("Taxi", "City taxi", "Munich", -10, 62.00, EUR, CASH, {}))),
    ("Phone and internet", SEAT, "Monthly bill for the home office", -27, -27, None, OPEN, UNPAID, (
        ("Phone and Internet", "The Phone Company", "Seattle", -27, 84.00, USD, CASH, {}),)),
    ("Customer day at Fabrikam, Chicago", SEAT, "What they think of the Room Bar", -48, -47, -41, REVIEW, UNPAID, (
        ("Airfare", "Margie's Travel", "Chicago", -62, 388.20, USD, CARD, {}),
        ("Taxi", "City taxi", "Chicago", -48, 46.30, USD, CARD, {}),
        ("Business Meal", "Steak house", "Chicago", -48, 221.40, USD, CARD, {
            "attendees": ["Ola Nwosu", "Greta Lindqvist"]}),
        ("Hotel", "Lakeside hotel", "Chicago", -47, 214.00, USD, CARD, {"nights": 1}),
        ("Breakfast", "Fourth Coffee", "Chicago", -47, 17.25, USD, CASH, {}))),
    ("Pilot line, Louisville", SEAT, "First units of Room Bar 2", -75, -74, -71, APPROVED, PAID, (
        ("Airfare", "Margie's Travel", "Louisville", -90, 431.80, USD, CARD, {}),
        ("Lunch", "Plant canteen", "Louisville", -75, 19.60, USD, CASH, {}),
        ("Hotel", "Riverside hotel", "Louisville", -74, 163.00, USD, CARD, {"nights": 1}),
        ("Car Rental", "Airport car rental", "Louisville", -74, 118.90, USD, CARD, {}),
        ("Fuel", "Gas station", "Louisville", -74, 21.40, USD, CASH, {}))),
    ("Woodgrove Bank beta, New York", "Lidia Holloway", "Close the beta, go through all open points",
     -12, -9, -5, PENDING, UNPAID, (
        ("Airfare", "Margie's Travel", "New York", -26, 512.40, USD, CARD, {}),
        ("Taxi", "City taxi", "New York", -12, 58.70, USD, CARD, {}),
        ("Business Meal", "Italian restaurant", "New York", -11, 241.80, USD, CARD, {
            "attendees": ["Helena Ruiz", "Arjun Patel"]}),
        ("Lunch", "Sandwich shop", "New York", -10, 24.10, USD, CASH, {}),
        ("Breakfast", "Fourth Coffee", "New York", -9, 16.80, USD, CASH, {}),
        ("Hotel", "Midtown hotel", "New York", -9, 954.00, USD, CARD, {"nights": 3}),
        ("Taxi", "Airport taxi", "New York", -9, 61.20, USD, CARD, {}))),
    ("Parcels to Trey Research and Louisville", "Irvin Sayers", "Units for the certification, visit to the pilot line",
     -8, -5, -2, PENDING, UNPAID, (
        ("Airfare", "Margie's Travel", "Louisville", -18, 402.10, USD, CARD, {}),
        ("Shipping", "Consolidated Messenger", "Louisville", -8, 164.30, USD, CARD, {}),
        ("Dinner", "Airport grill", "Louisville", -8, 96.40, USD, CASH, {
            "comment": "The only place that was open after the delayed flight."}),
        ("Shipping", "Consolidated Messenger", "Louisville", -5, 171.90, USD, CARD, {}),
        ("Shipping", "Consolidated Messenger", "Louisville", -5, 171.90, USD, CARD, {}),
        ("Hotel", "Riverside hotel", "Louisville", -5, 507.00, USD, CARD, {"nights": 3}),
        ("Car Rental", "Airport car rental", "Louisville", -5, 97.50, USD, CARD, {}))),
    ("Long room measurements, Cambridge", "Henrietta Mueller", "Acoustics with Trey Research",
     -22, -20, -6, PENDING, UNPAID, (
        ("Airfare", "Margie's Travel", "Cambridge", -40, 214.30, EUR, CARD, {}),
        ("Train", "Rail ticket", "Cambridge", -22, 38.60, GBP, CARD, {}),
        ("Dinner", "Curry house", "Cambridge", -21, 29.50, GBP, CASH, {}),
        ("Lunch", "Pub on the corner", "Cambridge", -21, 14.20, GBP, CASH, {}),
        ("Hotel", "Guest house by the river", "Cambridge", -20, 318.00, GBP, CARD, {"nights": 2}),
        ("Taxi", "City taxi", "Cambridge", -20, 34.00, GBP, CASH, {
            "receiptStatus": DECLARED, "comment": "The driver had no printer and never sent the receipt."}))),
    ("Design review, Seattle", "Grady Archie", "Sign off the housing", -31, -29, -26, APPROVED, PROCESSING, (
        ("Airfare", "Margie's Travel", "Seattle", -45, 246.90, USD, CARD, {}),
        ("Shipping", "Consolidated Messenger", "San Diego", -33, 43.80, USD, CARD, {}),
        ("Dinner", "Fish market", "Seattle", -30, 38.25, USD, CASH, {}),
        ("Hotel", "Harbor hotel", "Seattle", -29, 498.00, USD, CARD, {"nights": 2}))),
    (f"{CITY_POWER}, Leeds", "Priya Raman", "Walk through the 28 rooms", -9, -8, -4, PENDING, UNPAID, (
        ("Train", "Rail ticket", "Leeds", -9, 128.40, GBP, CARD, {}),
        ("Business Meal", "Tapas bar", "Leeds", -9, 118.60, GBP, CARD, {"attendees": ["Graham Holt"]}),
        ("Hotel", "Station hotel", "Leeds", -8, 134.00, GBP, CARD, {"nights": 1}),
        ("Taxi", "City taxi", "Leeds", -8, 22.50, GBP, CASH, {}))),
    ("Adventure Works, Denver", "Isaiah Langer", "Renewal talk, two new rooms", -25, -24, -21, REVIEW, UNPAID, (
        ("Airfare", "Margie's Travel", "Denver", -38, 318.70, USD, CARD, {}),
        ("Business Meal", "Brew pub", "Denver", -25, 138.90, USD, CARD, {"attendees": ["Theo Marsh"]}),
        ("Hotel", "Downtown hotel", "Denver", -24, 189.00, USD, CARD, {"nights": 1}),
        ("Parking", "Airport parking", "San Diego", -24, 32.00, USD, CARD, {}))),
    ("Tailspin Toys, Austin", "Marcus Lee", "Quote for 12 rooms", -19, -18, -14, BACK, UNPAID, (
        ("Airfare", "Margie's Travel", "Austin", -30, 287.50, USD, CARD, {}),
        ("Business Meal", "Barbecue place", "Austin", -19, 214.70, USD, CARD, {
            "attendees": ["Lucia Alvarez", "Ben Tran"]}),
        ("Hotel", "Downtown hotel", "Austin", -18, 196.00, USD, CARD, {"nights": 1}),
        ("Taxi", "City taxi", "Austin", -18, 41.20, USD, CASH, {"receiptStatus": MISSING}))),
    ("Alpine Ski House, Innsbruck", "Sofia Keller", "Plan for nine rooms", -34, -33, -30, APPROVED, EXTRACTED, (
        ("Train", "Rail ticket", "Innsbruck", -34, 46.80, EUR, CARD, {}),
        ("Business Meal", "Mountain inn", "Innsbruck", -34, 96.40, EUR, CARD, {"attendees": ["Matthias Gruber"]}),
        ("Hotel", "Alpine Ski House", "Innsbruck", -33, 148.00, EUR, CARD, {"nights": 1}),
        ("Taxi", "City taxi", "Innsbruck", -33, 17.90, EUR, CASH, {}))),
    ("Launch event venue, Seattle", "Megan Bowen", "Two venues to choose from", -16, -15, -11, PENDING, UNPAID, (
        ("Airfare", "Margie's Travel", "Seattle", -28, 198.60, USD, CARD, {}),
        ("Taxi", "City taxi", "Seattle", -16, 38.90, USD, CARD, {}),
        ("Lunch", "Fourth Coffee", "Seattle", -16, 27.30, USD, CASH, {}),
        ("Hotel", "Harbor hotel", "Seattle", -15, 241.00, USD, CARD, {"nights": 1}))),
    ("Boxes and keys for the move", "Carla Mendes", "Getting the new office ready", -7, -6, None, OPEN, UNPAID, (
        ("Office Supplies", "Packing store", "London", -7, 186.40, GBP, CARD, {}),
        ("Office Supplies", "Locksmith", "London", -6, 64.00, GBP, CASH, {"receiptStatus": MISSING}),
        ("Parking", "Street parking", "London", -6, 18.50, GBP, CASH, {}))),
    ("Litware, Dallas", "Daniel Osei", "Delivery plan for the Desk Dock", -29, -27, -23, APPROVED, PAID, (
        ("Airfare", "Margie's Travel", "Dallas", -41, 356.20, USD, CARD, {}),
        ("Business Meal", "Grill room", "Dallas", -28, 151.30, USD, CARD, {"attendees": ["Kim Abercrombie"]}),
        ("Hotel", "Airport hotel", "Dallas", -27, 412.00, USD, CARD, {"nights": 2}),
        ("Car Rental", "Airport car rental", "Dallas", -27, 132.80, USD, CARD, {}),
        ("Fuel", "Gas station", "Dallas", -27, 24.70, USD, CASH, {}))),
    ("Parts for the drop rig", "Rosalind Meyer", "Two-meter drop for Room Bar 2", -24, -23, -17, APPROVED, PROCESSING, (
        ("Office Supplies", "Hardware store", "Louisville", -24, 248.90, USD, CARD, {}),
        ("Shipping", "Consolidated Messenger", "Louisville", -23, 36.50, USD, CARD, {}))),
    ("Network survey, London", "Kenji Mori", "Cables and switches for the new office", -40, -36, -33, APPROVED, PAID, (
        ("Airfare", "Margie's Travel", "London", -52, 1486.00, SGD, CARD, {}),
        ("Train", "Airport train", "London", -40, 26.40, GBP, CASH, {}),
        ("Dinner", "Noodle bar", "London", -38, 24.80, GBP, CASH, {}),
        ("Hotel", "Hotel near the new office", "London", -36, 1012.00, GBP, CARD, {
            "nights": 4, "comment": "A trade fair had filled everything else within an hour."}))),
    ("Press lunch, San Diego", "Alex Wilber", "First look at Room Bar 2", -6, -6, None, OPEN, UNPAID, (
        ("Business Meal", "Harbor grill", "San Diego", -6, 187.60, USD, CARD, {
            "attendees": ["Paula Winter", "Derek Olsen"]}),
        ("Parking", "Harbor garage", "San Diego", -6, 14.00, USD, CASH, {}))),
    ("VanArsdel, Detroit", "Lee Gu", "New tool for the housing, without the seam", -18, -17, -12, PENDING, UNPAID, (
        ("Airfare", "Margie's Travel", "Detroit", -29, 268.40, USD, CARD, {}),
        ("Business Meal", "Diner by the plant", "Detroit", -18, 84.60, USD, CARD, {"attendees": ["Sean Alexander"]}),
        ("Hotel", "Airport hotel", "Detroit", -17, 171.00, USD, CARD, {"nights": 1}),
        ("Car Rental", "Airport car rental", "Detroit", -17, 74.30, USD, CARD, {}))),
    ("Store visits, Portland", "Adele Vance", "Shelves for the Door Display", -21, -19, -15, PENDING, UNPAID, (
        ("Lunch", "Food truck", "Portland", -20, 14.40, USD, CASH, {}),
        ("Hotel", "Downtown hotel", "Portland", -19, 358.00, USD, CARD, {"nights": 2}),
        ("Car Rental", "City car rental", "Portland", -19, 141.20, USD, CARD, {}),
        ("Fuel", "Gas station", "Portland", -19, 38.60, USD, CASH, {
            "receiptStatus": DECLARED, "comment": "The pump was out of paper, and the shop was closed."}))),
)  # fmt: skip
SENT_BACK_WITH = "The taxi receipt is from another day. Please attach the right one and submit again."

# Whose, expense type, vendor, city, date, amount, currency, receipt status
AVAILABLE = (
    (SEAT, "Taxi", "Airport taxi", "Munich", -12, 74.20, EUR, ATTACHED),
    (SEAT, "Breakfast", "Fourth Coffee", "Seattle", -13, 11.80, USD, NOT_NEEDED),
    (SEAT, "Business Meal", "Best For You Organics", "Seattle", -3, 132.50, USD, ATTACHED),
    (SEAT, "Airfare", "Margie's Travel", "Louisville", -2, 418.30, USD, ATTACHED),
    ("Lidia Holloway", "Taxi", "City taxi", "Seattle", -1, 39.40, USD, MISSING),
    ("Grady Archie", "Shipping", "Consolidated Messenger", "San Diego", -9, 52.10, USD, ATTACHED),
    ("Henrietta Mueller", "Airfare", "Margie's Travel", "Seattle", -4, 1148.00, EUR, ATTACHED),
    ("Megan Bowen", "Printing", "Graphic Design Institute", "Berlin", -5, 312.00, EUR, ATTACHED),
    ("Kenji Mori", "Airfare", "Margie's Travel", "London", -6, 1522.00, SGD, ATTACHED),
    ("Priya Raman", "Train", "Rail ticket", "Leeds", -1, 96.20, GBP, MISSING),
    ("Carla Mendes", "Office Supplies", "Packing store", "London", -2, 73.90, GBP, MISSING),
    ("Adele Vance", "Parking", "Airport parking", "Seattle", -7, 48.00, USD, MISSING),
    ("Daniel Osei", "Airfare", "Margie's Travel", "Dallas", -3, 371.40, USD, ATTACHED),
)

SEGMENTS = {
    "Air": "flightNumber startCityCode endCityCode",
    "Rail": "trainNumber startCity endCity",
    "Hotel": "name dailyRate currency",
}
# Name, traveler, destination, first and last day, segments with their start and end in local time
TRIPS = (
    (MUNICH, SEAT, "Munich", TRIP_START, TRIP_END, (
        ("Air", "491", "SEA", "MUC", -13, "14:20", -12, "09:55"),
        ("Hotel", "City hotel", 186.00, EUR, -12, "15:00", -10, "11:00"),
        ("Air", "490", "MUC", "SEA", -10, "12:05", -10, "13:40"))),
    ("Room Bar 2 pilot line, Louisville", SEAT, "Louisville", 22, 23, (
        ("Air", "1207", "SEA", "SDF", 22, "07:10", 22, "14:55"),
        ("Hotel", "Riverside hotel", 163.00, USD, 22, "15:00", 23, "11:00"),
        ("Air", "1210", "SDF", "SEA", 23, "17:20", 23, "19:45"))),
    ("Woodgrove Bank beta, New York", "Lidia Holloway", "New York", -12, -9, (
        ("Air", "328", "SEA", "JFK", -12, "08:05", -12, "16:20"),
        ("Hotel", "Midtown hotel", 318.00, USD, -12, "16:00", -9, "11:00"),
        ("Air", "335", "JFK", "SEA", -9, "18:30", -9, "21:50"))),
    ("Long room measurements, Cambridge", "Henrietta Mueller", "Cambridge", -22, -20, (
        ("Air", "2475", "MUC", "STN", -22, "07:35", -22, "08:20"),
        ("Hotel", "Guest house by the river", 159.00, GBP, -22, "14:00", -20, "10:00"),
        ("Air", "2482", "STN", "MUC", -20, "19:10", -20, "22:00"))),
    (f"{CITY_POWER}, Leeds", "Priya Raman", "Leeds", -9, -8, (
        ("Rail", "1D04", "London", "Leeds", -9, "08:33", -9, "10:46"),
        ("Hotel", "Station hotel", 134.00, GBP, -9, "15:00", -8, "11:00"),
        ("Rail", "1A41", "Leeds", "London", -8, "16:45", -8, "18:59"))),
    ("First docks ready, Dallas", "Daniel Osei", "Dallas", DOCK_DELIVERY - 8, DOCK_DELIVERY - 7, (
        ("Air", "644", "SEA", "DFW", DOCK_DELIVERY - 8, "06:50", DOCK_DELIVERY - 8, "12:45"),
        ("Hotel", "Airport hotel", 206.00, USD, DOCK_DELIVERY - 8, "15:00", DOCK_DELIVERY - 7, "11:00"),
        ("Air", "651", "DFW", "SEA", DOCK_DELIVERY - 7, "17:15", DOCK_DELIVERY - 7, "19:35"))),
    ("London office move", "Kenji Mori", "London", LONDON_MOVE - 4, LONDON_MOVE + 4, (
        ("Air", "322", "SIN", "LHR", LONDON_MOVE - 4, "23:45", LONDON_MOVE - 3, "05:55"),
        ("Hotel", "Hotel near the new office", 214.00, GBP, LONDON_MOVE - 3, "14:00", LONDON_MOVE + 4, "11:00"),
        ("Air", "319", "LHR", "SIN", LONDON_MOVE + 4, "20:35", LONDON_MOVE + 5, "17:30"))),
    ("Launch event, Seattle", "Megan Bowen", "Seattle", LAUNCH - 2, LAUNCH + 1, (
        ("Air", "1093", "SAN", "SEA", LAUNCH - 2, "09:15", LAUNCH - 2, "12:10"),
        ("Hotel", "Harbor hotel", 241.00, USD, LAUNCH - 2, "15:00", LAUNCH + 1, "11:00"),
        ("Air", "1098", "SEA", "SAN", LAUNCH + 1, "16:40", LAUNCH + 1, "19:25"))),
    ("Room Bar 2 launch, from Munich", "Henrietta Mueller", "Seattle", LAUNCH - 3, LAUNCH + 2, (
        ("Air", "490", "MUC", "SEA", LAUNCH - 3, "12:05", LAUNCH - 3, "13:40"),
        ("Hotel", "Harbor hotel", 241.00, USD, LAUNCH - 3, "15:00", LAUNCH + 2, "11:00"),
        ("Air", "491", "SEA", "MUC", LAUNCH + 2, "14:20", LAUNCH + 3, "09:55"))),
    ("Room Bar 2 launch, from San Diego", "Grady Archie", "Seattle", LAUNCH - 1, LAUNCH + 1, (
        ("Air", "1093", "SAN", "SEA", LAUNCH - 1, "09:15", LAUNCH - 1, "12:10"),
        ("Hotel", "Harbor hotel", 241.00, USD, LAUNCH - 1, "15:00", LAUNCH + 1, "11:00"),
        ("Air", "1098", "SEA", "SAN", LAUNCH + 1, "16:40", LAUNCH + 1, "19:25"))),
)  # fmt: skip


def _entry(number: str, line: int, currency: str, *facts, more: Record) -> Record:
    """An expense on a report. The posted amount is in the currency of the report."""
    kind, vendor, city, day, amount, paid_in, payment = facts
    rate = round(RATES[paid_in] / RATES[currency], 4)
    needed = kind in ("Airfare", "Hotel") or amount * RATES[paid_in] >= 25
    return {
        "expenseId": f"{number}-{line}",
        "reportNumber": number,
        "expenseType": kind,
        "vendor": vendor,
        "city": city,
        "transactionDate": day,
        "transactionAmount": amount,
        "transactionCurrency": paid_in,
        "exchangeRate": rate,
        "postedAmount": round(amount * rate, 2),
        "paymentType": payment,
        "receiptStatus": ATTACHED if needed else NOT_NEEDED,
        "comment": "",
        "attendees": [],
        "nights": 0,
        **more,
    }


def _event(at: str, by: str, action: str, comment: str = "") -> Record:
    return {"at": at, "by": by, "action": action, "comment": comment}


def _record(fields: str, *values: object) -> Record:
    return dict(zip(fields.split(), values, strict=True))


def _new_report(number: str, name: str, purpose: str, user: Record, first: str, last: str, created: str) -> Record:
    return {
        "reportNumber": number,
        "name": name,
        "businessPurpose": purpose,
        "owner": user["displayName"],
        "approver": user["expenseApprover"],
        "currencyCode": user["reimbursementCurrency"],
        "startDate": first,
        "endDate": last,
        "submitDate": None,
        "approvalStatus": OPEN,
        "paymentStatus": UNPAID,
        "timeline": [_event(created, user["displayName"], "Report created")],
    }


@system.seed
def seed(db: Db) -> None:
    fields = "employeeId displayName department homeCity reimbursementCurrency expenseApprover"
    people = [(str(p.number), p.name, p.department, p.city, p.site.currency, p.manager) for p in PEOPLE]
    users = {row[1]: _record(fields, *row) for row in people}
    db.fill("users", users.values(), key="employeeId")

    reports, expenses = [], []
    for n, (name, owner, purpose, first, last, sent, status, payment, entries) in enumerate(REPORTS):
        number, user = _code(n), users[owner]
        created = db.moment(last + 1, "17:10")
        report = _new_report(number, name, purpose, user, db.day(first), db.day(last), created)
        if sent is not None:
            report.update(submitDate=db.day(sent), approvalStatus=status, paymentStatus=payment)
            report["timeline"].append(_event(db.moment(sent, "09:25"), owner, "Report submitted"))
        if status in (REVIEW, APPROVED, BACK):
            decision = ("Sent back", SENT_BACK_WITH) if status == BACK else ("Report approved",)
            report["timeline"].append(_event(db.moment(sent + 2, "11:40"), report["approver"], *decision))
        if payment == PAID:
            report["timeline"].append(_event(db.moment(sent + 9, "06:00"), "Expense Pay", "Payment confirmed"))
        reports.append(report)
        for line, (kind, vendor, city, day, *paid, more) in enumerate(entries, 1):
            facts = (kind, vendor, city, db.day(day), *paid)
            expenses.append(_entry(number, line, report["currencyCode"], *facts, more=more))
    db.fill("reports", reports, key="reportNumber")
    db.fill("expenses", expenses, key="expenseId")
    for report in reports:
        report.update(_totals(db, report))

    fields = "transactionId owner expenseType vendor city transactionDate transactionAmount transactionCurrency"
    charges = [
        _record(
            f"{fields} receiptStatus paymentType", str(48812093 + n * 317), *row[:4], db.day(row[4]), *row[5:], CARD
        )
        for n, row in enumerate(AVAILABLE)
    ]
    db.fill("available_expenses", charges, key="transactionId")

    trips = []
    fields = "recordLocator tripName traveler destination startDate endDate status segments"
    for n, (name, traveler, city, first, last, parts) in enumerate(TRIPS):
        segments = [
            {
                "type": kind,
                **_record(SEGMENTS[kind], *facts),
                "startDateLocal": f"{db.day(start)}T{leaves}",
                "endDateLocal": f"{db.day(end)}T{arrives}",
            }
            for kind, *facts, start, leaves, end, arrives in parts
        ]
        when = (db.day(first), db.day(last), "Completed" if last < 0 else "Confirmed")
        trips.append(_record(fields, _code(500 + n), name, traveler, city, *when, segments))
    db.fill("trips", trips, key="recordLocator")


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _limit(kind: str, city: str) -> int | None:
    """What one person or one night may cost, in US dollars."""
    return HOTELS.get(city, OTHER_CITY) if kind == "Hotel" else TYPES[kind][1]


def _over(expense: Record, currency: str) -> float:
    """How far an expense is above its limit, in the currency of the report."""
    limit = _limit(expense["expenseType"], expense["city"])
    units = expense["nights"] or len(expense["attendees"]) + 1
    return max(0, round(expense["postedAmount"] - limit * units / RATES[currency], 2)) if limit else 0


def _exceptions(db: Db, report: Record) -> list[Record]:
    """What breaks the policy. A blocking exception stops the report, the others are for the approver to see."""
    currency, found, seen = report["currencyCode"], [], set()
    for e in db.rows("expenses", reportNumber=report["reportNumber"]):
        over, charge = _over(e, currency), (e["vendor"], e["transactionDate"], e["transactionAmount"])
        above = f"{over:.2f} {currency} over the limit: {e['comment'] or 'no reason'}"
        checks = (
            ("RCPTMISS", True, e["receiptStatus"] == MISSING, "Receipt required. Attach it or sign a declaration."),
            ("RCPTDECL", False, e["receiptStatus"] == DECLARED, f"Missing Receipt Declaration: {e['comment']}"),
            ("OVERLIM", not e["comment"], over > 0, above),
            ("DUPLICAT", False, charge in seen, "The same charge is on this report twice."),
        )
        seen.add(charge)
        what = f"{e['expenseType']}, {e['vendor']}, {e['transactionDate']}"
        found += [
            {"exceptionCode": code, "isBlocking": blocks, "expenseId": e["expenseId"], "expense": what, "message": text}
            for code, blocks, applies, text in checks
            if applies
        ]
    return found


def _blockers(db: Db, report: Record) -> list[str]:
    return [f"{x['expense']}: {x['message']}" for x in _exceptions(db, report) if x["isBlocking"]]


def _totals(db: Db, report: Record) -> Record:
    """Sums and the worst exception. Kept on the report, so that lists and screens agree with its expenses."""
    expenses = db.rows("expenses", reportNumber=report["reportNumber"])
    due = {kind: sum(e["postedAmount"] for e in expenses if e["paymentType"] == kind) for kind in (CASH, CARD)}
    found = _exceptions(db, report)
    return {
        "claimedAmount": round(due[CASH] + due[CARD], 2),
        "amountDueEmployee": round(due[CASH], 2),
        "amountDueCompanyCard": round(due[CARD], 2),
        "exceptions": "Blocking" if any(x["isBlocking"] for x in found) else "Warning" if found else "None",
    }


def _among(db: Db, rows: list[Record], what: str, *fields: str, key: str, noun: str) -> Record:
    """Looks a record up like `db.need`, but only among these."""
    return Db({"rows": {r[key]: r for r in rows}}, db.start, db.today, db.me).need("rows", what, *fields, noun=noun)


def _option(options: list[str], text: str, noun: str) -> str:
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


def _sees(db: Db, owner: str) -> bool:
    """People see their own reports and trips and those of everyone below them. Finance sees all."""
    while owner and owner != db.me.name:
        owner = db.rows("users", displayName=owner)[0]["expenseApprover"]
    return bool(owner) or db.me.department == "Finance"


def _names(db: Db, who: str) -> list[str]:
    """The people that an input means: one person, or everyone whose reports the signed-in person approves."""
    if who.strip().casefold() in ("my team", "team"):
        team = [u["displayName"] for u in db.rows("users", expenseApprover=db.me.name)]
        if not team:
            raise refuse("You don't approve reports for anybody, so there is no team to show.")
        return team
    name = db.person(who).name
    if not _sees(db, name):
        raise refuse(f"You can see your own reports and trips and those of the people below you, not those of {name}.")
    return [name]


def _report(db: Db, what: str) -> Record:
    rows = [r for r in db.rows("reports") if _sees(db, r["owner"])]
    return _among(db, rows, what, "name", key="reportNumber", noun="report")


def _summary(report: Record) -> Record:
    fields = ("reportNumber", "name", "owner", "endDate", "submitDate", "claimedAmount", "currencyCode")
    return pick(report, *fields, "approvalStatus", "paymentStatus", "exceptions")


def _charges(db: Db, first: str = "", last: str = "9999", city: str = "") -> list[Record]:
    """Card charges of the signed-in person that are on no report yet, from these days or for this city."""
    mine = db.rows("available_expenses", owner=db.me.name)
    return [without(c, "owner") for c in mine if first <= c["transactionDate"] <= last or c["city"] == city]


# ---- Tools -----------------------------------------------------------------------------------------------------------

Whose = Annotated[str, 'A name, "me", or "my team" for everyone who reports to the signed-in person.']


@system.read("Get my tasks")
def get_my_tasks(db: Db) -> Record:
    """Get what waits for the signed-in person in Concur, like on the home page: reports to approve, own reports that
    are not submitted yet or were sent back, with what blocks them, card charges that are on no report yet, and the next
    trip. Use this for "what do I have to do?"."""
    mine = [r for r in db.rows("reports", owner=db.me.name) if r["approvalStatus"] in (OPEN, BACK)]
    waiting = db.rows("reports", approver=db.me.name, approvalStatus=PENDING)
    ahead = [t for t in db.rows("trips", traveler=db.me.name) if t["startDate"] >= db.today.isoformat()]
    ahead.sort(key=lambda t: t["startDate"])
    return {
        "user": db.me.name,
        "requiredApprovals": [_summary(r) for r in sorted(waiting, key=lambda r: r["submitDate"])],
        "openReports": [{**_summary(r), "blockedBy": _blockers(db, r)} for r in mine],
        "availableExpenses": _charges(db),
        "nextTrip": without(ahead[0], "segments") if ahead else None,
    }


@system.read("List expense reports")
def list_reports(
    db: Db,
    owner: Whose = "me",
    status: Annotated[str, f"One of these, or empty for all: {', '.join(STATUSES)}."] = "",
    limit: Annotated[int, "How many reports to return at most."] = 15,
) -> Record:
    """List expense reports, newest first, with amount, approval status, payment status and exceptions. Use this to find
    a report or to see when money comes, and `get_report` for the details of one."""
    names = _names(db, owner)
    wanted = PAID if status.strip().casefold() == "paid" else status.strip() and _option(STATUSES, status, "status")
    reports = [r for r in db.rows("reports") if r["owner"] in names]
    reports = [r for r in reports if wanted in ("", r["approvalStatus"], r["paymentStatus"])]
    reports.sort(key=lambda r: r["endDate"], reverse=True)
    return {"total": len(reports), "reports": [_summary(r) for r in reports[: max(1, limit)]]}


@system.read("Get expense report")
def get_report(db: Db, report: Annotated[str, "Name or number of the report."]) -> Record:
    """Get one expense report with its expenses, exceptions, totals and timeline. For an own report that is open it also
    says whether it can be submitted, and shows card charges from the same days that are not on it yet. Use this to
    explain why a report is stuck or what is in it."""
    found = _report(db, report)
    expenses = sorted(db.rows("expenses", reportNumber=found["reportNumber"]), key=lambda e: e["transactionDate"])
    result = {
        "report": without(found, "timeline", "exceptions"),
        "expenses": [{k: v for k, v in without(e, "reportNumber").items() if v not in ("", [], 0)} for e in expenses],
        "exceptions": _exceptions(db, found),
        "timeline": found["timeline"],
    }
    if found["owner"] == db.me.name and found["approvalStatus"] in (OPEN, BACK):
        result["readyToSubmit"] = bool(expenses) and not _blockers(db, found)
        result["availableExpensesFromTheseDays"] = _charges(db, found["startDate"], found["endDate"])
    return result


@system.read("List reports to approve")
def list_reports_to_approve(db: Db) -> Record:
    """List the expense reports that wait for the approval of the signed-in person, longest first, with purpose, amount
    and everything that breaks the policy, such as a lost receipt, a meal over the limit or a charge that is there
    twice."""
    waiting = sorted(db.rows("reports", approver=db.me.name, approvalStatus=PENDING), key=lambda r: r["submitDate"])
    return {
        "total": len(waiting),
        "reports": [
            {
                **pick(r, "reportNumber", "name", "owner", "businessPurpose", "claimedAmount", "currencyCode"),
                "daysWaiting": (db.today - date.fromisoformat(r["submitDate"])).days,
                "expenses": len(db.rows("expenses", reportNumber=r["reportNumber"])),
                "exceptions": [pick(x, "exceptionCode", "expense", "message") for x in _exceptions(db, r)],
            }
            for r in waiting
        ],
    }


@system.read("List available expenses")
def list_available_expenses(db: Db) -> Record:
    """List the card charges of the signed-in person that are on no expense report yet, with vendor, date, amount and
    whether a receipt is there. Use this before creating a report or adding an expense."""
    charges = sorted(_charges(db), key=lambda c: c["transactionDate"], reverse=True)
    return {"total": len(charges), "availableExpenses": charges}


@system.read("List trips")
def list_trips(
    db: Db,
    traveler: Whose = "me",
    when: Annotated[str, "upcoming, past or all."] = "upcoming",
) -> Record:
    """List business trips of a person or a team with destination, dates, status and record locator. Use this for "where
    am I going next?" or "who is traveling?", and `get_trip` for flights and hotels."""
    names, today, wanted = _names(db, traveler), db.today.isoformat(), when.strip().casefold()
    trips = [t for t in db.rows("trips") if t["traveler"] in names]
    if wanted in ("upcoming", "past"):
        trips = [t for t in trips if (t["endDate"] >= today) == (wanted == "upcoming")]
    trips.sort(key=lambda t: t["startDate"])
    return {"when": when, "total": len(trips), "trips": [without(t, "segments") for t in trips]}


@system.read("Get trip")
def get_trip(db: Db, trip: Annotated[str, "Name of the trip, destination or record locator."]) -> Record:
    """Get the itinerary of one trip: flights, trains and hotels with times, numbers and rates, and the expense report
    that belongs to it."""
    rows = [t for t in db.rows("trips") if _sees(db, t["traveler"])]
    found = _among(db, rows, trip, "tripName", "destination", key="recordLocator", noun="trip")
    reports = [
        _summary(r)
        for r in db.rows("reports", owner=found["traveler"])
        if r["startDate"] <= found["endDate"] and r["endDate"] >= found["startDate"]
    ]
    return {"trip": found, "expenseReports": reports}


@system.read("Get expense policy")
def get_expense_policy(
    db: Db,
    expense_type: Annotated[str, "For example Hotel, Dinner or Airfare. Leave empty for all."] = "",
    city: Annotated[str, "City of the trip. Decides the hotel limit and the local currency."] = "",
) -> Record:
    """Get what the travel policy allows: the limit for each expense type, hotel limits by city, when a receipt is
    required, and the other rules. Use this before somebody books or spends."""
    kinds = [_option(list(TYPES), expense_type, "expense type")] if expense_type.strip() else list(TYPES)
    place = next(
        (c for c in (*HOTELS, *SITES) if city.strip() and city.strip().casefold() in c.casefold()), city.strip()
    )
    local = SITES[place].currency if place in SITES else USD
    shown = []
    for kind in kinds:
        by_city = kind == "Hotel" and not place
        limit = None if by_city else _limit(kind, place)
        shown.append(
            {
                "expenseType": kind,
                "limit": f"{limit} USD" if limit else "Depends on the city" if by_city else "No fixed limit",
                **({"localLimit": f"{limit / RATES[local]:.0f} {local}"} if limit and local != USD else {}),
                "note": TYPES[kind][2],
            }
        )
    result = {"city": place or None, "expenseTypes": shown, "rules": RULES}
    if "Hotel" in kinds and not place:
        result["hotelLimitsInUSD"] = {**HOTELS, "Other cities": OTHER_CITY}
    return result


@system.read("Get spend summary")
def get_spend_summary(
    db: Db,
    owner: Whose = "me",
    days: Annotated[int, "How many days to look back."] = 90,
) -> Record:
    """Add up what a person or a team spent on trips and other expenses, by person, expense type and report, in US
    dollars. Covers all reports, also those that are not submitted yet."""
    names, since = _names(db, owner), (db.today - timedelta(days=max(1, days))).isoformat()
    spent = [
        (r["owner"], e["expenseType"], r["name"], e["postedAmount"] * RATES[r["currencyCode"]])
        for r in db.rows("reports")
        if r["owner"] in names
        for e in db.rows("expenses", reportNumber=r["reportNumber"])
        if e["transactionDate"] >= since
    ]

    def ranked(column: int) -> Record:
        sums: dict[str, float] = {}
        for row in spent:
            sums[row[column]] = sums.get(row[column], 0) + row[3]
        return {name: round(dollars, 2) for name, dollars in sorted(sums.items(), key=lambda x: -x[1])}

    total = round(sum(row[3] for row in spent), 2)
    result = {"since": since, "currencyCode": USD, "total": total}
    return {**result, "byPerson": ranked(0), "byExpenseType": ranked(1), "byReport": ranked(2)}


def _draft(db: Db, what: str) -> Record:
    """A report of the signed-in person that can still be changed."""
    found = _report(db, what)
    name, status = found["name"], found["approvalStatus"]
    if found["owner"] != db.me.name:
        raise refuse(f"'{name}' belongs to {found['owner']}. Only they can change it.")
    if status == PENDING:
        raise refuse(f"'{name}' is submitted. {found['approver']} has to send it back before it can change.")
    if status not in (OPEN, BACK):
        raise refuse(f"'{name}' is '{status}', so it can't change any more. Put new expenses on a new report.")
    return found


def _expense(db: Db, report: Record, what: str) -> Record:
    rows = db.rows("expenses", reportNumber=report["reportNumber"])
    return _among(db, rows, what, "vendor", "expenseType", key="expenseId", noun="expense on this report")


def _refresh(db: Db, report: Record, action: str = "", comment: str = "", **fields: object) -> Record:
    """Puts new sums and exceptions on a report, together with a new status and an entry in its timeline."""
    timeline = [*report["timeline"], _event(db.now, db.me.name, action, comment)] if action else report["timeline"]
    changed = db.change("reports", report["reportNumber"], **_totals(db, report), **fields, timeline=timeline)
    return {**_summary(changed), "approver": changed["approver"], "blockedBy": _blockers(db, changed)}


@system.write("Create report")
def create_report(
    db: Db,
    name: Annotated[str, "Name of the report, for example the customer and the city."],
    business_purpose: Annotated[str, "Why the money was spent, in a few words."],
    trip: Annotated[str, "Name of the trip it is for. The dates come from there."] = "",
    start_date: Annotated[str, "First day, if there is no trip. Leave empty for today."] = "",
    end_date: Annotated[str, "Last day, if there is no trip. Leave empty for the first day."] = "",
) -> Record:
    """Create an empty expense report for the signed-in person. It shows card charges that fit, which `add_expense`
    can put on it. A report needs a name and a business purpose."""
    title, purpose = name.strip()[:80], business_purpose.strip()[:200]
    if not title or not purpose:
        raise refuse("A report needs a name and a business purpose.")
    for other in db.rows("reports", owner=db.me.name, name=title):
        raise refuse(f"There is a report with that name already, {other['reportNumber']}. Add the expenses there.")
    city = ""
    if trip.strip():
        mine = db.rows("trips", traveler=db.me.name)
        found = _among(db, mine, trip, "tripName", "destination", key="recordLocator", noun="trip of yours")
        first, last, city = found["startDate"], found["endDate"], found["destination"]
        for other in db.rows("reports", owner=db.me.name, startDate=first, endDate=last):
            raise refuse(f"'{other['name']}', {other['reportNumber']}, is for this trip already.")
    else:
        first = (_date(db, start_date) if start_date.strip() else db.today).isoformat()
        last = _date(db, end_date).isoformat() if end_date.strip() else first
    if last < first:
        raise refuse("The last day is before the first day.")
    (user,) = db.rows("users", displayName=db.me.name)
    report = _new_report(_code(len(db.rows("reports"))), title, purpose, user, first, last, db.now)
    report.update(_totals(db, report))
    db.add("reports", report["reportNumber"], report)
    return {
        "message": f"Created '{title}', {report['reportNumber']}. It has no expenses yet.",
        "report": _summary(report),
        "availableExpensesThatFit": _charges(db, first, last, city),
    }


@system.write("Add expense")
def add_expense(
    db: Db,
    report: Annotated[str, "Name or number of an own report that is not submitted."],
    available_expense: Annotated[
        str, "Vendor or ID of a card charge to add. Then type, vendor, city, date and amount come from the charge."
    ] = "",
    expense_type: Annotated[str, "Without a card charge: the type, such as Taxi, Dinner, Hotel or Business Meal."] = "",
    vendor: Annotated[str, "Without a card charge: who was paid."] = "",
    amount: Annotated[float | None, "Without a card charge: the amount in the currency that was paid."] = None,
    currency: Annotated[str, "Without a card charge: USD, EUR, GBP or SGD. Leave empty for the report's own."] = "",
    transaction_date: Annotated[
        str, "Without a card charge: the day. Leave empty for the last day of the report."
    ] = "",
    city: Annotated[str, "Without a card charge: the city. Decides the hotel limit."] = "",
    nights: Annotated[int, "Number of nights, for a hotel."] = 1,
    attendees: Annotated[list[str] | None, "Names of the guests, for a business meal."] = None,
    comment: Annotated[str, "A note for the approver. Required above a limit."] = "",
) -> Record:
    """Add an expense to an own report: a card charge that is on no report yet, or something paid in cash. Converts the
    currency and checks the limit for meals and hotel nights. Says no above the limit without a comment, and to a
    business meal without guests."""
    draft, charge = _draft(db, report), None
    if available_expense.strip():
        rows = db.rows("available_expenses", owner=db.me.name)
        charge = _among(db, rows, available_expense, "vendor", "expenseType", key="transactionId", noun="card charge")
        kind, seller, place, day = (charge[k] for k in ("expenseType", "vendor", "city", "transactionDate"))
        paid, paid_in, payment = charge["transactionAmount"], charge["transactionCurrency"], CARD
    else:
        if not amount or amount <= 0 or not vendor.strip():
            raise refuse("Say the vendor and the amount, or name a card charge from the available expenses.")
        kind, seller = _option(list(TYPES), expense_type, "expense type"), vendor.strip()[:80]
        place, paid, payment = city.strip() or db.me.city, round(float(amount), 2), CASH
        day = _date(db, transaction_date).isoformat() if transaction_date.strip() else draft["endDate"]
        paid_in = _option(list(RATES), currency, "currency") if currency.strip() else draft["currencyCode"]
    if not db.today - timedelta(days=90) <= date.fromisoformat(day) <= db.today:
        raise refuse(f"{day} is not in the last 90 days, so the policy doesn't allow it.")
    guests = [g.strip() for g in attendees or [] if g.strip()]
    if kind == "Business Meal" and not guests:
        raise refuse("A business meal needs the names of the guests. For a meal alone, use Lunch or Dinner.")
    number, note = draft["reportNumber"], comment.strip()[:500]
    lines = db.rows("expenses", reportNumber=number)
    if any((e["vendor"], e["transactionDate"], e["transactionAmount"]) == (seller, day, paid) for e in lines):
        raise refuse(f"{seller}, {day}, {paid:.2f} {paid_in} is on this report already.")
    more: Record = {"comment": note, "attendees": guests, "nights": max(1, nights) if kind == "Hotel" else 0}
    facts = (kind, seller, place, day, paid, paid_in, payment)
    expense = _entry(number, len(lines) + 1, draft["currencyCode"], *facts, more=more)
    if expense["receiptStatus"] == ATTACHED:
        expense["receiptStatus"] = charge["receiptStatus"] if charge else MISSING
    if (over := _over(expense, draft["currencyCode"])) and not note:
        limit = f"{_limit(kind, place)} USD per {'night' if kind == 'Hotel' else 'person'}"
        raise refuse(
            f"That is {over:.2f} {draft['currencyCode']} over the limit of {limit}. Add a comment that says why."
        )
    db.add("expenses", expense["expenseId"], expense)
    if charge:
        db.remove("available_expenses", charge["transactionId"])
    return {
        "message": f"Added {kind}, {seller}, {paid:.2f} {paid_in} to '{draft['name']}'.",
        "expense": without(expense, "reportNumber"),
        "report": _refresh(db, draft),
    }


@system.write("Attach receipt", idempotent=True)
def attach_receipt(
    db: Db,
    report: Annotated[str, "Name or number of an own report that is not submitted."],
    expense: Annotated[str, "Type, vendor or ID of the expense, for example Hotel."],
    receipt: Annotated[str, "File name of the receipt, such as Hotel invoice.pdf."],
) -> Record:
    """Attach a receipt to an expense on an own report. This clears the exception for a missing receipt. If the receipt
    can't be found any more, use `declare_missing_receipt` instead."""
    draft = _draft(db, report)
    found = _expense(db, draft, expense)
    if not receipt.strip():
        raise refuse("Say which file is the receipt.")
    file = receipt.strip()[:120]
    db.change("expenses", found["expenseId"], receiptStatus=ATTACHED, receiptImage=file)
    return {
        "message": f"Attached '{file}' to {found['expenseType']}, {found['vendor']}.",
        "report": _refresh(db, draft, "Receipt attached", f"{found['expenseType']}: {file}"),
    }


@system.write("Declare missing receipt")
def declare_missing_receipt(
    db: Db,
    report: Annotated[str, "Name or number of an own report that is not submitted."],
    expense: Annotated[str, "Type, vendor or ID of the expense, for example Hotel."],
    reason: Annotated[str, "What happened to the receipt, in the person's own words."],
) -> Record:
    """Sign a Missing Receipt Declaration for an expense on an own report, when the receipt is lost and can't be sent
    again. It is a personal statement that the approver reads, so only use it when the person asks for it and has said
    what happened."""
    draft = _draft(db, report)
    found = _expense(db, draft, expense)
    what = f"{found['expenseType']}, {found['vendor']}"
    if found["receiptStatus"] != MISSING:
        raise refuse(f"{what} needs no declaration. Its receipt is '{found['receiptStatus'].lower()}'.")
    if found["expenseType"] == "Airfare":
        raise refuse("Flights don't qualify. The travel agency can send the ticket receipt again.")
    if len(reason.split()) < 4:
        raise refuse("Say in one sentence what happened to the receipt. The approver reads it.")
    note = " ".join(filter(None, (found["comment"], reason.strip()[:500])))
    db.change("expenses", found["expenseId"], receiptStatus=DECLARED, comment=note)
    return {
        "message": f"Signed the Missing Receipt Declaration for {what}. The approver will see it.",
        "report": _refresh(db, draft, "Missing Receipt Declaration", f"{found['expenseType']}: {reason.strip()[:500]}"),
    }


@system.write("Submit report")
def submit_report(db: Db, report: Annotated[str, "Name or number of an own report that is not submitted."]) -> Record:
    """Submit an own expense report for approval. Says no while there is a blocking exception such as a missing receipt,
    and lists what to fix. After this the report can't be changed until the approver sends it back."""
    draft = _draft(db, report)
    if not draft["claimedAmount"]:
        raise refuse(f"'{draft['name']}' has no expenses yet.")
    if blockers := _blockers(db, draft):
        raise refuse(f"'{draft['name']}' can't be submitted yet.", blockedBy=blockers)
    status = PENDING if draft["approver"] else REVIEW
    changed = _refresh(db, draft, "Report submitted", approvalStatus=status, submitDate=db.today.isoformat())
    amount = f"{draft['claimedAmount']:.2f} {draft['currencyCode']}"
    return {
        "message": f"Submitted '{draft['name']}' over {amount} to {draft['approver'] or 'accounting review'}.",
        "report": changed,
    }


def _to_decide(db: Db, what: str) -> Record:
    """A report that waits for the signed-in person. Nobody decides about their own."""
    found = _report(db, what)
    name, approver = found["name"], found["approver"]
    if found["owner"] == db.me.name:
        raise refuse(f"Nobody decides about their own report. '{name}' goes to {approver or 'accounting review'}.")
    if found["approvalStatus"] != PENDING:
        raise refuse(f"'{name}' is '{found['approvalStatus']}', so there is nothing to decide.")
    if approver != db.me.name:
        raise refuse(f"'{name}' waits for {approver}.")
    return found


@system.write("Approve report")
def approve_report(
    db: Db,
    report: Annotated[str, "Name or number of the report."],
    comment: Annotated[str, "A note for the employee and for accounting."] = "",
) -> Record:
    """Approve an expense report that waits for the signed-in person. It goes to accounting review next, and then to
    payment. Tell the person about every exception first. Nobody can approve their own report."""
    found = _to_decide(db, report)
    changed = _refresh(db, found, "Report approved", comment.strip()[:500], approvalStatus=REVIEW)
    amount = f"{found['claimedAmount']:.2f} {found['currencyCode']}"
    return {
        "message": f"Approved '{found['name']}' from {found['owner']} over {amount}. Accounting reviews it next.",
        "report": changed,
        "stillWaitingForYou": len(db.rows("reports", approver=db.me.name, approvalStatus=PENDING)),
    }


@system.write("Send back report")
def send_back_report(
    db: Db,
    report: Annotated[str, "Name or number of the report."],
    comment: Annotated[str, "What the employee has to correct."],
) -> Record:
    """Send an expense report back to the employee, who can correct it and submit it again. The comment is required and
    says what to correct."""
    found, note = _to_decide(db, report), comment.strip()[:500]
    if len(note.split()) < 3:
        raise refuse(f"Say what {found['owner']} has to correct. They only see the comment.")
    changed = _refresh(db, found, "Sent back", note, approvalStatus=BACK)
    return {
        "message": f"Sent '{found['name']}' back to {found['owner']}.",
        "comment": note,
        "report": changed,
        "stillWaitingForYou": len(db.rows("reports", approver=db.me.name, approvalStatus=PENDING)),
    }
