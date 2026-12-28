"""Oracle NetSuite, as a demo: orders, bills, stock, reports and the month-end close of Contoso's four subsidiaries."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, timedelta
from typing import Annotated, Literal

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import BLOCKED_INVOICE, CITY_POWER, SEAT, Colleague

SO, INV, PAYMENT, ESTIMATE = "Sales Order", "Invoice", "Customer Payment", "Estimate"
PO, BILL = "Purchase Order", "Vendor Bill"
TONES = {
    "ok": ("Processed", "Paid In Full", "Deposited", "Fully Billed", "Completed"),
    "info": ("Pending Fulfillment", "Open", "Not Deposited", "Pending Receipt"),
    "warn": (
        "Pending Approval",
        "Pending Supervisor Approval",
        "Pending Billing/Partially Fulfilled",
        "Pending Billing",
        "Partially Received",
        "In Progress",
    ),
    "stop": ("Rejected", "Rejected by Supervisor", "On"),
    "calm": ("Cancelled", "Expired", "Not Started", "Auto"),
}

system = System(
    id="netsuite",
    product="Oracle NetSuite",
    vendor="Oracle",
    area="Finance and ERP",
    segment="both",
    about="Follow orders, bills, stock and the books of every subsidiary, and move approvals and the close along.",
    terms=(
        "The number of a transaction shows its type: SO sales order, INV invoice, EST estimate, PYMT customer payment, "
        "PO purchase order. A vendor bill keeps the vendor's own number, such as LW-88213. Back ordered means sold but "
        "not in stock. `total` is in the currency of the transaction, `totalUSD` in US dollars. A closed accounting "
        "period takes no new postings."
    ),
    screens=(
        Screen(
            "Sales transactions",
            "transactions",
            (
                Column("Number", "tranId", under="memo"),
                Column("Customer", "entity"),
                Column("Date", "tranDate", "date"),
                Column("Amount", "total", "money", under="currency"),
                Column("Amount remaining", "amountRemaining", "money"),
                Column("Status", "status", "status"),
            ),
            group="type",
            order=(SO, ESTIMATE, INV, PAYMENT),
            sort="-tranDate",
            only={"center": "Sales"},
        ),
        Screen(
            "Purchases and payables",
            "transactions",
            (
                Column("Number", "tranId", under="memo"),
                Column("Vendor", "entity"),
                Column("Due or receive by", "dueDate", "date"),
                Column("Amount", "total", "money", under="currency"),
                Column("Status", "status", "status"),
                Column("Next approver", "nextApprover", "person"),
            ),
            group="type",
            order=(BILL, PO),
            sort="-tranDate",
            only={"center": "Payables"},
        ),
        Screen(
            "Items",
            "items",
            (
                Column("Item", "displayName", under="itemId"),
                Column("On hand", "quantityOnHand", "number"),
                Column("Available", "quantityAvailable", "number"),
                Column("Back ordered", "quantityBackOrdered", "number"),
                Column("On order", "quantityOnOrder", "number"),
                Column("Reorder point", "reorderPoint", "number"),
            ),
            group="itemType",
        ),
        Screen(
            "Customers",
            "customers",
            (
                Column("Customer", "companyName", under="entityId"),
                Column("Sales rep", "salesRep", "person"),
                Column("Balance", "balance", "money", under="currency"),
                Column("Overdue balance", "overdueBalance", "money"),
                Column("Days overdue", "daysOverdue", "number"),
                Column("Hold", "creditHold", "status"),
            ),
            sort="-daysOverdue",
        ),
        Screen(
            "Period Close Checklist",
            "close_tasks",
            (
                Column("Task", "task", under="notes"),
                Column("Period", "period"),
                Column("Status", "status", "status"),
                Column("Modified by", "modifiedBy", "person"),
                Column("Date modified", "dateModified", "date"),
            ),
            sort="sequence",
        ),
    ),
    asks=(
        Ask("Why can't we pay Litware's bill LW-88213?", "ns_get_record", {"record": BLOCKED_INVOICE}),
        Ask("What is waiting for me in NetSuite?", "ns_get_reminders"),
        Ask("How did last month go, compared with the month before?", "ns_run_report", {"report": "Income Statement"}),
        Ask("Which customers are overdue, and for how long?", "ns_run_report", {"report": "A/R Aging Summary"}),
        Ask("Who is waiting for Desk Docks, and when do the next ones arrive?", "ns_get_record", {"record": "CD-40"}),
        Ask("Approve the order for Maya Fischer's laptop.", "ns_approve_transaction", {"transaction": "PO2212"}),
        Ask(
            "Tailspin Toys paid INV10637 by wire, 21,060 dollars. Record it.",
            "ns_create_customer_payment",
            {"customer": "Tailspin Toys", "amount": 21060, "invoices": ["INV10637"], "payment_method": "Wire"},
        ),
        Ask("How far are we with closing the books?", "ns_get_period_close_checklist"),
        Ask(
            "Quote Bellows College 12 Room Bars with installation.",
            "ns_create_record",
            {
                "record_type": ESTIMATE,
                "customer": "Bellows College",
                "items": {"CS-500": 12, "SV-INST": 12},
            },
        ),
        Ask(
            "Raise the reorder point of the Desk Dock to 150.",
            "ns_update_item",
            {"item": "CD-40", "reorder_point": 150},
        ),
    ),
    skill=Skill(
        name="netsuite-orders-and-books",
        description=(
            "Use when the user asks about sales orders, invoices, estimates, purchase orders, vendor bills, customer "
            "balances, stock, reports, KPIs or the month-end close in Oracle NetSuite, or wants to approve a bill or a "
            "purchase order, record a customer payment, create an order or an estimate, or complete a close task."
        ),
        body="""Help the person run orders, payables, receivables and the close in NetSuite.

## Find out

- "What is waiting for me?": call `ns_get_reminders`. Start with the approvals.
- One bill, order, invoice, customer or item: call `ns_get_record`. For a bill it also compares the price with the
  purchase order, which explains most blocked bills.
- Several transactions: call `ns_find_transactions`. The lists that the team uses every day are saved searches:
  `ns_list_saved_searches`, then `ns_run_saved_search`.
- Money: call `ns_run_report` for the income statement and for aging, and `ns_get_kpis` for a quick look. Take totals
  from there. Don't add up lists yourself.
- Before you promise a delivery, call `ns_get_record` for the item. What counts is what is available, who waits already
  and when more arrives, not what is on hand.

## Change something

1. Look the record up first, so you change the right one.
2. Say what will happen, with number, name and amount, and wait for the person to agree.
3. Then call the tool, for example `ns_approve_transaction`, `ns_create_customer_payment` or `ns_create_record`.
4. Tell the person the new status or balance.

If a bill costs more than its purchase order, show the difference first and ask for a reason. Never make one up.
If NetSuite says no, because of a limit, a credit hold or a closed period, explain the rule and what works instead.

## How to answer

- Lead with the answer, then at most seven lines with number, name, amount and date.
- Always give the currency. Use US dollars to add up several currencies.
- Say "47 days overdue" instead of only the due date.""",
    ),
    tones={status: tone for tone, statuses in TONES.items() for status in statuses},
)

US, UK, DE, SG = "Contoso Inc.", "Contoso UK Ltd", "Contoso GmbH", "Contoso Singapore Pte. Ltd."
SUBSIDIARIES = (
    (US, "", "United States", "USD"),
    (UK, US, "United Kingdom", "GBP"),
    (DE, US, "Germany", "EUR"),
    (SG, US, "Singapore", "SGD"),
)
SELLER = {"GBP": UK, "EUR": DE, "CHF": DE, "SGD": SG}
"""The subsidiary that sells in this currency. The parent takes the rest."""
RATES = {"USD": 1.0, "GBP": 1.27, "EUR": 1.08, "CHF": 1.12, "SGD": 0.74, "CAD": 0.73}
"""US dollars for one unit."""
PRICE_LISTS = {"USD": 1.0, "GBP": 1.30, "EUR": 1.15, "CHF": 1.22, "SGD": 0.77, "CAD": 0.72}
"""The same on the day when the price lists were made. They change once a year."""

# Days to pay, and the credit limit in the customer's currency
CREDIT = {
    "Northwind Traders": (30, 150_000), "Fabrikam": (60, 300_000), "Adventure Works Cycles": (30, 120_000),
    "Tailspin Toys": (30, 40_000), "Woodgrove Bank": (45, 400_000), "Humongous Insurance": (45, 350_000),
    "Alpine Ski House": (30, 40_000), "Lucerne Publishing": (30, 40_000), "Wide World Importers": (30, 120_000),
    "Margie's Travel": (14, 5_000), "Bellows College": (30, 150_000), "Relecloud": (45, 350_000),
    CITY_POWER: (30, 120_000), "Fourth Coffee": (30, 45_000),
}  # fmt: skip
ON_HOLD = ("Tailspin Toys", "Margie's Travel")

ASSEMBLY, STOCK, SERVICE = "Assembly Item", "Inventory Item", "Service Item"
# Type, reorder point, preferred stock level, then the part that it is built from, or the vendor
STOCKING = {
    "CS-200": (ASSEMBLY, 200, 450, ""), "CS-500": (ASSEMBLY, 60, 140, "RB-1100"), "CE-21": (ASSEMBLY, 100, 200, ""),
    "CN-10": (ASSEMBLY, 900, 2500, ""), "CH-70": (ASSEMBLY, 600, 1500, ""), "CW-30": (ASSEMBLY, 500, 1000, ""),
    "CP-27": (ASSEMBLY, 150, 300, ""), "CP-34": (ASSEMBLY, 20, 80, ""), "CA-12": (ASSEMBLY, 100, 300, "AM-4010"),
    "CD-40": (STOCK, 90, 400, "Litware"), "CU-65": (STOCK, 1500, 4000, "Litware"),
    "CC-02": (STOCK, 2000, 6000, "Litware"), "AM-4010": (STOCK, 200, 800, "Litware"),
    "RB-1100": (STOCK, 400, 1000, "VanArsdel"), "RB2-1100": (STOCK, 500, 2000, "VanArsdel"),
    "RB2-1200": (STOCK, 1000, 4000, "Litware"),
}  # fmt: skip
# Parts and services, which only this system knows, with price, cost and stock
PARTS = (
    ("AM-4010", "Air Quality Sensor", None, 21.40, 0),
    ("RB-1100", "Room Bar Housing", None, 31.20, 860),
    ("RB2-1100", "Room Bar 2 Housing", None, 38.40, 0),
    ("RB2-1200", "Room Bar 2 Speaker Driver", None, 11.60, 3952),
    ("SV-INST", "Room Installation", 690.00, 402.00, 0),
    ("SV-TRN", "Training Day on Site", 1250.00, 610.00, 0),
)

OPEN, HELD, PARTLY = "Pending Fulfillment", "Pending Approval", "Pending Billing/Partially Fulfilled"
# Items and quantities of the big deals. At list prices they add up to what sales signed or offered.
FLOOR = "CS-500:16 CS-200:48 CE-21:24 CN-10:48 CA-12:24 SV-INST:24"
FIVE_FLOORS = "CS-500:80 CS-200:240 CE-21:120 CN-10:240 CA-12:120 SV-INST:120"
CLASSROOMS = "CS-500:18 CS-200:126 CN-10:84 CA-12:42 SV-INST:42 SV-TRN:3"
ROOMS_9 = "CS-500:8 CS-200:9 CE-21:9 CN-10:9 CP-27:9 CC-02:9 SV-INST:9"
ROOMS_28 = "CS-500:28 CS-200:56 CE-21:28 CP-34:28 CP-27:28 CC-02:56 SV-INST:28"
ROOMS_51 = "CS-500:40 CS-200:60 CE-21:51 CP-27:20 CP-34:20 SV-INST:51 SV-TRN:5"
ROOMS_64 = "CS-500:50 CS-200:128 CE-21:64 CN-10:64 CA-12:64 SV-INST:64 SV-TRN:2"
ROOMS_88 = "CS-500:60 CS-200:176 CE-21:88 CA-12:88 CC-02:88 SV-INST:88 SV-TRN:4"
# Number, customer, days ago, ships or expires in, status, lines, memo
ORDERS = (
    ("SO10421", "Woodgrove Bank", 48, 12, PARTLY, FIVE_FLOORS, "120 rooms on five floors, three are done"),
    ("SO10466", "Fabrikam", 22, -3, OPEN, "CD-40:60 CP-34:40", "The displays may ship first"),
    ("SO10469", "Tailspin Toys", 19, 2, HELD, "CD-40:85", "Held by credit control"),
    ("SO10472", "Alpine Ski House", 17, 4, "Cancelled", "CA-12:10", "Could not wait for the Air Monitors"),
    ("SO10473", "Bellows College", 16, 9, OPEN, CLASSROOMS, "42 classrooms, all on one truck"),
    ("SO10474", "Fourth Coffee", 16, -2, OPEN, "CD-40:12 CU-65:12", "For the roastery, not for the shops"),
    ("SO10477", "Fabrikam", 14, -3, "Pending Billing", "CN-10:300", "Sensors for building C, all shipped"),
    ("SO10480", "Wide World Importers", 13, -1, OPEN, "CD-40:24", "Due 30 days after delivery, as agreed"),
    ("SO10488", "Humongous Insurance", 9, 33, OPEN, ROOMS_64, "64 rooms, in one delivery"),
    ("SO10496", "Lucerne Publishing", 4, 7, OPEN, "CP-27:35 CD-40:6 CC-02:70", "Desks for editors"),
    ("EST1168", "Margie's Travel", 52, -22, "Expired", "CD-40:10", "Docks for ten travel advisers"),
    ("EST1172", "Humongous Insurance", 38, -8, "Processed", ROOMS_64, "64 rooms"),
    ("EST1179", CITY_POWER, 27, 18, "Open", ROOMS_28, "28 rooms, waits for the security review"),
    ("EST1181", "Adventure Works Cycles", 24, 30, "Open", "CD-40:120 CP-27:120", "Waits for a firm date"),
    ("EST1192", "Fabrikam", 8, 22, "Open", "CH-70:620", "Ola Nwosu asks for 12% off"),
    ("EST1195", "Humongous Insurance", 5, 25, "Open", "CP-27:260", "Claims teams, two deliveries of 130"),
)
PROGRESS = {"SO10421": (0.6, 0.4), "SO10477": (1, 0)}
"""The part of an order that has shipped, and the part that is on an invoice."""
CREATED_FROM = {"SO10488": "EST1172", "INV10704": "SO10421", "INV10736": "SO10421"}

# Number, customer, days ago, lines, memo
INVOICES = (
    ("INV10590", "Margie's Travel", 118, "CW-30:12", "Webcams for the Dublin office"),
    ("INV10634", "Relecloud", 78, ROOMS_88, "88 rooms in three towers"),
    ("INV10637", "Tailspin Toys", 77, "CH-70:90 CU-65:90", "Headsets for all designers"),
    ("INV10649", "Fabrikam", 66, "CW-30:180 CU-65:180", "For the engineering offices"),
    ("INV10652", "Wide World Importers", 64, "CH-70:200", "160 paid, 40 headsets in dispute"),
    ("INV10671", "Tailspin Toys", 52, "CP-27:40 CC-02:80", "Displays for the studio"),
    ("INV10682", "Fourth Coffee", 44, "CW-30:35 CH-70:35", "Online training for new baristas"),
    ("INV10688", "Northwind Traders", 41, ROOMS_51, "51 rooms in six depots"),
    ("INV10694", "Bellows College", 37, "CS-200:30 CN-10:30", "Music school, paid from two budgets"),
    ("INV10704", "Woodgrove Bank", 33, FLOOR, "Floor 1 of 5"),
    ("INV10716", "Wide World Importers", 27, "CP-27:130 SV-INST:4", "130 displays for the new office"),
    ("INV10722", "Adventure Works Cycles", 24, "CH-70:140 CW-30:140", "Kits for the sales team"),
    ("INV10725", "Fabrikam", 22, "CN-10:520", "Sensors for buildings A and B"),
    ("INV10727", "Alpine Ski House", 21, ROOMS_9, "9 rooms, corrected from ten"),
    ("INV10731", "Wide World Importers", 19, "CU-65:400 CC-02:900", "Chargers and cables for resale"),
    ("INV10736", "Woodgrove Bank", 13, FLOOR, "Floor 2 of 5"),
    ("INV10739", "Relecloud", 10, "CW-30:420", "Webcams for everyone at home"),
    ("INV10744", "Humongous Insurance", 7, "SV-TRN:3 CH-70:260", "Claims teams, with training"),
    ("INV10750", "Northwind Traders", 2, "CH-70:110", "Headsets for buyers and planners"),
)
# Number, days ago, invoice, amount or nothing for all of it, method
PAYMENTS = (
    ("PYMT1978", 36, "INV10652", 26_240, "Wire"),
    ("PYMT1983", 33, "INV10634", None, "Wire"),
    ("PYMT2009", 9, "INV10688", None, "Wire"),
    ("PYMT2011", 6, "INV10704", None, "ACH"),
    ("PYMT2013", 4, "INV10694", 8_000, "Check"),
)

MARKETING, IT, FREIGHT = "6100 Marketing", "6150 IT and Telephone", "6300 Freight and Delivery"
TESTING, FEES = "6350 Testing and Certification", "6600 Professional Fees"
FULL, DUE, PART, ASKED = "Fully Billed", "Pending Receipt", "Partially Received", "Pending Supervisor Approval"
DATUM, COURIERS = "A. Datum Corporation", "Consolidated Messenger"
DRIVERS = 4000
AGREED, BILLED = (round(x / DRIVERS, 2) for x in (world.BLOCKED_INVOICE_AGREED, world.BLOCKED_INVOICE_AMOUNT))
LAPTOP = f"Laptop with service for {world.NEW_HIRE}, new in {world.NEW_HIRE_CITY}"
# Number, vendor, days ago, receive by, status, item or account, quantity, rate, created by, memo
PURCHASES = (
    ("PO2171", "Litware", 79, -26, FULL, "CU-65", 2000, 15.20, "Hana Suzuki", "Chargers for all warehouses"),
    ("PO2176", "Litware", 72, -52, FULL, "RB2-1200", DRIVERS, AGREED, "Hana Suzuki", "Room Bar 2, at a fixed price"),
    ("PO2181", "VanArsdel", 62, -37, FULL, "RB-1100", 900, 31.20, "Lee Gu", "40 came with scratches"),
    ("PO2189", "Litware", 45, -9, DUE, "AM-4010", 800, 21.40, "Hana Suzuki", "Two reminders, no new date"),
    ("PO2190", DATUM, 44, 4, PART, IT, 1, 24780, "Kenji Mori", "Network for the new London office"),
    ("PO2193", "Trey Research", 37, 24, DUE, TESTING, 1, 14800, "Irvin Sayers", "Room Bar 2, certification"),
    ("PO2195", "Litware", 34, world.DOCK_DELIVERY, DUE, "CD-40", 600, 96.30, "Hana Suzuki", "Moved back by a week"),
    ("PO2209", "Southridge Video", 4, 18, ASKED, MARKETING, 1, 11850, "Megan Bowen", "Room Bar 2, teaser film"),
    ("PO2212", DATUM, 3, world.NEW_HIRE_START - 3, ASKED, IT, 1, 2790, "Samira Nasser", LAPTOP),
    ("PO2213", "VanArsdel", 2, 28, ASKED, "RB2-1100", 2000, 38.40, "Hana Suzuki", "Room Bar 2, housings for two runs"),
    ("PO2214", COURIERS, 0, 1, ASKED, FREIGHT, 1, 182.40, "Rosalind Meyer", "Room Bar 2, two units to Trey Research"),
)
# Number, vendor, days ago, purchase order, item or account, quantity, rate, days since it was paid, memo
BILLS = (
    ("FU-2204", "First Up Consultants", 52, "", FEES, 1, 14500, 0, "Retail study, first part"),
    (BLOCKED_INVOICE, "Litware", 47, "PO2176", "RB2-1200", DRIVERS, BILLED, 0, "Litware blames the price of magnets"),
    ("SV-1131", "Southridge Video", 44, "", MARKETING, 1, 9800, 15, "Film for the Quiet offices campaign"),
    ("VA-5518", "VanArsdel", 35, "PO2181", "RB-1100", 900, 31.20, 0, "Walt Perkins wants 40 housings replaced first"),
    ("PW-3341", "Proseware", 28, "", IT, 1, 4350, 0, "Design software, licenses for a year"),
    ("CM-70366", COURIERS, 25, "", FREIGHT, 1, 6412.80, 0, "Two weights are wrong, asked for a new bill"),
    ("TR-2198", "Trey Research", 24, "", TESTING, 1, 3420, 0, "Presence Sensor, yearly radio test"),
    ("LW-88790", "Litware", 24, "PO2171", "CU-65", 2000, 15.20, 0, "All 2,000 are here, a day late"),
    ("PC-20880", "The Phone Company", 20, "", IT, 1, 2946.15, 0, "Phones and internet, all US sites"),
    ("AD-60488", DATUM, 16, "", IT, 1, 3480, 0, "Server warranty, two more years"),
    ("GD-3191", "Graphic Design Institute", 8, "", MARKETING, 1, 1740, 0, "Room Bar 2, launch posters"),
    ("CM-70431", COURIERS, 6, "", FREIGHT, 1, 3218.45, 0, "Parcels to customers, a third by express"),
)
APPROVERS = {
    BLOCKED_INVOICE: SEAT, "PO2209": SEAT, "PO2212": SEAT, "PO2214": SEAT, "PO2213": "Amira Haddad",
    "AD-60488": "Allan Deyoung", "CM-70431": "Nestor Wilke", "SO10469": "Amira Haddad",
}  # fmt: skip
BUYER = {"PO2190": UK, "PO2212": DE, "GD-3191": DE}
"""The subsidiary that buys, if it isn't the parent."""

# Customer, days ago, type, author, title, note
NOTES = (
    ("Tailspin Toys", 12, "Note", "Amira Haddad", "Credit hold", "No new orders until both invoices are paid."),
    ("Tailspin Toys", 3, "Phone Call", "Pradeep Gupta", "Payment promised",
     "Lucia Alvarez says both invoices are in their next payment run. She could not name a day."),
    ("Wide World Importers", 9, "E-mail", "Sofia Keller", "40 headsets missing",
     "Anouk Visser paid for 160 of 200 headsets. One pallet never arrived. Oliver Brandt asks the carrier."),
    ("Fourth Coffee", 5, "Phone Call", "Marcus Lee", "Invoice got lost",
     "INV10682 went to an old mailbox. Sent it again to Yara Costa, she pays this week."),
    ("Margie's Travel", 27, "Note", "Pradeep Gupta", "Third statement",
     "No answer to three statements. If nothing comes by the end of the month, we write off INV10590."),
    ("Adventure Works Cycles", 2, "Phone Call", "Isaiah Langer", "Wants a firm date",
     "Theo Marsh signs for 120 docks and displays when we name a day for the docks. I said three weeks."),
    ("Bellows College", 8, "Note", "Isaiah Langer", "One delivery only",
     "Ruth Ellison wants everything on one truck, so the order waits for the Air Monitors."),
    (CITY_POWER, 1, "Phone Call", "Priya Raman", "Waits for the security report",
     "Graham Holt signs when their security team has read the penetration test. Felix Andersson has the report."),
)  # fmt: skip

DONE = "Completed"
# Task, status, days ago, by, notes
CLOSE = (
    ("Lock A/R", DONE, 6, "Pradeep Gupta", "All invoices are out"),
    ("Lock A/P", DONE, 5, "Lena Hoffmann", "Two late bills went into the new month"),
    ("Lock Payroll", DONE, 5, "Pradeep Gupta", "Bonus for the plant is included"),
    ("Lock All", DONE, 4, "Pradeep Gupta", ""),
    ("Resolve Date/Period Mismatches", DONE, 4, "Pradeep Gupta", "Three receipts moved to the right month"),
    ("Review Negative Inventory", DONE, 3, "Walt Perkins", "None left after the count in Louisville"),
    ("Review Inventory Cost Accounting", "In Progress", 1, "Pradeep Gupta", "Check the new cost of the Room Bar"),
    ("Create Intercompany Adjustments", "Not Started", 0, None, "The Munich team installed rooms for the UK"),
    ("Revalue Open Foreign Currency Balances", "Not Started", 0, None, "Five currencies besides the dollar"),
    ("Calculate Consolidated Exchange Rates", "Not Started", 0, None, ""),
    ("Eliminate Intercompany Transactions", "Not Started", 0, None, "Stock that Louisville sent to Munich"),
    ("Close Period", "Not Started", 0, None, "After this, nobody can post to the month"),
)

SECTIONS = ("Income", "Cost Of Sales", "Expense", "Other Income", "Other Expense")
INCOME, COGS, EXPENSE, OTHER_INCOME, OTHER_EXPENSE = SECTIONS
# Account, section of the income statement, then US dollars last month, the month before and a year ago
ACCOUNTS = (
    ("4010 Sales : Meeting Rooms", INCOME, 389_289.60, 377_141.30, 318_902.75),
    ("4020 Sales : Personal Devices", INCOME, 234_278.00, 225_975.25, 207_418.60),
    ("4030 Sales : Desks", INCOME, 116_184.95, 150_142.55, 139_876.20),
    ("4040 Sales : Buildings", INCOME, 74_310.40, 71_992.40, 61_205.10),
    ("4050 Sales : Accessories", INCOME, 40_516.45, 39_917.80, 37_380.95),
    ("4100 Services : Installation and Training", INCOME, 92_929.60, 109_723.55, 71_450.00),
    ("5010 Cost of Goods Sold", COGS, 359_728.60, 371_919.10, 322_064.35),
    ("5050 Installation Costs", COGS, 57_340.50, 66_826.90, 44_120.00),
    ("5100 Inbound Freight and Duty", COGS, 23_065.50, 17_577.95, 16_248.30),
    ("6010 Salaries and Benefits", EXPENSE, 271_301.60, 269_186.70, 244_730.00),
    (MARKETING, EXPENSE, 41_519.25, 35_940.45, 30_115.80),
    (IT, EXPENSE, 26_112.00, 24_810.25, 22_964.40),
    ("6200 Rent and Facilities", EXPENSE, 29_800.00, 29_800.00, 28_650.00),
    (FREIGHT, EXPENSE, 20_956.10, 16_915.40, 15_870.25),
    (TESTING, EXPENSE, 14_234.60, 12_878.30, 4_310.00),
    (FEES, EXPENSE, 15_747.20, 15_180.00, 12_060.00),
    ("6800 Depreciation", EXPENSE, 9_640.00, 9_640.00, 8_915.00),
    ("7010 Interest Income", OTHER_INCOME, 1_245.35, 1_242.50, 1_108.25),
    ("8020 Interest and Exchange Losses", OTHER_EXPENSE, 5_975.15, 6_213.40, 5_102.60),
)
CASH = 1_132_573.25
"""In all bank accounts together, in US dollars."""

ACTIVE = (OPEN, PARTLY, "Pending Billing")
"""Sales orders that still have to ship or to be billed."""
COMING = (DUE, PART)
"""Purchase orders that the vendor still has to deliver."""
TOLERANCE = 2
"""Percent that a bill may be above its purchase order."""
GRACE = 45
"""Days overdue after which a customer gets no new orders."""


def _month(day: date, back: int = 0) -> date:
    """The first day of a month, or of the month so many months earlier."""
    count = day.year * 12 + day.month - 1 - back
    return date(count // 12, count % 12 + 1, 1)


def _late(db: Db, t: Record) -> int:
    """Days past the due date, while something is still to be paid."""
    owed = t["status"] == "Open" and t.get("amountRemaining")
    return max(0, (db.today - date.fromisoformat(t["dueDate"])).days) if owed else 0


def _line(item: Record, quantity: int, currency: str) -> Record:
    """One line of a sale at list price, which is in US dollars and round in every other currency."""
    rate = item["basePrice"] if currency == "USD" else float(round(item["basePrice"] / PRICE_LISTS[currency]))
    amount = {"quantity": quantity, "rate": rate, "amount": round(quantity * rate, 2)}
    return {"item": item["itemId"], "description": item["displayName"], **amount}


def _commit(db: Db, lines: list[Record], shipped: float = 0, billed: float = 0) -> None:
    """Promises stock to the lines of a sales order. What isn't there is back ordered."""
    for line in lines:
        item = db.get("items", line["item"])
        line["quantityFulfilled"] = round(line["quantity"] * shipped)
        line["quantityBilled"] = round(line["quantity"] * billed)
        if item["itemType"] != SERVICE:
            wanted = line["quantity"] - line["quantityFulfilled"]
            promised = min(wanted, item["quantityAvailable"])
            line |= {"quantityCommitted": promised, "quantityBackOrdered": wanted - promised}
            counts = {"quantityAvailable": -promised, "quantityCommitted": promised}
            counts["quantityBackOrdered"] = wanted - promised
            db.change("items", item["itemId"], **{name: item[name] + change for name, change in counts.items()})


def _book(db: Db, kind: str, number: str, entity: str, day: str, currency: str, lines: list[Record], **more) -> Record:
    """Adds a transaction. Its total is the sum of its lines, or of what a payment is applied to."""
    total = round(sum(line["amount"] for line in lines or more["apply"]), 2)
    record = {
        "tranId": number,
        "internalId": str(41307 + 7 * len(db.rows("transactions"))),
        "type": kind,
        "center": "Payables" if kind in (PO, BILL) else "Sales",
        "entity": entity,
        "subsidiary": SELLER.get(currency, US),
        "tranDate": day,
        "currency": currency,
        "total": total,
        **({"amountRemaining": total} if kind in (INV, BILL) else {}),
        **more,
        "lines": lines,
    }
    return db.add("transactions", number, record)


def _unbilled(order: Record, what: str = "quantity") -> float:
    """What is not on an invoice yet, of everything that was ordered or only of what has shipped."""
    return round(sum((line[what] - line["quantityBilled"]) * line["rate"] for line in order["lines"]), 2)


def _settle(db: Db, customer: str) -> Record:
    """What a customer owes and has on order, in the customer's own currency."""
    rows = db.rows("transactions", entity=customer)
    unpaid = [t for t in rows if t["type"] == INV and t["amountRemaining"]]
    return {
        "balance": round(sum(t["amountRemaining"] for t in unpaid), 2),
        "overdueBalance": round(sum(t["amountRemaining"] for t in unpaid if _late(db, t)), 2),
        "daysOverdue": max((_late(db, t) for t in unpaid), default=0),
        "unbilledOrders": round(sum(_unbilled(t) for t in rows if t["type"] == SO and t["status"] in ACTIVE), 2),
    }


def _records(fields: str, rows: Iterable[tuple]) -> list[Record]:
    return [dict(zip(fields.split(), row, strict=True)) for row in rows]


@system.seed
def seed(db: Db) -> None:
    db.fill("transactions", [], key="tranId")
    db.fill("subsidiaries", _records("name parent country currency", SUBSIDIARIES), key="name")
    products = ((p.code, p.name, p.price, p.cost, p.stock) for p in world.PRODUCTS)
    items = _records("itemId displayName basePrice averageCost quantityOnHand", (*products, *PARTS))
    for item in items:
        if item["itemId"] in STOCKING:
            kind, reorder, preferred, source = STOCKING[item["itemId"]]
            item |= {"itemType": kind, "quantityAvailable": item["quantityOnHand"], "quantityCommitted": 0}
            item |= {"quantityBackOrdered": 0, "quantityOnOrder": 0, "reorderPoint": reorder}
            item |= {"preferredStockLevel": preferred}
            if source:
                item["component" if kind == ASSEMBLY else "preferredVendor"] = source
        else:
            item |= {"itemType": SERVICE, "quantityOnHand": None}
    db.fill("items", items, key="itemId")

    clients = {c.name: c for c in world.CUSTOMERS}
    billed = ((n, name, ago, CREDIT[name][0] - ago, "Open", lines, memo) for n, name, ago, lines, memo in INVOICES)
    for number, name, ago, ahead, status, wanted, memo in (*ORDERS, *billed):
        kind, date_name = {"S": (SO, "shipDate"), "E": (ESTIMATE, "expires"), "I": (INV, "dueDate")}[number[0]]
        currency = clients[name].currency
        pairs = (pair.split(":") for pair in wanted.split())
        lines = [_line(db.get("items", code), int(quantity), currency) for code, quantity in pairs]
        if status in ACTIVE:
            _commit(db, lines, *PROGRESS.get(number, ()))
        more = {"status": status, date_name: db.workday(ahead) if kind == SO else db.day(ahead), "memo": memo}
        more |= {"nextApprover": APPROVERS.get(number), "createdFrom": CREATED_FROM.get(number)}
        _book(db, kind, number, name, db.day(-ago), currency, lines, **more)
    for number, ago, invoice, amount, method in PAYMENTS:
        paid = db.get("transactions", invoice)
        apply = [{"invoice": invoice, "amount": float(amount or paid["total"])}]
        left = round(paid["total"] - apply[0]["amount"], 2)
        db.change("transactions", invoice, status="Open" if left else "Paid In Full", amountRemaining=left)
        status = "Not Deposited" if ago < 5 else "Deposited"
        more = {"status": status, "paymentMethod": method, "memo": f"For {invoice}", "apply": apply}
        _book(db, PAYMENT, number, paid["entity"], db.day(-ago), paid["currency"], [], **more)

    vendors = {v.name: v for v in world.SUPPLIERS}

    def buy(kind: str, number: str, name: str, ago: int, what: str, quantity: float, rate: float, **more) -> None:
        item = db.get("items", what)
        label = {"item": what, "description": item["displayName"]} if item else {"account": what}
        line = {**label, "quantity": quantity, "rate": float(rate), "amount": round(quantity * rate, 2)}
        person = vendors[name].contact
        more |= {"subsidiary": BUYER.get(number, US), "contact": f"{person} <{world.email_at(name, person)}>"}
        more |= {"nextApprover": APPROVERS.get(number)}
        _book(db, kind, number, name, db.day(-ago), vendors[name].currency, [line], **more)

    for number, name, ago, arrives, status, what, quantity, rate, by, memo in PURCHASES:
        more = {"status": status, "dueDate": db.workday(arrives), "createdBy": by, "memo": memo}
        buy(PO, number, name, ago, what, quantity, rate, **more)
        if status == DUE and what in STOCKING:
            db.change("items", what, quantityOnOrder=quantity)
    for number, name, ago, order, what, quantity, rate, paid, memo in BILLS:
        status = HELD if number in APPROVERS else "Paid In Full" if paid else "Open"
        more = {"status": status, "dueDate": db.day(vendors[name].terms - ago), "createdFrom": order, "memo": memo}
        buy(BILL, number, name, ago, what, quantity, rate, **more)
        if paid:
            db.change("transactions", number, amountRemaining=0, datePaid=db.day(-paid))

    fields = "entityId companyName category contact email salesRep subsidiary currency terms creditLimit creditHold"
    customers = []
    for c in world.CUSTOMERS:
        person, (days, limit), hold = c.contacts[0][0], CREDIT[c.name], "On" if c.name in ON_HOLD else "Auto"
        about = (f"CUS{c.number}", c.name, c.industry, person, world.email_at(c.name, person), c.owner)
        customers.append((*about, SELLER.get(c.currency, US), c.currency, f"Net {days}", limit, hold))
    db.fill("customers", [r | _settle(db, r["companyName"]) for r in _records(fields, customers)], key="companyName")
    fields = "internalId customer noteDate noteType author title note"
    notes = ((str(5120 + i), n[0], db.day(-n[1]), *n[2:]) for i, n in enumerate(NOTES))
    db.fill("notes", _records(fields, notes), key="internalId")
    fields = "account acctType lastMonth monthBefore yearAgo"
    db.fill("accounts", _records(fields, (*ACCOUNTS, ("1010 Bank", "Bank", CASH, None, None))), key="account")
    tasks = []
    for n, (name, status, ago, by, notes) in enumerate(CLOSE, 1):
        # Nothing about last month can be finished before this month began.
        when = db.day(max(-ago, 1 - db.start.day)) if by else None
        tasks.append((n, f"{_month(db.start, 1):%b %Y}", name, status, by, when, notes))
    db.fill("close_tasks", _records("sequence period task status modifiedBy dateModified notes", tasks), key="sequence")
    db.fill("saved_searches", _records("searchId title recordType owner", (s[:4] for s in SEARCHES)), key="searchId")


# ---- What the tools share --------------------------------------------------------------------------------------------


def _usd(*rows: Record, field: str = "total") -> float:
    """What transactions are worth together, in US dollars."""
    return round(sum(round(t[field] * RATES[t["currency"]], 2) for t in rows), 2)


def _row(db: Db, t: Record) -> Record:
    """A transaction as it appears in a list."""
    fields = ("tranId", "type", "entity", "tranDate", "dueDate", "shipDate", "expires", "status", "total", "currency")
    shown = pick(t, *fields, "amountRemaining", "nextApprover", "memo")
    shown |= {"totalUSD": None if t["currency"] == "USD" else _usd(t), "daysOverdue": _late(db, t) or None}
    return {name: value for name, value in shown.items() if value not in (None, "")}


def _list(db: Db, rows: list[Record], limit: int = 25) -> Record:
    """Transactions with their count and their sums in US dollars: all of it, and what is still open."""
    owed = [t for t in rows if t.get("amountRemaining")]
    sums = {"totalUSD": _usd(*rows), **({"amountRemainingUSD": _usd(*owed, field="amountRemaining")} if owed else {})}
    return {"count": len(rows), **sums, "transactions": [_row(db, t) for t in rows[: max(1, limit)]]}


def _one(db: Db, rows: Iterable[Record], what: str, noun: str) -> Record:
    """Looks up one record among these only, by its number, code or name."""
    table = {r.get("tranId") or r.get("itemId") or r["companyName"]: r for r in rows}
    return Db({noun: table}, db.start, db.today, db.me).need(noun, what, "companyName", "displayName", noun=noun)


def _found(db: Db, kind: str, *statuses: str) -> list[Record]:
    return [t for t in db.rows("transactions", type=kind) if t["status"] in statuses]


def _limit(person: Colleague) -> int:
    """How much a person may approve, in US dollars."""
    by_level = {7: 1_000_000, 6: 50_000, 5: 25_000, 4: 10_000}
    return 250_000 if person.job == "Chief Financial Officer" else by_level.get(person.level, 1_000)


def _to_order(item: Record) -> int:
    """How many to buy or build. None while the stock, with what is on its way, stays above the reorder point."""
    if item["itemType"] == SERVICE:
        return 0
    soon = item["quantityAvailable"] + item["quantityOnOrder"] - item["quantityBackOrdered"]
    return item["preferredStockLevel"] - soon if soon < item["reorderPoint"] else 0


def _back_orders(db: Db, item: str = "") -> list[Record]:
    """Lines of sales orders that wait for stock, the earliest first."""
    fields = ("item", "quantity", "quantityFulfilled", "quantityCommitted", "quantityBackOrdered")
    rows = [
        {**pick(t, "tranId", "entity", "shipDate"), **pick(line, *fields)}
        for t in db.rows("transactions", type=SO)
        for line in t["lines"]
        if line.get("quantityBackOrdered") and item in ("", line["item"])
    ]
    return sorted(rows, key=lambda r: r["shipDate"])


def _arriving(db: Db, *items: str) -> list[Record]:
    """Deliveries of these items that vendors still have to make."""
    orders = [(t, t["lines"][0]) for t in _found(db, PO, *COMING) if "item" in t["lines"][0]]
    fields = ("tranId", "entity", "dueDate", "memo")
    return [{**pick(t, *fields), **pick(line, "item", "quantity")} for t, line in orders if line["item"] in items]


def _undecided(db: Db, item: str) -> list[Record]:
    """Orders on hold and open estimates with this item. Nothing is promised to them yet."""
    rows = _found(db, SO, HELD) + _found(db, ESTIMATE, "Open")
    fields = ("tranId", "entity", "status", "memo")
    return [pick(t, *fields) | {"quantity": x["quantity"]} for t in rows for x in t["lines"] if x["item"] == item]


def _match(db: Db, bill: Record) -> Record | None:
    """Compares a bill with its purchase order, as NetSuite does before anybody can pay it."""
    order = db.get("transactions", bill.get("createdFrom") or "")
    if bill["type"] != BILL or not order:
        return None
    ordered, billed = order["lines"][0], bill["lines"][0]
    expected = round(ordered["rate"] * billed["quantity"], 2)
    over = round(bill["total"] - expected, 2)
    percent = round(100 * over / expected, 1)
    result = f"Above the tolerance of {TOLERANCE}%" if percent > TOLERANCE else "Matched"
    rates = {"orderRate": ordered["rate"], "billRate": billed["rate"], "quantity": billed["quantity"]}
    amounts = {"orderAmount": expected, "variance": over, "variancePercent": percent}
    return {"purchaseOrder": order["tranId"], **rates, **amounts, "result": result}


def _aging(db: Db, kind: str, subsidiary: str = "") -> Record:
    """Open invoices or bills in US dollars, by how late they are."""
    names = ("Current", "1 - 30", "31 - 60", "61 - 90", "> 90")
    rows: dict[str, Record] = {}
    for t in _found(db, kind, "Open"):
        if subsidiary in ("", t["subsidiary"]):
            row = rows.setdefault(t["entity"], {"name": t["entity"], **dict.fromkeys(names, 0), "total": 0})
            for column in (names[min(4, (_late(db, t) + 29) // 30)], "total"):
                row[column] = round(row[column] + _usd(t, field="amountRemaining"), 2)
    listed = sorted(rows.values(), key=lambda r: (r["Current"] - r["total"], -r["total"]))
    totals = {name: round(sum(r[name] for r in listed), 2) for name in (*names, "total")}
    return {"rows": listed, "totals": totals, "overdue": round(totals["total"] - totals["Current"], 2)}


def _statement(db: Db, column: str) -> dict[str, float]:
    """One column of the income statement, with the rows in the order in which NetSuite shows them."""
    rows: dict[str, float] = {}
    for section in SECTIONS:
        accounts = {a["account"]: a[column] for a in db.rows("accounts", acctType=section)}
        rows |= accounts | {f"Total - {section}": round(sum(accounts.values()), 2)}
        if section == COGS:
            rows["Gross Profit"] = round(rows[f"Total - {INCOME}"] - rows[f"Total - {COGS}"], 2)
        elif section == EXPENSE:
            rows["Net Ordinary Income"] = round(rows["Gross Profit"] - rows[f"Total - {EXPENSE}"], 2)
    rows["Net Other Income"] = round(rows[f"Total - {OTHER_INCOME}"] - rows[f"Total - {OTHER_EXPENSE}"], 2)
    rows["Net Income"] = round(rows["Net Ordinary Income"] + rows["Net Other Income"], 2)
    return rows


# ID, title, record type, owner, and what it finds
SEARCHES = (
    ("customsearch_overdue_invoices", "Overdue Invoices, Oldest First", "Transaction", "Pradeep Gupta",
     lambda db: sorted((t for t in _found(db, INV, "Open") if _late(db, t)), key=lambda t: t["dueDate"])),
    ("customsearch_back_orders", "Back Orders by Ship Date", "Transaction", "Oliver Brandt", _back_orders),
    ("customsearch_waiting", "Bills and Purchase Orders to Approve", "Transaction", "Lena Hoffmann",
     lambda db: _found(db, BILL, HELD) + _found(db, PO, ASKED)),
    ("customsearch_late_receipts", "Purchase Orders Past Receive By", "Transaction", "Hana Suzuki",
     lambda db: [t for t in _found(db, PO, *COMING) if t["dueDate"] < db.today.isoformat()]),
    ("customsearch_reorder", "Items Below Their Reorder Point", "Item", "Daniel Osei",
     lambda db: [i | {"quantityToOrder": _to_order(i)} for i in db.rows("items") if _to_order(i)]),
    ("customsearch_not_billed", "Shipped but Not Billed", "Transaction", "Pradeep Gupta",
     lambda db: [pick(t, "tranId", "entity", "status", "currency")
                 | {"amountToBill": _unbilled(t, "quantityFulfilled")}
                 for t in _found(db, SO, PARTLY, "Pending Billing")]),
    ("customsearch_room_bar_2", "Room Bar 2, Everything We Ordered", "Transaction", SEAT,
     lambda db: [t for t in _found(db, PO, FULL, *COMING, ASKED) + _found(db, BILL, "Open", HELD)
                 if "Room Bar 2" in t["memo"] and not t.get("createdFrom")]),
)  # fmt: skip


# ---- Tools -----------------------------------------------------------------------------------------------------------


@system.read("Get reminders")
def ns_get_reminders(db: Db) -> Record:
    """List what waits for the signed-in person, as on the home dashboard: bills and purchase orders to approve, overdue
    invoices, late deliveries, items to order and open close tasks. Answers "what do I have to do today?"."""
    waiting = _found(db, BILL, HELD) + _found(db, PO, ASKED)
    mine = sorted((t for t in waiting if t["nextApprover"] == db.me.name), key=_usd, reverse=True)
    week = (db.today + timedelta(days=7)).isoformat()
    overdue = [t for t in _found(db, INV, "Open") if _late(db, t)]
    bills = [t for t in _found(db, BILL, "Open") if t["dueDate"] <= week]
    late = [t["tranId"] for t in _found(db, PO, *COMING) if t["dueDate"] < db.today.isoformat()]
    short = [i["itemId"] for i in db.rows("items") if _to_order(i)]
    tasks = [t["task"] for t in db.rows("close_tasks") if t["status"] != DONE]
    return {
        "user": db.me.name,
        "today": db.today.isoformat(),
        "approvalLimitUSD": _limit(db.me),
        "toApprove": [_row(db, t) for t in mine],
        "reminders": [
            {"reminder": "Invoices overdue", "count": len(overdue), "totalUSD": _aging(db, INV)["overdue"]},
            {"reminder": "Bills overdue or due in a week", "count": len(bills), "totalUSD": _usd(*bills)},
            {"reminder": "Purchase orders past receive by", "count": len(late), "numbers": late},
            {"reminder": "Items to order", "count": len(short), "items": short},
            {"reminder": f"Close tasks for {_month(db.start, 1):%b %Y}", "count": len(tasks), "next": tasks[:1]},
        ],
    }


@system.read("Get KPIs")
def ns_get_kpis(db: Db) -> Record:
    """Get the key performance indicators in US dollars: income, gross profit and profit of last month against the month
    before, and today's receivables, payables, inventory and bank balance. Use this for a quick look at how the company
    is doing."""
    now, then = _statement(db, "lastMonth"), _statement(db, "monthBefore")
    kpis: list[Record] = []
    for kpi, row in (("Income", f"Total - {INCOME}"), ("Gross Profit", "Gross Profit"), ("Profit", "Net Income")):
        change = round(100 * (now[row] - then[row]) / abs(then[row]), 1)
        kpis.append({"kpi": kpi, "current": now[row], "previous": then[row], "changePercent": change})
    for kpi, kind in (("Receivables", INV), ("Payables", BILL)):
        aging = _aging(db, kind)
        kpis.append({"kpi": kpi, "current": aging["totals"]["total"], "overdue": aging["overdue"]})
    stock = sum((i["quantityOnHand"] or 0) * i["averageCost"] for i in db.rows("items"))
    kpis += [{"kpi": "Inventory", "current": round(stock, 2)}, {"kpi": "Total Bank Balance", "current": CASH}]
    return {"asOf": db.today.isoformat(), "lastMonth": f"{_month(db.start, 1):%b %Y}", "currency": "USD", "kpis": kpis}


@system.read("Find transactions")
def ns_find_transactions(
    db: Db,
    transaction_type: Annotated[
        Literal["All", "Sales Order", "Invoice", "Estimate", "Customer Payment", "Purchase Order", "Vendor Bill"],
        "Only this type.",
    ] = "All",
    name: Annotated[str, "Only this customer or vendor. Part of the name is enough."] = "",
    status: Annotated[str, 'Only this status, for example "Open" or "Pending Fulfillment". "Overdue" works too.'] = "",
    next_approver: Annotated[str, 'Only what waits for this person. "me" means the signed-in person.'] = "",
    limit: Annotated[int, "How many to return at most."] = 20,
) -> Record:
    """Find sales orders, invoices, estimates, payments, purchase orders and vendor bills by type, customer or vendor,
    status or approver, newest first. Also gives their number, their total and what is still open, in US dollars."""
    rows = [t for t in db.rows("transactions") if transaction_type in ("All", t["type"])]
    if name:
        rows = [t for t in rows if name.casefold().strip() in t["entity"].casefold()]
    if next_approver:
        rows = [t for t in rows if t.get("nextApprover") == db.person(next_approver).name]
    if status:
        known = sorted({t["status"] for t in rows})
        wanted = status.casefold().strip()
        rows = [t for t in rows if wanted == t["status"].casefold() or (wanted == "overdue" and _late(db, t))]
        if not rows and wanted != "overdue":
            raise not_found(f"Nothing here has the status '{status}'.", known)
    rows.sort(key=lambda t: t["tranDate"], reverse=True)
    return _list(db, rows, limit)


@system.read("Get record")
def ns_get_record(
    db: Db,
    record: Annotated[
        str, "A transaction by number, such as LW-88213, a customer by name, or an item by code or name."
    ],
) -> Record:
    """Get one transaction, customer or item with everything around it. A bill comes with a comparison to its purchase
    order, a customer with balance, open transactions and notes, and an item with stock, the orders that wait for it and
    the deliveries on their way."""
    every = [*db.rows("transactions"), *db.rows("customers"), *db.rows("items")]
    found = _one(db, every, record, "record")
    if "itemId" in found:
        item = found["itemId"]
        more = {"backOrders": _back_orders(db, item), "notCommittedYet": _undecided(db, item)}
        more |= {"arriving": _arriving(db, item, found.get("component"))}
        return {"item": found, "quantityToOrder": _to_order(found), **more}
    if "companyName" in found:
        rows = db.rows("transactions", entity=found["companyName"])
        notes = sorted(db.rows("notes", customer=found["companyName"]), key=lambda n: n["noteDate"], reverse=True)
        return {
            "customer": found | _settle(db, found["companyName"]),
            "openTransactions": [_row(db, t) for t in rows if t["status"] in ("Open", HELD, *ACTIVE)],
            "notes": [without(n, "internalId", "customer") for n in notes],
        }
    number = found["tranId"]
    linked = [found.get("createdFrom"), *(a["invoice"] for a in found.get("apply", ()))]
    related = [
        pick(t, "tranId", "type", "tranDate", "status", "total", "currency")
        for t in db.rows("transactions")
        if t["tranId"] in linked or number in (t.get("createdFrom"), *(a["invoice"] for a in t.get("apply", ())))
    ]
    shown = {name: value for name, value in without(found, "center").items() if value not in (None, "")}
    more = {"match": _match(db, found), "related": related}
    return {"transaction": shown | _row(db, found)} | {name: value for name, value in more.items() if value}


@system.read("List saved searches")
def ns_list_saved_searches(db: Db) -> Record:
    """List the saved searches that people at Contoso use, with their ID, title and owner. Use this to find a ready-made
    list before you put one together yourself."""
    return {"savedSearches": db.rows("saved_searches")}


@system.read("Run saved search")
def ns_run_saved_search(
    db: Db, search: Annotated[str, "Title or ID of the saved search. Part of the title is enough."]
) -> Record:
    """Run a saved search and get its results as of now, for example back orders by ship date, items below their reorder
    point, or everything that was ordered for Room Bar 2."""
    found = db.need("saved_searches", search, "title", noun="saved search")
    rows = next(run(db) for key, *_, run in SEARCHES if key == found["searchId"])
    return found | (_list(db, rows) if rows and "total" in rows[0] else {"count": len(rows), "results": rows[:25]})


@system.read("Run report")
def ns_run_report(
    db: Db,
    report: Annotated[Literal["Income Statement", "A/R Aging Summary", "A/P Aging Summary"], "Which report to run."],
) -> Record:
    """Run a financial report for the whole group in US dollars: the income statement of last month beside the month
    before and a year ago, or what customers owe (A/R) and what is owed to vendors (A/P) by how late it is. Take totals
    from here instead of adding up lists."""
    head = {"report": report, "subsidiary": f"{US} (Consolidated)", "currency": "USD"}
    if report in ("A/R Aging Summary", "A/P Aging Summary"):
        return {**head, "asOf": db.today.isoformat(), **_aging(db, INV if "A/R" in report else BILL)}
    if report != "Income Statement":
        raise not_found(
            f"There is no report '{report}'.", ["Income Statement", "A/R Aging Summary", "A/P Aging Summary"]
        )
    periods = {"lastMonth": 1, "monthBefore": 2, "yearAgo": 13}
    columns = {name: _statement(db, name) for name in periods}
    rows = [{"financialRow": row} | {name: columns[name][row] for name in periods} for row in columns["lastMonth"]]
    for row in rows:
        row["variance"] = round(row["lastMonth"] - row["monthBefore"], 2)
        row["variancePercent"] = round(100 * row["variance"] / abs(row["monthBefore"]), 1)
    return {**head, "periods": {n: f"{_month(db.start, back):%b %Y}" for n, back in periods.items()}, "rows": rows}


@system.read("Get close checklist")
def ns_get_period_close_checklist(db: Db) -> Record:
    """Get the period close checklist of last month: every task in its order, who finished it and when, and which one is
    next. A task stays locked until all tasks before it are complete."""
    tasks = db.rows("close_tasks")
    left = [t["task"] for t in tasks if t["status"] != DONE]
    done = f"{len(tasks) - len(left)} of {len(tasks)}"
    return {"period": tasks[0]["period"], "completed": done, "next": left[0] if left else None, "tasks": tasks}


@system.read("Get subsidiaries")
def ns_get_subsidiaries(db: Db) -> Record:
    """List the subsidiaries with country and currency, and what each one is owed and owes, in US dollars."""
    books = []
    for s in db.rows("subsidiaries"):
        owed, owing = _aging(db, INV, s["name"]), _aging(db, BILL, s["name"])
        books.append(s | {"receivablesUSD": owed["totals"]["total"], "payablesUSD": owing["totals"]["total"]})
    return {"subsidiaries": books}


def _next(db: Db, kind: str) -> str:
    """The number after the highest one of this type."""
    numbers = [t["tranId"] for t in db.rows("transactions", type=kind)]
    prefix = numbers[0].rstrip("0123456789")
    return f"{prefix}{max(int(n.removeprefix(prefix)) for n in numbers) + 1}"


@system.write("Approve or reject")
def ns_approve_transaction(
    db: Db,
    transaction: Annotated[str, "Number of the vendor bill or purchase order, for example PO2212."],
    decision: Annotated[Literal["approve", "reject"], "What the approver decided."] = "approve",
    reason: Annotated[str, "Why. Needed to reject, and to approve a bill that is above its purchase order."] = "",
) -> Record:
    """Approve or reject a vendor bill or purchase order that waits for the signed-in person. An approved bill can
    be paid, an approved order goes to the vendor. A bill above its purchase order needs a reason."""
    found = db.need("transactions", transaction, "entity", noun="transaction")
    number, kind, worth, limit = found["tranId"], found["type"], _usd(found), _limit(db.me)
    if kind not in (BILL, PO):
        raise refuse(f"Only bills and purchase orders are approved here. {number} is of the type {kind}.")
    if not found["nextApprover"]:
        raise refuse(f"There is nothing to approve. {number} has the status {found['status']}.")
    if worth > limit:
        waits = f"It waits for {found['nextApprover']}."
        raise refuse(f"{number} is worth {worth:,.2f} US dollars. Your approval limit is {limit:,}. {waits}")
    if found["nextApprover"] != db.me.name:
        raise refuse(f"{number} waits for {found['nextApprover']}. Only the next approver can decide.")
    match, rejected = _match(db, found), decision == "reject"
    if rejected and not reason.strip():
        raise refuse("Give a reason, so that whoever sent it knows what to change.")
    if not rejected and match and match["variancePercent"] > TOLERANCE and not reason.strip():
        raise refuse(
            f"{number} is {match['variance']:,.2f} {found['currency']} above {match['purchaseOrder']}. That is "
            f"{match['variancePercent']}%, and only {TOLERANCE}% are allowed. To pay the higher price, approve it with "
            f"a reason. Otherwise reject it and ask {found['contact']} for a corrected bill.",
            match=match,
        )
    result, status = f"Rejected {number}.", "Rejected" if kind == BILL else "Rejected by Supervisor"
    if kind == BILL and not rejected:
        due = "was" if found["dueDate"] < db.today.isoformat() else "is"
        result, status = f"Approved {number}. It can be paid now and {due} due on {found['dueDate']}.", "Open"
    elif not rejected:
        result, status = f"Approved {number}. The order goes to {found['entity']}.", DUE
        line = found["lines"][0]
        if item := db.get("items", line.get("item", "")):
            db.change("items", item["itemId"], quantityOnOrder=item["quantityOnOrder"] + line["quantity"])
    note = {"date": db.now, "setBy": db.me.name, "field": "Status", "oldValue": found["status"], "newValue": status}
    note |= {"memo": reason.strip()[:300]} if reason.strip() else {}
    changed = db.change("transactions", number, status=status, nextApprover=None, systemNotes=[note])
    return {"message": result, "transaction": _row(db, changed), "systemNote": note}


@system.write("Create record")
def ns_create_record(
    db: Db,
    record_type: Annotated[Literal["Sales Order", "Estimate"], "What to create."],
    customer: Annotated[str, "Name of the customer."],
    items: Annotated[dict[str, int], 'Items by code or name, with quantities, for example {"CH-70": 40, "CW-30": 40}.'],
    memo: Annotated[str, "What it is for, in a few words."] = "",
) -> Record:
    """Create a sales order or an estimate for a customer, at list prices in the customer's currency. An order promises
    stock at once and says what is back ordered. A customer on credit hold or above the credit limit can't order."""
    if record_type not in (SO, ESTIMATE):
        raise not_found(f"This can't create a record of the type '{record_type}'.", [SO, ESTIMATE])
    found = db.need("customers", customer, "companyName", "entityId", noun="customer")
    name, currency, order = found["companyName"], found["currency"], record_type == SO
    for_sale = [i for i in db.rows("items") if i["basePrice"]]
    wanted = [(_one(db, for_sale, item, "item for sale"), quantity) for item, quantity in items.items()]
    if not wanted or any(quantity < 1 for _, quantity in wanted):
        raise refuse("It needs at least one item, and a quantity of at least one for each.")
    lines, owes = [_line(item, quantity, currency) for item, quantity in wanted], _settle(db, name)
    total = round(owes["balance"] + owes["unbilledOrders"] + sum(line["amount"] for line in lines), 2)
    if order and (found["creditHold"] == "On" or owes["daysOverdue"] > GRACE):
        late = f"{owes['overdueBalance']:,.2f} {currency} are overdue, the oldest for {owes['daysOverdue']} days"
        raise refuse(f"{name} is on credit hold: {late}. Record a payment first, or save an estimate.")
    if order and total > found["creditLimit"]:
        limit = f"credit limit of {found['creditLimit']:,} {currency}"
        raise refuse(f"With this order {name} would owe {total:,.2f} {currency}, above the {limit}.")
    if order:
        _commit(db, lines)
    now = (db.today - db.start).days
    more = (
        {"status": OPEN, "shipDate": db.workday(now + 7)} if order else {"status": "Open", "expires": db.day(now + 30)}
    )
    more |= {"memo": memo.strip()[:200], "createdBy": db.me.name}
    new = _book(db, record_type, _next(db, record_type), name, db.today.isoformat(), currency, lines, **more)
    db.change("customers", name, **_settle(db, name))
    message = f"Created {new['tranId']} for {name} over {new['total']:,.2f} {currency}."
    short = [r for line in lines for r in _back_orders(db, line["item"]) if r["tranId"] == new["tranId"]]
    result = {"message": message, "transaction": _row(db, new), "lines": lines}
    return {**result, "deliveries": _arriving(db, *(r["item"] for r in short))} if short else result


@system.write("Record customer payment")
def ns_create_customer_payment(
    db: Db,
    customer: Annotated[str, "Name of the customer who paid."],
    amount: Annotated[float, "How much, in the customer's currency."],
    invoices: Annotated[
        list[str] | None, "Numbers of the invoices it is for. Leave empty to pay the oldest ones first."
    ] = None,
    payment_method: Annotated[str, "Wire, ACH, Check or Credit Card."] = "Wire",
    payment_date: Annotated[str, "When it arrived, as YYYY-MM-DD. Leave empty for today."] = "",
) -> Record:
    """Record a payment from a customer and apply it to open invoices. It can't be more than what is open on them, and
    its date has to be in an open accounting period."""
    found = db.need("customers", customer, "companyName", "entityId", noun="customer")
    name, currency = found["companyName"], found["currency"]
    try:
        day = date.fromisoformat(payment_date.strip()) if payment_date.strip() else db.today
    except ValueError:
        raise refuse(f"'{payment_date}' isn't a date. Write it like {db.today.isoformat()}.") from None
    if not _month(db.start, 1) < _month(day) or day > db.today:
        why = "hasn't come yet" if day > db.today else f"is in {day:%b %Y}, which takes no new postings"
        raise refuse(f"{day.isoformat()} {why}. Use a date from {_month(db.start).isoformat()} until today.")
    unpaid = sorted((t for t in _found(db, INV, "Open") if t["entity"] == name), key=lambda t: t["dueDate"])
    if invoices:
        chosen = {t["tranId"]: t for t in (db.need("transactions", number, noun="invoice") for number in invoices)}
        if wrong := [t for number, t in chosen.items() if number not in [x["tranId"] for x in unpaid]]:
            raise refuse(f"{wrong[0]['tranId']} isn't an open invoice of {name}. Its status is {wrong[0]['status']}.")
        unpaid = list(chosen.values())
    if not unpaid:
        raise refuse(f"{name} has no open invoices, so there is nothing to pay.")
    owed, amount = round(sum(t["amountRemaining"] for t in unpaid), 2), round(amount, 2)
    if not 0 < amount <= owed:
        raise refuse(f"The payment has to be between 0 and {owed:,.2f} {currency}, which is what is open.", open=owed)
    apply, left = [], amount
    for t in unpaid:
        part = min(left, t["amountRemaining"])
        if part > 0:
            rest, left = round(t["amountRemaining"] - part, 2), round(left - part, 2)
            db.change("transactions", t["tranId"], amountRemaining=rest, status="Open" if rest else "Paid In Full")
            apply.append({"invoice": t["tranId"], "amount": part, "amountRemaining": rest})
    more = {"status": "Not Deposited", "paymentMethod": payment_method, "createdBy": db.me.name, "apply": apply}
    more |= {"memo": f"For {', '.join(a['invoice'] for a in apply)}"}
    new = _book(db, PAYMENT, _next(db, PAYMENT), name, day.isoformat(), currency, [], **more)
    owes = _settle(db, name)
    after = db.change("customers", name, **owes, creditHold=found["creditHold"] if owes["overdueBalance"] else "Auto")
    released = (
        " Nothing is overdue any more, so the credit hold ends." if after["creditHold"] != found["creditHold"] else ""
    )
    message = f"Recorded {new['tranId']}: {new['total']:,.2f} {currency} from {name}.{released}"
    shown = pick(after, "companyName", "currency", "balance", "overdueBalance", "daysOverdue", "creditHold")
    return {"message": message, "applied": apply, "customer": shown}


@system.write("Update item", idempotent=True)
def ns_update_item(
    db: Db,
    item: Annotated[str, "Code or name of the item."],
    reorder_point: Annotated[int | None, "Stock level at which to order again. Leave empty to keep it."] = None,
    preferred_stock_level: Annotated[int | None, "How many to have after ordering. Leave empty to keep it."] = None,
) -> Record:
    """Change when an item is ordered again and how much is ordered: its reorder point and its preferred stock level.
    Says how many to order now with the new levels."""
    found = db.need("items", item, "displayName", noun="item")
    if found["itemType"] == SERVICE:
        raise refuse(f"{found['displayName']} is a service, so there is no stock to reorder.")
    if reorder_point is None and preferred_stock_level is None:
        raise refuse("Say what to change: the reorder point, the preferred stock level, or both.")
    before = pick(found, "reorderPoint", "preferredStockLevel")
    point = before["reorderPoint"] if reorder_point is None else reorder_point
    level = before["preferredStockLevel"] if preferred_stock_level is None else preferred_stock_level
    if not 0 <= point <= level:
        raise refuse(f"The reorder point has to be between 0 and the preferred stock level, which is {level:,}.")
    changed = db.change("items", found["itemId"], reorderPoint=point, preferredStockLevel=level)
    message = f"{found['displayName']} is now ordered again at {point:,}, up to {level:,}."
    return {"message": message, "before": before, "item": changed, "quantityToOrder": _to_order(changed)}


@system.write("Add customer note")
def ns_create_note(
    db: Db,
    customer: Annotated[str, "Name of the customer."],
    note: Annotated[str, "What to remember, as you would write it for a colleague."],
) -> Record:
    """Add a note to a customer in the name of the signed-in person, for example what was agreed on the phone. Everyone
    who opens the customer sees it."""
    found = db.need("customers", customer, "companyName", "entityId", noun="customer")
    if not note.strip():
        raise refuse("The note is empty.")
    key = db.next_number("notes")
    new = {
        "internalId": str(key),
        "customer": found["companyName"],
        "noteDate": db.today.isoformat(),
        "noteType": "Note",
    }
    new |= {"author": db.me.name, "title": " ".join(note.split()[:6]), "note": note.strip()[:1000]}
    db.add("notes", key, new)
    return {"message": f"Added a note to {found['companyName']}.", "note": new}


@system.write("Complete close task", idempotent=True)
def ns_complete_close_task(
    db: Db,
    task: Annotated[str, 'Name of the task, for example "Review Inventory Cost Accounting".'],
    notes: Annotated[str, "Anything the next person should know. Leave empty to keep the note that is there."] = "",
) -> Record:
    """Mark a task on the period close checklist as complete. Tasks have to be done in their order, and the last one
    closes the month for everybody."""
    found = db.need("close_tasks", task, "task", noun="close task")
    first = next((t for t in db.rows("close_tasks") if t["status"] != DONE), found)
    if found["status"] == DONE:
        raise refuse(f"'{found['task']}' was completed by {found['modifiedBy']} on {found['dateModified']}.")
    if first["sequence"] != found["sequence"]:
        raise refuse(f"'{found['task']}' is locked until '{first['task']}' is complete.", next=first["task"])
    done = {"status": DONE, "modifiedBy": db.me.name, "dateModified": db.today.isoformat()}
    changed = db.change("close_tasks", found["sequence"], **done, notes=notes.strip()[:300] or found["notes"])
    after = next((t["task"] for t in db.rows("close_tasks") if t["status"] != DONE), None)
    message = f"'{found['task']}' is complete." if after else f"{found['period']} is closed."
    return {"message": message, "task": changed, "next": after}
