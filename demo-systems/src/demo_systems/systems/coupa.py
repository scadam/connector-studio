"""Coupa, as a demo: requests with an approval chain, orders, receipts, invoices, budgets, contracts and a catalog."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import date, timedelta
from typing import Annotated

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT, SUPPLIERS, Colleague, email_at

TONES = {
    "Draft": "calm", "Pending Buyer Action": "info", "Pending Approval": "warn", "Ordered": "info",
    "Partially Received": "warn", "Received": "ok", "Rejected": "stop", "Issued": "info", "Closed": "calm",
    "On Hold": "stop", "Pending Receipt": "warn", "Disputed": "stop", "Approved": "ok", "Paid": "ok", "Matched": "ok",
    "Price above order": "stop", "Not received yet": "warn", "Not on the order": "stop", "No order": "warn",
    "Difference accepted": "info",
}  # fmt: skip

system = System(
    id="coupa",
    product="Coupa",
    vendor="Coupa Software Inc.",
    area="Finance and ERP",
    segment="enterprise",
    about="Ask for what you need, approve what others ask for, and keep budgets, suppliers and invoices in check.",
    terms=(
        "People shop from the catalog or write a request for something else. A request (requisition) goes along an "
        "approval chain and then becomes a purchase order. A receipt says that it arrived, and an invoice is paid when "
        "it matches order and receipt. Every line is billed to the budget of a department."
    ),
    screens=(
        Screen(
            "Approvals",
            "approvals",
            (
                Column("Request", "title", under="approvable-type"),
                Column("Requested by", "requested-by", "person"),
                Column("Total", "total", "money", under="currency"),
                Column("Need by", "need-by-date", "date"),
                Column("Waiting for", "approver", "person"),
                Column("Since", "pending-since", "date"),
            ),
            sort="need-by-date",
            only={"status": "Pending Approval"},
        ),
        Screen(
            "Requests",
            "requisitions",
            (
                Column("Request", "title", under="id"),
                Column("Requested by", "requested-by", "person"),
                Column("Need by", "need-by-date", "date"),
                Column("Total", "total", "money", under="currency"),
                Column("Status", "status", "status"),
                Column("Next approver", "current-approval", "person"),
            ),
            sort="-id",
        ),
        Screen(
            "Orders",
            "purchase_orders",
            (
                Column("Order", "title", under="po-number"),
                Column("Supplier", "supplier"),
                Column("Requested by", "requested-by", "person"),
                Column("Need by", "need-by-date", "date"),
                Column("Total", "total", "money", under="currency"),
                Column("Status", "status", "status"),
                Column("Received", "received-percent", "percent"),
            ),
            sort="-po-number",
        ),
        Screen(
            "Invoices",
            "invoices",
            (
                Column("Invoice", "invoice-number", under="po-number"),
                Column("Supplier", "supplier"),
                Column("Total", "total", "money", under="currency"),
                Column("Due", "net-due-date", "date"),
                Column("Status", "status", "status"),
                Column("Match", "matching-status", "status"),
            ),
            sort="net-due-date",
        ),
        Screen(
            "Budgets",
            "budgets",
            (
                Column("Department", "department", under="owner"),
                Column("Budget", "amount", "money"),
                Column("Spent", "spent", "money"),
                Column("Remaining", "remaining", "money"),
                Column("Waiting for approval", "pending", "money"),
                Column("Used", "used-percent", "percent"),
            ),
            group="period",
        ),
    ),
    asks=(
        Ask("What is waiting for my approval, and what should I know before I decide?", "search_pending_approvals"),
        Ask("Approve the courier for the certification samples.", "approve_request", {"request": "5127"}),
        Ask(
            "Show me the request for the London movers. Does it fit my budget?",
            "get_requisition",
            {"requisition": "Movers for the London office"},
        ),
        Ask(
            f"Order a phone with a plan for {world.NEW_HIRE}. It has to be in {world.NEW_HIRE_CITY} before she starts.",
            "create_requisition",
            lambda db: {
                "lines": [{"item": "PHN-STD", "quantity": 1}, {"item": "PHN-PLAN", "quantity": 1}],
                "need_by_date": max(
                    db.start + timedelta(days=world.NEW_HIRE_START - 2), db.today + timedelta(days=5)
                ).isoformat(),
                "justification": f"{world.NEW_HIRE} joins the team and needs a phone from her first day.",
                "title": f"Phone for {world.NEW_HIRE}",
                "ship_to": world.NEW_HIRE_CITY,
            },
        ),
        Ask("How much of my budget is left this quarter?", "get_budget"),
        Ask(
            f"Why is Litware's invoice {world.BLOCKED_INVOICE} on hold?",
            "get_invoice",
            {"invoice": world.BLOCKED_INVOICE},
        ),
        Ask(
            "Reject the customer study. It costs more than we have left, and four offices would tell us enough.",
            "reject_request",
            {
                "request": "5125",
                "reason": "It costs more than we have left this quarter. Four offices would tell us enough.",
            },
        ),
        Ask(
            "All 14 badge readers for London are here now. Mark them as received.",
            "create_receipt",
            {"purchase_order": "PO-7299", "quantity": 14},
        ),
        Ask("Which contracts run out in the next 90 days?", "search_contracts", {"expiring_within_days": 90}),
        Ask("How risky is Consolidated Messenger?", "search_suppliers", {"text": "Consolidated Messenger"}),
    ),
    skill=Skill(
        name="business-spend",
        description=(
            "Use when the user asks about approvals, purchase requests, what to buy from the catalog, orders, "
            "receipts, invoices on hold, supplier risk, contracts or budgets in Coupa, or wants to order something, "
            "approve or reject a request, withdraw one, leave a comment or mark goods as received."
        ),
        body="""Help the person spend the company's money well in Coupa.

## Find out

- "What do I have to approve?": call `search_pending_approvals`. Start with what is needed first, and pass on every
  warning about budget, supplier or contract.
- Before the person decides about a larger request, call `get_requisition`. It has the lines, the approval chain, the
  comments and what the request does to the budget.
- "How much is left?": call `get_budget`. Say what is still waiting for approval, because it isn't spent yet.
- Invoices that don't move: call `get_invoice`. It says what doesn't match, and the comments say why.

## Buy something

1. Look in the catalog first with `search_catalog_items`. Catalog prices come from contracts.
2. Say what it costs and when it can arrive. Then wait for a yes.
3. Call `create_requisition`. For something that isn't in the catalog, add a price and a supplier if there is one.

## Decide

1. Name the request, who asked for it, the total and the warnings. Never approve several requests in one go without
   naming each of them.
2. After a clear yes, call `approve_request`. For a no, ask for the reason, then call `reject_request`.
3. If something is unclear, offer to ask with `add_comment` instead of deciding.
4. Use `create_receipt` only for what has really arrived.

## How to answer

- Lead with the answer. At most seven lines, each with title, person, total and date.
- Use short words: request, order, receipt. Give the number, such as 5127 or PO-7299, once.
- Keep each total in its own currency. Budgets are in US dollars.""",
    ),
    tones=TONES,
)

DRAFT, BUYER, PENDING, ORDERED = "Draft", "Pending Buyer Action", "Pending Approval", "Ordered"
IN_USD = {"USD": 1.0, "EUR": 1.08, "GBP": 1.27, "CAD": 0.73, "SGD": 0.74, "CHF": 1.12}
NO_APPROVAL = 100  # US dollars. Smaller requests are ordered at once.

# Department, budget owner, budget for this quarter, spent so far, budget for the next one. US dollars.
BUDGETS = (
    ("Product", SEAT, 140_000, 118_704.35, 150_000),
    ("Marketing", "Megan Bowen", 210_000, 163_482.10, 265_000),
    ("Sales", "Priya Raman", 48_000, 31_967.40, 48_000),
    ("Retail", "Adele Vance", 36_000, 22_410.75, 40_000),
    ("Operations", "Nestor Wilke", 96_000, 71_338.90, 118_000),
    ("Manufacturing", "Lee Gu", 160_000, 139_225.60, 155_000),
    ("Human Resources", "Diego Siciliani", 35_000, 19_884.20, 35_000),
    ("Finance", "Amira Haddad", 22_000, 14_050.00, 22_000),
    ("IT", "Allan Deyoung", 180_000, 171_936.45, 175_000),
    ("Legal", "Joni Sherman", 30_000, 17_640.00, 30_000),
    ("Executive", "Patti Fernandez", 25_000, 9_318.55, 25_000),
)

# Supplier: risk, rating from A (safe) to F, what is behind it, days until the insurance certificate ends
RISK = {
    "Litware": ("Medium", "B", "Three late deliveries this quarter, and nobody else makes some of our parts.", 210),
    "VanArsdel": ("Medium", "B", "The contract ran out. They deliver on the old terms for now.", 95),
    "Trey Research": ("Low", "A", "No open points.", 340),
    "A. Datum Corporation": ("Low", "A", "Deliveries are complete, but often in two parts.", 160),
    "Consolidated Messenger": ("Medium", "C", "Lost a parcel on the way to Cambridge this month.", 20),
    "Graphic Design Institute": ("Low", "A", "No open points.", 255),
    "First Up Consultants": ("Low", "B", "No open points.", 130),
    "The Phone Company": ("High", "D", "New bank details without notice, and a disputed invoice.", 300),
    "Southridge Video": ("Low", "A", "Small company. Everything depends on two people.", 75),
    "Best For You Organics": ("Low", "A", "No open points.", 190),
    "Proseware": ("Low", "B", "The last security review was fine.", 400),
}

# Number, supplier, name, owner, first and last day (none: runs until somebody ends it), renews itself, commitment a
# year or in total, spent on it
CONTRACTS = (
    ("CTR-2044", "Litware", "Supply agreement", "Daniel Osei", -15, 715, True, 925_000, 71_310.00),
    ("CTR-1702", "VanArsdel", "Metal housings", "Daniel Osei", -1107, -12, False, 540_000, 498_260.40),
    ("CTR-1966", "Trey Research", "Testing and certification", "Rosalind Meyer", -420, 310, True, 180_000, 61_400.00),
    ("CTR-1958", "A. Datum Corporation", "Laptops and network", "Allan Deyoung", -410, 320, True, 240_000, 187_935.00),
    ("CTR-1893", "Consolidated Messenger", "Freight and parcels", "Oliver Brandt", -640, None, False, 310_000,
     268_114.75),
    ("CTR-1871", "Graphic Design Institute", "Packaging and print", "Grady Archie", -669, 61, False, 72_000, 58_902.30),
    ("CTR-2027", "First Up Consultants", "Retail study", SEAT, -95, 26, False, 43_500, 29_000.00),
    ("CTR-1760", "The Phone Company", "Mobile and internet", "Samira Nasser", -977, 118, True, 35_400, 33_871.60),
    ("CTR-2041", "Southridge Video", "Launch film", "Megan Bowen", -20, 60, False, 18_500, 0.00),
    ("CTR-1984", "Best For You Organics", "Catering in Seattle", "Debra Berger", -325, 40, True, 58_200, 47_655.50),
    ("CTR-1990", "Proseware", "Service desk software", "Allan Deyoung", -290, 75, True, 28_800, 26_400.00),
)  # fmt: skip

# Item number, name, supplier, price in the supplier's currency, unit, commodity, days to deliver
CATALOG = (
    ("LAP-1432", "Laptop 14-inch, 32 GB", "A. Datum Corporation", 2480.00, "Each", "IT equipment", 10),
    ("LAP-1664", "Laptop 16-inch, 64 GB", "A. Datum Corporation", 3390.00, "Each", "IT equipment", 12),
    ("LAP-CARE", "On-site service, three years", "A. Datum Corporation", 310.00, "Each", "IT equipment", 1),
    ("NET-AP", "Wireless access point", "A. Datum Corporation", 540.00, "Each", "IT equipment", 15),
    ("KEY-SET", "Keyboard and mouse, wireless", "A. Datum Corporation", 118.00, "Each", "IT equipment", 4),
    ("PHN-STD", "Smartphone, standard model", "The Phone Company", 489.00, "Each", "Mobile and internet", 5),
    ("PHN-PLAN", "Mobile plan, 20 GB, one year", "The Phone Company", 264.00, "Each", "Mobile and internet", 1),
    ("PHN-ROAM", "Roaming pack, ten days", "The Phone Company", 39.00, "Each", "Mobile and internet", 1),
    ("SHP-EXP", "Express courier abroad, up to 20 kg", "Consolidated Messenger", 182.40, "Shipment", "Freight", 1),
    ("SHP-PAL", "Pallet in two days, within the US", "Consolidated Messenger", 246.00, "Pallet", "Freight", 2),
    ("SHP-BOX", "Parcel, within the US", "Consolidated Messenger", 14.90, "Shipment", "Freight", 4),
    ("CAT-LUN", "Team lunch", "Best For You Organics", 18.50, "Person", "Catering", 2),
    ("CAT-EVE", "Evening buffet", "Best For You Organics", 34.00, "Guest", "Catering", 14),
    ("CAT-GFT", "Gift basket", "Best For You Organics", 45.00, "Each", "Catering", 5),
    ("PRT-CARD", "Business cards, 250 pieces", "Graphic Design Institute", 31.00, "Box", "Print", 6),
    ("PRT-ROLL", "Roll-up banner", "Graphic Design Institute", 129.00, "Each", "Print", 8),
    ("PRT-FOLD", "Printed folder with a pocket", "Graphic Design Institute", 2.40, "Each", "Print", 12),
    ("CON-DAY", "Consulting day, senior", "First Up Consultants", 1750.00, "Day", "Consulting", 20),
    ("CON-WKS", "Workshop with a facilitator", "First Up Consultants", 2900.00, "Each", "Consulting", 15),
    ("VID-REC", "Event recording, half a day", "Southridge Video", 1600.00, "Each", "Film", 10),
    ("VID-EDIT", "Editing, for each finished minute", "Southridge Video", 210.00, "Minute", "Film", 10),
    ("SFT-DIAG", "Diagram editor, one year", "Proseware", 96.00, "User", "Software", 1),
    ("SFT-SURV", "Survey tool, one year", "Proseware", 640.00, "Each", "Software", 1),
    ("OFF-DESK", "Height-adjustable desk", "VanArsdel", 520.00, "Each", "Office furniture", 18),
    ("OFF-CAB", "Steel cabinet with a lock", "VanArsdel", 235.00, "Each", "Office furniture", 14),
    ("LAB-DROP", "Drop test, up to five units", "Trey Research", 3900.00, "Each", "Testing", 25),
    ("LAB-BATT", "Battery safety check", "Trey Research", 780.00, "Each", "Testing", 20),
)

# Number, title, requested by, days ago, time, needed on day, state, ship to, justification, lines.
# State: an order number, a status, or how many people have approved so far. A line has an item from the catalog or
# free text, a quantity and a department, and free text also a price and a supplier.
REQUESTS = (
    (5088, "Speaker drivers for Room Bar 2", "Hana Suzuki", 74, "09:40", -52, "PO-7281", "Louisville",
     "Litware fixed the price at 11.60 for the whole batch.",
     [("Speaker driver", 4000, "Product", world.BLOCKED_INVOICE_AGREED / 4000, "Litware")]),
    (5094, "Press photos of Room Bar 2", "Megan Bowen", 58, "14:10", -42, "PO-7288", "San Diego",
     "For the website and the press kit.", [("Photo session, one day", 1, "Marketing", 2400.00, "Southridge Video")]),
    (5097, "Diagram editor for the firmware team", "Henrietta Mueller", 51, "10:25", -47, "PO-7291", "Munich",
     "Five of us draw the same diagrams, and nobody can open the old files.", [("SFT-DIAG", 5, "Product")]),
    (5101, "Switches and access points for the new London office", "Kenji Mori", 44, "07:30", 4, "PO-7296", "London",
     "They have to be on the walls before the move. The cabling is done.",
     [("Network switch, 48 ports", 6, "IT", 2150.00, "A. Datum Corporation"), ("NET-AP", 22, "IT")]),
    (5103, "Badge readers for the new London office", "Felix Andersson", 38, "11:05", 1, "PO-7299", "London",
     "Twelve doors, and two spares.", [("Badge reader for the wall", 14, "IT", 650.00, "Litware")]),
    (5104, "Cabinets for the test lab", "Rosalind Meyer", 36, "13:20", -15, "PO-7301", "Louisville",
     "The old ones don't lock, and customers visit the lab.", [("OFF-CAB", 6, "Manufacturing")]),
    (5106, "Accessibility review of the Room Bar 2 app", SEAT, 33, "16:45", -5, "PO-7303", "Seattle",
     "Bellows College and Woodgrove Bank both ask for it before they buy.", [("CON-DAY", 4, "Product")]),
    (5109, "Battery check for the new headset cells", "Johanna Lorenz", 31, "09:15", -4, "PO-7305", "Louisville",
     "The cells come from a new line at Litware.", [("LAB-BATT", 2, "Manufacturing")]),
    (5111, "Banners for the career fair in Munich", "Yusuf Demir", 27, "08:50", -9, "PO-7308", "Munich",
     "Two for the stand and one for the door.", [("PRT-ROLL", 3, "Human Resources")]),
    (5112, "Mobile plans for the San Diego studio", "Samira Nasser", 25, "15:30", -22, "PO-7309", "San Diego",
     "Four people there still use their own phones.", [("PHN-PLAN", 4, "IT")]),
    (5114, "Recording of the webinar about rooms people like", "Nina Okafor", 22, "12:00", 8, "PO-7312", "London",
     "We cut it into short clips for the website afterwards.",
     [("VID-REC", 1, "Marketing"), ("VID-EDIT", 12, "Marketing")]),
    (5115, "Buffet for the launch event", "Megan Bowen", 20, "10:40", world.LAUNCH, "PO-7313", "Seattle",
     "180 guests, about a third of them vegetarian.", [("CAT-EVE", 180, "Marketing")]),
    (5117, "Workshop about price bundles", "Lidia Holloway", 15, "11:35", 10, "Rejected", "Seattle",
     "We still have no price for the bundle with two speakers.", [("CON-WKS", 1, "Product")]),
    (5118, "Desks for the Singapore office", "Hana Suzuki", 13, "03:20", 17, "PO-7316", "Singapore",
     "Two people joined, and one desk is broken.", [("OFF-DESK", 3, "Operations")]),
    (5119, "Lunch for the team days in Seattle", SEAT, 9, "17:10", 12, 0, "Seattle",
     "The team flies in for two days to plan the launch. Twelve people each day.", [("CAT-LUN", 24, "Product")]),
    (5120, "3D printer for design models", "Grady Archie", 8, "18:25", 20, BUYER, "San Diego",
     "We wait ten days for every model from outside.",
     [("3D printer for large models", 1, "Product", 6480.00, "")]),
    (5121, "Movers for the London office", "Carla Mendes", 6, "09:05", world.LONDON_MOVE, 1, "London",
     "One weekend, 62 desks, two streets further. They hold the date for two weeks.",
     [("Office move over one weekend, 62 desks", 1, "Operations", 11200.00, "Consolidated Messenger"),
      ("Demo room and test lab, packed by specialists", 1, "Product", 4400.00, "Consolidated Messenger")]),
    (5122, "Gifts for the beta testers", SEAT, 5, "16:20", 25, DRAFT, "Seattle", "", [("CAT-GFT", 12, "Product")]),
    (5123, "Folders for the press kit", "Alex Wilber", 4, "13:45", 28, 0, "San Diego",
     "300 for the launch event, 200 to send by post.", [("PRT-FOLD", 500, "Marketing")]),
    (5124, "Survey tool for the service desk", "Samira Nasser", 3, "09:55", 10, 0, "Seattle",
     "After each ticket we want to ask one question.", [("SFT-SURV", 1, "IT")]),
    (5125, "Customer study in eight offices", "Lidia Holloway", 3, "15:15", 40, 0, "Seattle",
     "How do people use the rooms three months later? We need it to plan the next version.",
     [("CON-DAY", 16, "Product")]),
    (5126, f"Business cards for {world.NEW_HIRE}", "Emma Clarke", 2, "10:05", 12, "PO-7319", "Munich",
     "So they are on her desk on the first day.", [("PRT-CARD", 1, "Human Resources")]),
    (5127, "Courier for the certification samples", "Rosalind Meyer", 0, "08:12", 0, 0, "Louisville",
     "Two Room Bar 2 units for Trey Research in Cambridge. The second parcel got lost, and the test can only start on "
     "time if these leave today.", [("SHP-EXP", 1, "Product")]),
)  # fmt: skip

# Order: days ago, status, and what has arrived: on day, quantity for each line
ORDERS = {
    "PO-7281": (70, "Issued", -50, [4000]), "PO-7288": (56, "Closed", -41, [1]), "PO-7291": (50, "Closed", -47, [5]),
    "PO-7296": (42, "Issued", -12, [6, 14]), "PO-7299": (37, "Issued", 0, [0]), "PO-7301": (35, "Closed", -16, [6]),
    "PO-7303": (31, "Issued", -6, [4]), "PO-7305": (30, "Issued", 0, [0]), "PO-7308": (26, "Closed", -9, [3]),
    "PO-7309": (24, "Issued", -23, [4]), "PO-7312": (21, "Issued", 0, [0, 0]), "PO-7313": (18, "Issued", 0, [0]),
    "PO-7316": (12, "Issued", 0, [0]), "PO-7319": (2, "Issued", 0, [0]),
}  # fmt: skip

# Number, supplier, order, days ago, total, the same at order prices, status, match
INVOICES = (
    (world.BLOCKED_INVOICE, "Litware", "PO-7281", 47, world.BLOCKED_INVOICE_AMOUNT, world.BLOCKED_INVOICE_AGREED,
     "On Hold", "Price above order"),
    ("PW-3302", "Proseware", "PO-7291", 45, 480.00, 480.00, "Paid", "Matched"),
    ("SV-1142", "Southridge Video", "PO-7288", 39, 2400.00, 2400.00, "Paid", "Matched"),
    ("PC-20877", "The Phone Company", "PO-7309", 21, 1134.00, 1056.00, "Disputed", "Not on the order"),
    ("VA-5540", "VanArsdel", "PO-7301", 14, 1410.00, 1410.00, "Approved", "Matched"),
    ("AD-60522", "A. Datum Corporation", "PO-7296", 11, 20460.00, 20460.00, "Approved", "Matched"),
    ("LW-89007", "Litware", "PO-7299", 9, 9100.00, 9100.00, "Pending Receipt", "Not received yet"),
    ("GD-3190", "Graphic Design Institute", "PO-7308", 8, 387.00, 387.00, "Approved", "Matched"),
    ("TR-2231", "Trey Research", "PO-7305", 6, 1560.00, 1560.00, "Pending Receipt", "Not received yet"),
    ("FU-2291", "First Up Consultants", "PO-7303", 5, 7000.00, 7000.00, "Approved", "Matched"),
    ("BF-0915", "Best For You Organics", "", 4, 312.00, 312.00, PENDING, "No order"),
)  # fmt: skip
# Who has to decide about an invoice that doesn't match
DECIDES = {world.BLOCKED_INVOICE: SEAT, "BF-0915": "Nestor Wilke"}

# Request, order or invoice, days ago, time, by, comment
COMMENTS = (
    ("5127", 0, "08:14", "Rosalind Meyer", "Both units are packed. The driver comes until three in the afternoon."),
    ("5121", 6, "09:12", "Carla Mendes", "Nobody else is free on that weekend."),
    ("5121", 5, "14:30", "Nestor Wilke", "Fine with me. Please check that their insurance covers the day of the move."),
    ("5125", 3, "15:18", "Lidia Holloway", "If it is too much, I can start with the four offices in the US."),
    ("5120", 7, "09:40", "Daniel Osei", "Above 5,000 dollars we need a second quote. I have asked two dealers."),
    ("5119", 8, "10:15", "Debra Berger", "Patti is traveling and decides next week."),
    ("PO-7299", 2, "09:50", "Felix Andersson", "They sent the wrong model. The right ones come next week."),
    ("PO-7296", 3, "06:20", "Kenji Mori", "Eight access points are missing. A. Datum ships them this week."),
    ("PO-7313", 18, "11:00", "Megan Bowen", "We tell them the final number of guests ten days before."),
    (world.BLOCKED_INVOICE, 9, "13:05", "Lena Hoffmann",
     "12.18 for each driver instead of 11.60. Did anybody agree to that?"),
    (world.BLOCKED_INVOICE, 8, "08:45", "Daniel Osei",
     "I didn't. Kim Abercrombie says it is the price of magnets, but our order has a fixed price."),
    ("PC-20877", 18, "14:25", "Samira Nasser", "Two roaming packs that nobody ordered. I want a corrected invoice."),
    ("TR-2231", 5, "16:10", "Johanna Lorenz", "The report isn't here yet, so I can't confirm it."),
)  # fmt: skip

LINE = "line-num description item-number quantity uom unit-price total supplier department"
REQUISITION = (
    "id title status requested-by ship-to justification submitted-at need-by-date supplier total currency "
    "current-approval po-number requisition-lines"
)
APPROVAL = (
    "id approvable-type approvable-id title requested-by total currency need-by-date position approver status "
    "pending-since approval-date note"
)
ORDER = (
    "po-number title status supplier requested-by ship-to requisition-id created-at need-by-date total currency "
    "received-percent order-lines"
)
RECEIPT = "id po-number line-num description quantity uom received-by received-at note"
INVOICE = (
    "invoice-number title supplier po-number invoice-date net-due-date payment-term total currency "
    "total-at-order-price status matching-status current-approval"
)


def _table(fields: str, rows: Iterable[tuple]) -> list[Record]:
    """Records from compact rows."""
    names = fields.split()
    return [dict(zip(names, row, strict=True)) for row in rows]


@system.seed
def seed(db: Db) -> None:
    suppliers = []
    for s in SUPPLIERS:
        level, rating, why, insured = RISK[s.name]
        row = (str(s.number), s.name, s.supplies, s.contact, email_at(s.name, s.contact), s.city, s.country)
        suppliers.append((*row, s.currency, f"Net {s.terms}", level, rating, why, db.day(insured)))
    names = "number name commodity primary-contact email city country currency payment-term risk-level risk-rating "
    db.fill("suppliers", _table(names + "risk-note insurance-until", suppliers), key="number")
    currency = {s.name: s.currency for s in SUPPLIERS}
    contracts = (
        (number, name, supplier, "Expired" if last is not None and last < 0 else "Published", owner, db.day(first))
        + ("" if last is None else db.day(last), renews, limit, spent, currency[supplier])
        for number, supplier, name, owner, first, last, renews, limit, spent in CONTRACTS
    )
    names = "number name supplier status contract-owner start-date end-date auto-renew maximum-value spent currency"
    db.fill("contracts", _table(names, contracts), key="number")
    items = ((*item[:4], currency[item[2]], *item[4:]) for item in CATALOG)
    names = "item-number name supplier price currency uom commodity lead-time-days"
    db.fill("items", _table(names, items), key="item-number")

    # A quarter with this month in its middle, so that a budget that is nearly spent makes sense on any day.
    before, budgets = db.start.year * 12 + db.start.month - 2, []
    for ahead in (0, 3):
        first, last = (date((before + n) // 12, (before + n) % 12 + 1, 1) for n in (ahead, ahead + 2))
        period = f"{first:%b %Y} to {last:%b %Y}"
        for department, owner, amount, spent, later in BUDGETS:
            numbers = (later, 0, later, 0) if ahead else (amount, spent, amount - spent, round(100 * spent / amount))
            budgets.append((f"{department} {period}", department, owner, period, not ahead, *numbers, 0))
    names = "key department owner period current amount spent remaining used-percent pending"
    db.fill("budgets", _table(names, budgets), key="key")
    _seed_requests(db)

    comments = (
        (str(61208 + n * 17), document, by, db.moment(-ago, clock), text)
        for n, (document, ago, clock, by, text) in enumerate(COMMENTS)
    )
    db.fill("comments", _table("id document by created-at comment", comments), key="id")


def _seed_requests(db: Db) -> None:
    requests, orders, receipts, approvals = [], [], [], []
    for number, title, who, ago, clock, need, state, city, why, wanted in REQUESTS:
        lines = _table(LINE, (_line(db, n, *line) for n, line in enumerate(wanted, 1)))
        money = "GBP" if number == 5121 else _currency(db, lines)  # The mover quotes in pounds.
        ordered = isinstance(state, str) and state.startswith("PO-")
        supplier, total = lines[0]["supplier"], round(sum(line["total"] for line in lines), 2)
        need_by = db.day(0) if need == 0 else _on(db, need)
        row = (str(number), title, ORDERED if ordered else PENDING if isinstance(state, int) else state, who, city, why)
        row += ("" if state == DRAFT else db.moment(-ago, clock), need_by, supplier, total, money, "")
        request = _table(REQUISITION, [(*row, state if ordered else "", lines)])[0]
        chain = [] if state in (DRAFT, BUYER) else _approvals(request, _chain(db, request), db.moment(-ago, clock))
        done = state if isinstance(state, int) else len(chain)
        for k, step in enumerate(chain[:done]):
            step |= {"status": "Approved", "approval-date": db.moment(k - ago + 1, "11:20")}
        if state == "Rejected":
            chain[-1] |= {
                "status": state,
                "note": "The price for the bar is settled. The bundle we can work out ourselves.",
            }
        elif done < len(chain):
            chain[done] |= {"status": PENDING, "pending-since": db.moment(done - ago, clock)}
            request["current-approval"] = chain[done]["approver"]
        if ordered:
            issued, status, on_day, arrived = ORDERS[state]
            order = _purchase_order(state, request, lines, db.moment(-issued, "12:00"))
            for line, pieces in zip(order["order-lines"], arrived, strict=True):
                line["received"] = pieces
                if pieces:
                    row = (str(44810 + len(receipts) * 13), state, line["line-num"], line["description"], pieces)
                    receipts.append((*row, line["uom"], who, db.moment(on_day, "15:40"), ""))
            order |= {"status": status, "received-percent": _received(order)}
            request["status"] = _progress(order)
            orders.append(order)
        requests.append(request)
        approvals += chain
    db.fill("requisitions", requests, key="id")
    db.fill("purchase_orders", orders, key="po-number")
    db.fill("receipts", _table(RECEIPT, receipts), key="id")
    for request in requests:
        if request["status"] == PENDING:
            _book(db, request, pending=1)

    invoices = []
    for number, supplier, order, ago, total, expected, status, match in INVOICES:
        s, issued = db.rows("suppliers", name=supplier)[0], db.day(-ago)
        due = (date.fromisoformat(issued) + timedelta(days=int(s["payment-term"][4:]))).isoformat()
        row = (number, f"Invoice {number} from {supplier}", supplier, order, issued, due, s["payment-term"], total)
        invoice = (*row, s["currency"], expected, status, match, DECIDES.get(number, ""))
        invoices += _table(INVOICE, [invoice])
        if number in DECIDES:
            about = {**invoices[-1], "id": number, "requested-by": "Lena Hoffmann", "need-by-date": due}
            approvals += _approvals(about, [DECIDES[number]], db.moment(-min(ago, 8), "08:50"), "Invoice")
    db.fill("invoices", invoices, key="invoice-number")
    db.fill("approvals", approvals, key="id")


# ---- Helpers ---------------------------------------------------------------------------------------------------------

WHICH_REQUEST = "Number of the request such as 5127, or words from its title."
SHORT_REQUEST = "id title status requested-by total currency need-by-date supplier current-approval po-number"
SHORT_ORDER = "po-number title status supplier requested-by total currency need-by-date received-percent"
SHORT_INVOICE = "invoice-number supplier total currency net-due-date status matching-status po-number current-approval"
KEYS = {"requisitions": "id", "purchase_orders": "po-number", "invoices": "invoice-number"}


def _on(db: Db, offset: int) -> str:
    """A working day. The past moves back to Friday and the future on to Monday, so nothing past lies ahead."""
    if offset >= 0:
        return db.workday(offset)
    day = db.start + timedelta(days=offset)
    return (day - timedelta(days=max(0, day.weekday() - 4))).isoformat()


def _short(record: Record, fields: str = "") -> Record:
    """These fields, or all of them, without the empty ones."""
    chosen = pick(record, *fields.split()) if fields else record
    return {name: value for name, value in chosen.items() if value not in (None, "", [])}


def _has(text: str, *parts: str) -> bool:
    """Whether every word of the text appears somewhere. "Docks" finds the dock too."""
    line = " ".join(parts).casefold()
    return all(word.removesuffix("s") in line for word in text.casefold().split())


def _days(db: Db, day: str) -> int:
    """Days from a date until today. Negative when it is still to come."""
    return (db.today - date.fromisoformat(day[:10])).days


def _limit(who: Colleague) -> int:
    """Up to how many US dollars a person can approve."""
    limits = {7: 10**9, 6: 25_000, 5: 10_000, 4: 5_000}
    return 100_000 if who.job == "Chief Financial Officer" else limits.get(who.level, 1_000)


def _line(
    db: Db, n: int, what: str, quantity: int, department: str, price: float = 0, supplier: str = ""
) -> tuple[object, ...]:
    """A line of a request, with name and price from the catalog if the item is in there."""
    item = db.get("items", what) or {"name": what, "item-number": "", "uom": "Each", "price": price}
    row = (n, item["name"], item["item-number"], quantity, item["uom"], item["price"])
    return (*row, round(quantity * item["price"], 2), item.get("supplier", supplier), department)


def _currency(db: Db, lines: list[Record]) -> str:
    found = {db.rows("suppliers", name=line["supplier"])[0]["currency"] for line in lines if line["supplier"]}
    if len(found) > 1:
        raise refuse("These items are sold in different currencies. Put each supplier on a request of its own.")
    return found.pop() if found else "USD"


def _budget(db: Db, department: str) -> Record:
    return db.rows("budgets", department=department, current=True)[0]


def _chain(db: Db, request: Record) -> list[str]:
    """Who has to approve: the owners of the budgets that pay, then somebody whose limit covers the total."""
    usd = request["total"] * IN_USD[request["currency"]]
    if usd <= NO_APPROVAL:
        return []
    owners = [_budget(db, line["department"])["owner"] for line in request["requisition-lines"]]
    requester = request["requested-by"]
    names = [o if o != requester else db.person(o).manager or "Amira Haddad" for o in owners]
    if usd > max(_limit(db.person(name)) for name in names):
        names.append("Amira Haddad" if usd <= 100_000 else "Patti Fernandez")
    return list(dict.fromkeys(names))


def _approvals(document: Record, chain: list[str], since: str, kind: str = "Requisition") -> list[Record]:
    """An approval chain that waits for its first person."""
    about = (kind, document["id"], *pick(document, "title", "requested-by", "total", "currency").values())
    rows = (
        (f"{document['id']}-{n}", *about, document["need-by-date"], n, name, PENDING if n == 1 else "Waiting")
        + (since if n == 1 else "", "", "")
        for n, name in enumerate(chain, 1)
    )
    return _table(APPROVAL, rows)


def _book(db: Db, request: Record, pending: int = 0, spent: int = 0) -> None:
    """Puts a request on the budgets that pay for it. 1 adds it, -1 takes it off."""
    for line in request["requisition-lines"]:
        budget, usd = _budget(db, line["department"]), line["total"] * IN_USD[request["currency"]]
        used = round(budget["spent"] + spent * usd, 2)
        new = {"spent": used, "remaining": round(budget["amount"] - used, 2)}
        new |= {"used-percent": round(100 * used / budget["amount"])}
        db.change("budgets", budget["key"], pending=round(budget["pending"] + pending * usd, 2), **new)


def _impact(db: Db, request: Record) -> list[Record]:
    """What a request does to each budget that pays for it, in US dollars."""
    found = []
    for department in dict.fromkeys(line["department"] for line in request["requisition-lines"]):
        budget = _budget(db, department)
        cost = sum(line["total"] for line in request["requisition-lines"] if line["department"] == department)
        usd = round(cost * IN_USD[request["currency"]], 2)
        row = (department, budget["period"], budget["remaining"], usd, round(budget["remaining"] - usd, 2))
        found += _table("department period remaining this-request left-afterwards", [row])
    return found


def _warnings(db: Db, request: Record) -> list[str]:
    """What an approver should know: a budget that is too small, and suppliers with open points."""
    found = [
        f"Over budget: {i['department']} has {i['remaining']:,.2f} USD left this quarter, and this needs "
        f"{i['this-request']:,.2f}."
        for i in _impact(db, request)
        if i["left-afterwards"] < 0
    ]
    for name in dict.fromkeys(line["supplier"] for line in request["requisition-lines"] if line["supplier"]):
        s = db.rows("suppliers", name=name)[0]
        if s["risk-level"] != "Low":
            found.append(f"{name} has a {s['risk-level'].lower()} risk. {s['risk-note']}")
        if s["insurance-until"] < request["need-by-date"]:
            found.append(f"{name}'s insurance certificate ends on {s['insurance-until']}, before this is needed.")
    return found


def _difference(invoice: Record) -> str:
    """Why an invoice doesn't match, in one sentence."""
    more = f"{invoice['total'] - invoice['total-at-order-price']:,.2f} {invoice['currency']}"
    share = 100 * (invoice["total"] / invoice["total-at-order-price"] - 1)
    return {
        "Price above order": f"The price is {more} or {share:.1f} percent above the order. Up to 2 percent is allowed.",
        "Not on the order": f"It charges {more} for something that isn't on the order.",
        "Not received yet": "Nobody has confirmed that the goods or the service arrived.",
        "No order": "There is no order behind it.",
    }.get(invoice["matching-status"], "")


def _purchase_order(number: str, request: Record, lines: list[Record], at: str) -> Record:
    row = (number, request["title"], "Issued", lines[0]["supplier"], request["requested-by"], request["ship-to"])
    row += (request["id"], at, request["need-by-date"], round(sum(line["total"] for line in lines), 2))
    received = [{**line, "received": 0} for line in lines]
    return _table(ORDER, [(*row, request["currency"], 0, received)])[0]


def _received(order: Record) -> int:
    """How much of an order has arrived, in percent of its value."""
    value = sum(line["received"] * line["unit-price"] for line in order["order-lines"])
    return round(100 * value / order["total"])


def _progress(*orders: Record) -> str:
    """The status of a request, from what has arrived for its orders."""
    lines = [line for order in orders for line in order["order-lines"]]
    if all(line["received"] == line["quantity"] for line in lines):
        return "Received"
    return "Partially Received" if any(line["received"] for line in lines) else ORDERED


def _place(db: Db, request: Record) -> str:
    """Turns an approved request into an order for each supplier, and says so."""
    numbers, contacts = [], []
    for supplier in dict.fromkeys(line["supplier"] for line in request["requisition-lines"]):
        lines = [line for line in request["requisition-lines"] if line["supplier"] == supplier]
        number = f"PO-{db.next_number('purchase_orders', 7001)}"
        db.add("purchase_orders", number, _purchase_order(number, request, lines, db.now))
        numbers.append(number)
        contacts.append(f"{db.rows('suppliers', name=supplier)[0]['primary-contact']} at {supplier}")
    _book(db, request, spent=1)
    fields = {"status": ORDERED, "current-approval": "", "po-number": ", ".join(numbers)}
    db.change("requisitions", request["id"], **fields)
    orders = f"Order {numbers[0]} is" if len(numbers) == 1 else f"Orders {' and '.join(numbers)} are"
    return f"{orders} on {'its' if len(numbers) == 1 else 'their'} way to {' and '.join(contacts)}."


def _document(db: Db, what: str, *tables: str, fits: Callable[[Record], object] = bool) -> tuple[str, Record]:
    """A request, order or invoice by number or by words from its title. The one that can take this step wins."""
    text = what.strip().lstrip("#")
    records = [(table, r) for table in tables or KEYS for r in db.rows(table)]
    found = [(t, r) for t, r in records if text.casefold() in (r[KEYS[t]].casefold(), r["title"].casefold())]
    found = found or [(t, r) for t, r in records if text and _has(text, r[KEYS[t]], r["title"], r["supplier"])]
    best = [(t, r) for t, r in found if fits(r)]
    if len(best) == 1 or len(found) == 1:
        return (best or found)[0]
    labels = [f"{r[KEYS[t]]} {r['title']}" for t, r in best or found or records[::-1]]
    raise not_found(f"{len(found) or 'No'} documents match '{text}'. Say which one you mean.", labels[:8])


def _comments(db: Db, *documents: str) -> list[Record]:
    found = [c for d in documents if d for c in db.rows("comments", document=d)]
    return [pick(c, "by", "created-at", "comment") for c in sorted(found, key=lambda c: c["created-at"])]


def _steps(db: Db, number: str) -> list[Record]:
    """The approval chain of a request or invoice."""
    steps = db.rows("approvals", **{"approvable-id": number})
    return [_short(s, "approver status approval-date note") for s in sorted(steps, key=lambda s: s["position"])]


# ---- Tools that look things up ---------------------------------------------------------------------------------------


@system.read("Pending approvals")
def search_pending_approvals(
    db: Db,
    approver: Annotated[str, 'Who has to decide. "me" means the signed-in person, "all" means everybody.'] = "me",
    waiting_days: Annotated[int, "Only what has been waiting for at least so many days."] = 0,
) -> Record:
    """List the requests and invoices that wait for a person's approval, with total, reason and warnings about budget,
    supplier or price. What is needed first comes first. Use this for "what do I have to approve?"."""
    who = "" if approver.strip().casefold() == "all" else db.person(approver).name
    found = []
    for a in db.rows("approvals", status=PENDING):
        waited = _days(db, a["pending-since"])
        if who not in ("", a["approver"]) or waited < waiting_days:
            continue
        later = db.rows("approvals", **{"approvable-id": a["approvable-id"], "status": "Waiting"})
        entry = {
            "request": a["approvable-id"],
            **pick(a, "approvable-type", "title", "requested-by", "total", "currency", "need-by-date", "approver"),
            "waiting-days": waited,
            "decides-after-that": [x["approver"] for x in later],
        }
        if a["approvable-type"] == "Invoice":
            entry["warnings"] = [_difference(db.get("invoices", a["approvable-id"]))]
        else:
            request = db.get("requisitions", a["approvable-id"])
            entry |= {**pick(request, "supplier", "justification"), "warnings": _warnings(db, request)}
        found.append(_short(entry))
    found.sort(key=lambda e: e["need-by-date"])
    me = {"your-approval-limit-in-usd": _limit(db.me)} if who == db.me.name else {}
    return {"approver": who or "everybody", "total-pending": len(found), **me, "approvals": found[:20]}


@system.read("Search requests")
def search_requisitions(
    db: Db,
    requested_by: Annotated[str, 'Only requests of this person. "me" means the signed-in person.'] = "",
    status: Annotated[str, "Only this status, for example Pending Approval, Ordered, Received or Draft."] = "",
    text: Annotated[str, "Words from the title, the reason or the supplier."] = "",
) -> Record:
    """Find purchase requests by person, status or words, newest first, with who has to approve them next and the order
    that came out of them. Use this for "where is my request?"."""
    who = db.person(requested_by).name if requested_by else ""
    found = [
        _short(r, SHORT_REQUEST)
        for r in reversed(db.rows("requisitions"))
        if who in ("", r["requested-by"])
        and status.strip().casefold() in ("", r["status"].casefold())
        and _has(text, r["title"], r["justification"], r["supplier"])
    ]
    return {"total-found": len(found), "requisitions": found[:15]}


@system.read("Get request")
def get_requisition(db: Db, requisition: Annotated[str, WHICH_REQUEST]) -> Record:
    """Get one purchase request with its lines, the approval chain, comments, and while it isn't ordered yet, what it
    does to the budget and what an approver should know. Use this before somebody decides about it."""
    _, request = _document(db, requisition, "requisitions")
    still_open = request["status"] in (DRAFT, BUYER, PENDING)
    return _short(
        {
            **request,
            "approvals": _steps(db, request["id"]),
            "budget-impact-in-usd": _impact(db, request) if still_open else [],
            "warnings": _warnings(db, request) if still_open else [],
            "comments": _comments(db, request["id"], *request["po-number"].split(", ")),
        }
    )


@system.read("Search catalog")
def search_catalog_items(
    db: Db,
    text: Annotated[str, "What to look for, for example laptop, courier or lunch. Leave empty to see everything."] = "",
    supplier: Annotated[str, "Only items of this supplier."] = "",
) -> Record:
    """Search the catalog for things that can be ordered at an agreed price, with item number, supplier, price and days
    to deliver. Use this first when somebody wants to buy something."""
    found = [
        item
        for item in db.rows("items")
        if _has(text, item["name"], item["commodity"], item["item-number"]) and _has(supplier, item["supplier"])
    ]
    if not found:
        topics = sorted({item["commodity"] for item in db.rows("items")})
        raise not_found(f"The catalog has nothing for '{text or supplier}'. A free-text request works too.", topics)
    return {"total-found": len(found), "items": found[:15]}


@system.read("Search orders")
def search_purchase_orders(
    db: Db,
    text: Annotated[str, "Words from the title or the supplier, or an order number."] = "",
    requested_by: Annotated[str, 'Only orders for this person. "me" means the signed-in person.'] = "",
    not_received: Annotated[bool, "Only orders from which something is still missing, the latest first."] = False,
) -> Record:
    """Find purchase orders by words, supplier or person, with status and how much of them has arrived. Use this for
    "has it arrived?" and "what is late?"."""
    who = db.person(requested_by).name if requested_by else ""
    found = []
    for order in reversed(db.rows("purchase_orders")):
        missing = order["received-percent"] < 100
        if (
            who in ("", order["requested-by"])
            and _has(text, order["title"], order["supplier"], order["po-number"])
            and (missing or not not_received)
        ):
            late = max(0, _days(db, order["need-by-date"])) if missing else 0
            found.append(_short({**_short(order, SHORT_ORDER), "days-late": late or None}))
    if not_received:
        found.sort(key=lambda o: o["need-by-date"])
    return {"total-found": len(found), "purchase-orders": found[:15]}


@system.read("Get order")
def get_purchase_order(
    db: Db, purchase_order: Annotated[str, "Order number such as PO-7299, or words from its title."]
) -> Record:
    """Get one purchase order with its lines, what has been received so far, its invoices and the comments. Use this
    before you mark something as received, or to find out why an order is late."""
    _, order = _document(db, purchase_order, "purchase_orders", fits=lambda o: o["received-percent"] < 100)
    number = order["po-number"]
    return _short(
        {
            **order,
            "receipts": [_short(without(r, "id", "po-number")) for r in db.rows("receipts", **{"po-number": number})],
            "invoices": [_short(i, SHORT_INVOICE) for i in db.rows("invoices", **{"po-number": number})],
            "comments": _comments(db, number, order["requisition-id"]),
        }
    )


@system.read("Search invoices")
def search_invoices(
    db: Db,
    supplier: Annotated[str, "Only invoices from this supplier."] = "",
    status: Annotated[
        str, "Only this status: On Hold, Pending Approval, Pending Receipt, Disputed, Approved or Paid."
    ] = "",
    only_problems: Annotated[bool, "Only invoices that don't match their order or receipt."] = False,
) -> Record:
    """List invoices with due date, status and whether they match the order and the receipt, the next one due first. Use
    this for "which invoices are stuck?"."""
    found = [
        _short(i, SHORT_INVOICE)
        for i in sorted(db.rows("invoices"), key=lambda i: i["net-due-date"])
        if _has(supplier, i["supplier"])
        and status.strip().casefold() in ("", i["status"].casefold())
        and (_difference(i) or not only_problems)
    ]
    return {"total-found": len(found), "invoices": found[:15]}


@system.read("Get invoice")
def get_invoice(
    db: Db, invoice: Annotated[str, "Number of the invoice such as LW-88213, or the supplier if it has only one."]
) -> Record:
    """Get one invoice and how it matches order and receipt, with the difference, who has to decide and the comments.
    Use this to explain why an invoice isn't paid."""
    _, found = _document(db, invoice, "invoices", fits=_difference)
    late = _days(db, found["net-due-date"]) if found["status"] != "Paid" else 0
    more = {"difference": _difference(found), "days-past-due": late if late > 0 else None}
    order = db.get("purchase_orders", found["po-number"])
    if order:
        fields = "line-num description quantity received unit-price"
        more["order-lines"] = [pick(line, *fields.split()) for line in order["order-lines"]]
    number = found["invoice-number"]
    return _short({**found, **more, "approvals": _steps(db, number), "comments": _comments(db, number)})


@system.read("Search suppliers")
def search_suppliers(
    db: Db,
    text: Annotated[str, "Name of the supplier, or what it sells. Leave empty for all."] = "",
    risk: Annotated[str, "Only suppliers with this risk: Low, Medium or High."] = "",
) -> Record:
    """Find suppliers by name, by what they sell or by risk. A single match also shows its contracts, open orders and
    the invoices that don't match. Use this for "can we trust them?" and before a larger order."""
    found = [
        s
        for s in db.rows("suppliers")
        if _has(text, s["name"], s["commodity"]) and risk.strip().casefold() in ("", s["risk-level"].casefold())
    ]
    if not found:
        raise not_found(f"No supplier matches '{text or risk}'.", [s["name"] for s in db.rows("suppliers")])
    if len(found) > 1:
        fields = "name commodity country risk-level risk-rating risk-note insurance-until"
        return {"total-found": len(found), "suppliers": [_short(s, fields) for s in found]}
    name = found[0]["name"]
    orders = [o for o in db.rows("purchase_orders", supplier=name) if o["received-percent"] < 100]
    return _short(
        {
            **found[0],
            "contracts": [_short(without(c, "supplier")) for c in db.rows("contracts", supplier=name)],
            "requests-waiting-for-approval": [
                _short(without(r, "supplier"), SHORT_REQUEST)
                for r in db.rows("requisitions", supplier=name, status=PENDING)
            ],
            "open-orders": [_short(without(o, "supplier"), SHORT_ORDER) for o in orders],
            "invoices-that-do-not-match": [
                _short(without(i, "supplier"), SHORT_INVOICE)
                for i in db.rows("invoices", supplier=name)
                if _difference(i)
            ],
        }
    )


@system.read("Search contracts")
def search_contracts(
    db: Db,
    supplier: Annotated[str, "Only contracts with this supplier."] = "",
    expiring_within_days: Annotated[
        int | None, "Only contracts that end within so many days, or ended already."
    ] = None,
) -> Record:
    """List supplier contracts with owner, end date, whether they renew themselves, and how much of the agreed value is
    spent, the next one to end first. Use this for "which contracts run out?"."""
    found = []
    for c in sorted(db.rows("contracts"), key=lambda c: c["end-date"] or "9999"):
        left = -_days(db, c["end-date"]) if c["end-date"] else None
        in_time = expiring_within_days is None or (left is not None and left <= expiring_within_days)
        if _has(supplier, c["supplier"]) and in_time:
            used = round(100 * c["spent"] / c["maximum-value"])
            found.append(_short({**c, "days-left": left, "spent-percent": used}))
    return {"total-found": len(found), "contracts": found}


@system.read("Get budget")
def get_budget(
    db: Db,
    department: Annotated[str, 'Name of the department, or "all". Leave empty for the person\'s own budget.'] = "",
) -> Record:
    """Show the budget of a department for this quarter and the next: amount, spent, remaining, and what is still
    waiting for approval. Use this for "how much is left?" and before a larger request. Amounts are in US dollars."""
    name = department.strip()
    mine = db.rows("budgets", owner=db.me.name) or db.rows("budgets", department=db.me.department)
    found = db.rows("budgets") if name.casefold() == "all" else mine if not name else []
    found = found or [b for b in db.rows("budgets") if _has(name, b["department"])]
    if not found:
        raise not_found(
            f"No department is called '{name}'.", [b["department"] for b in db.rows("budgets", current=True)]
        )
    departments = {b["department"] for b in found}
    waiting = [
        {**_short(r, "id title requested-by current-approval"), "usd": i["this-request"]}
        for r in db.rows("requisitions", status=PENDING)
        for i in _impact(db, r)
        if i["department"] in departments
    ]
    rows = [
        {**without(b, "key", "current"), "if-all-is-approved": round(b["remaining"] - b["pending"], 2)} for b in found
    ]
    return {"currency": "USD", "budgets": rows, "waiting-for-approval": waiting}


# ---- Tools that change something -------------------------------------------------------------------------------------


def _number(value: object, what: str) -> float:
    try:
        number = float(str(value).replace(",", ""))
    except ValueError:
        number = -1
    if not 0 <= number < 1_000_000:
        raise refuse(f"The {what} has to be a number from 0 up, not '{value}'.")
    return number


def _catalog(db: Db, what: str) -> str:
    """The item number behind a number or words from the name."""
    items, text = db.rows("items"), what.strip()
    found = [i for i in items if text.casefold() in (i["item-number"].casefold(), i["name"].casefold())]
    found = found or [i for i in items if text and _has(text, i["name"])]
    if not found:
        raise refuse(f"'{text}' isn't in the catalog. Add a unit_price, and a supplier if you know one, to ask for it.")
    if len(found) > 1:
        labels = [f"{i['item-number']} {i['name']}, {i['price']:,.2f} {i['currency']}" for i in found[:8]]
        raise not_found(f"{len(found)} items in the catalog match '{text}'. Say which one you mean.", labels)
    return found[0]["item-number"]


def _submit(db: Db, request: Record) -> str:
    """Sends a request on its way: to the buyer, along the approval chain, or straight to the supplier."""
    number, sent = request["id"], {"submitted-at": db.now}
    if any(not line["supplier"] for line in request["requisition-lines"]):
        db.change("requisitions", number, status=BUYER, **sent)
        return "It has no supplier yet, so Daniel Osei looks for one before anybody approves it."
    chain = _approvals(request, _chain(db, request), db.now)
    if not chain:
        db.change("requisitions", number, **sent)
        return f"It is small enough to need no approval. {_place(db, request)}"
    for old in db.rows("approvals", **{"approvable-id": number}):
        db.remove("approvals", old["id"])
    for step in chain:
        db.add("approvals", step["id"], step)
    _book(db, request, pending=1)
    db.change("requisitions", number, status=PENDING, **sent, **{"current-approval": chain[0]["approver"]})
    names = " and then ".join(step["approver"] for step in chain)
    return f"{names} {'has' if len(chain) == 1 else 'have'} to approve it."


@system.write("Create request")
def create_requisition(
    db: Db,
    lines: Annotated[
        list[dict[str, str | float]],
        'What to buy, for example [{"item": "PHN-STD", "quantity": 1}]. The item is a number or name from the catalog. '
        "For anything else, write what it is and add unit_price, and supplier if there is one.",
    ],
    need_by_date: Annotated[str, "When it is needed, as YYYY-MM-DD."],
    justification: Annotated[str, "Why it is needed. Everybody who approves it reads this."],
    title: Annotated[str, "Short title. Leave empty to use the name of the first item."] = "",
    department: Annotated[str, "Department whose budget pays. Leave empty for the person's own."] = "",
    ship_to: Annotated[str, "City of the office that receives it. Leave empty for the person's own."] = "",
    submit: Annotated[bool, "Send it for approval right away. False keeps it as a draft."] = True,
) -> Record:
    """Create a purchase request from catalog items or as free text, and send it for approval. Requests up to 100
    dollars are ordered at once. Say the total before you call this. The answer names who has to approve."""
    try:
        day = date.fromisoformat(need_by_date.strip())
    except ValueError:
        raise refuse(f"The need-by date has to look like {db.today.isoformat()}.") from None
    if day < db.today:
        raise refuse(f"The need-by date {day.isoformat()} is in the past.")
    if not lines or not justification.strip():
        raise refuse("A request needs at least one line, and a justification that says why it is needed.")
    known = {b["department"].casefold(): b["department"] for b in db.rows("budgets")}
    payer = known.get((department.strip() or db.me.department).casefold())
    if not payer:
        raise not_found(f"No department is called '{department}'.", known.values())
    rows = []
    for n, wanted in enumerate(lines, 1):
        what, seller = str(wanted.get("item", "")).strip(), str(wanted.get("supplier", ""))
        price, pieces = _number(wanted.get("unit_price", 0), "price"), _number(wanted.get("quantity", 1), "quantity")
        if pieces < 1 or pieces != int(pieces):
            raise refuse(f"The quantity of '{what}' has to be a whole number, at least 1.")
        seller = db.need("suppliers", seller, "name", noun="supplier")["name"] if seller else ""
        rows.append(_line(db, n, what if price and what else _catalog(db, what), int(pieces), payer, price, seller))
    made = _table(LINE, rows)
    number, total = str(db.next_number("requisitions", 5001)), round(sum(line["total"] for line in made), 2)
    row = (number, title.strip() or made[0]["description"], DRAFT, db.me.name, ship_to.strip() or db.me.city)
    row += (justification.strip(), "", day.isoformat(), made[0]["supplier"], total, _currency(db, made), "", "")
    request = _table(REQUISITION, [(*row, made)])[0]
    db.add("requisitions", number, request)
    then = _submit(db, request) if submit else "It is a draft, and nobody has to approve it yet."
    days = [i["lead-time-days"] for line in made if (i := db.get("items", line["item-number"]))]
    result = {
        "message": f"Created request {number} for {total:,.2f} {request['currency']}. {then}",
        "requisition": _short(db.get("requisitions", number)),
        "approvals": _steps(db, number),
        "warnings": _warnings(db, request),
    }
    if days and day < db.today + timedelta(days=max(days)):
        result["warnings"].append(f"Delivery usually takes {max(days)} days, so it may come too late.")
    return _short(result)


@system.write("Submit draft")
def submit_requisition(
    db: Db,
    requisition: Annotated[str, WHICH_REQUEST],
    justification: Annotated[str, "Why it is needed. Required if the draft doesn't say so yet."] = "",
) -> Record:
    """Send a draft of the signed-in person for approval, or a request of theirs that was rejected before. It needs a
    justification."""
    states = (DRAFT, "Rejected")
    _, request = _document(db, requisition, "requisitions", fits=lambda r: r["status"] in states)
    title, status, owner = request["title"], request["status"], request["requested-by"]
    if owner != db.me.name:
        raise refuse(f"'{title}' belongs to {owner}, and only they can submit it.")
    if status not in states:
        raise refuse(f"'{title}' is on its way already. Its status is {status}.")
    why = justification.strip() or request["justification"]
    if not why:
        raise refuse(f"'{title}' has no justification. Say in one sentence why it is needed.")
    request = db.change("requisitions", request["id"], justification=why)
    then = _submit(db, request)
    return {
        "message": f"Submitted '{title}'. {then}",
        "requisition": _short(db.get("requisitions", request["id"]), SHORT_REQUEST),
    }


def _my_approval(db: Db, what: str) -> tuple[str, Record, Record]:
    """A document that waits for the signed-in person, and their step. Otherwise says why they can't decide."""
    table, found = _document(db, what, "requisitions", "invoices", fits=lambda d: d["current-approval"] == db.me.name)
    number, title, waits_for = found[KEYS[table]], found["title"], found["current-approval"]
    then = f" It waits for {waits_for}." if waits_for else f" Its status is {found['status']}."
    if found.get("requested-by") == db.me.name:
        raise refuse(f"You asked for this yourself, so you can't decide about it.{then}")
    if waits_for != db.me.name:
        raise refuse(f"'{title}' isn't waiting for you.{then}", approvals=_steps(db, number))
    return table, found, db.rows("approvals", **{"approvable-id": number, "status": PENDING})[0]


@system.write("Approve request")
def approve_request(
    db: Db,
    request: Annotated[str, "Number of the request or invoice, such as 5127 or LW-88213, or words from its title."],
    note: Annotated[str, "Note for the requester. Required to accept an invoice that doesn't match."] = "",
) -> Record:
    """Approve a request or an invoice that waits for the signed-in person. After the last approval a request becomes an
    order at once, and the budget is charged. It isn't possible for own requests, or when the budget is too small."""
    table, found, step = _my_approval(db, request)
    number, title, total = found[KEYS[table]], found["title"], f"{found['total']:,.2f} {found['currency']}"
    is_invoice = table == "invoices"
    if is_invoice and len(note.strip()) < 10:
        raise refuse(f"{_difference(found)} Say why you accept it, or reject the invoice.")
    over = [] if is_invoice else [i for i in _impact(db, found) if i["left-afterwards"] < 0]
    if over:
        raise refuse(
            f"{over[0]['department']} has {over[0]['remaining']:,.2f} USD left this quarter, and this needs "
            f"{over[0]['this-request']:,.2f}. Reject it and ask for less, or ask Amira Haddad for a larger budget.",
            budget=over,
        )
    db.change("approvals", step["id"], status="Approved", note=note.strip(), **{"approval-date": db.now})
    waiting = db.rows("approvals", **{"approvable-id": number, "status": "Waiting"})
    if waiting:
        following = min(waiting, key=lambda a: a["position"])
        db.change("approvals", following["id"], status=PENDING, **{"pending-since": db.now})
        db.change(table, number, **{"current-approval": following["approver"]})
        then = f"{following['approver']} decides next."
    elif is_invoice:
        accepted = {"status": "Approved", "matching-status": "Difference accepted", "current-approval": ""}
        db.change("invoices", number, **accepted)
        then = "It gets paid with the next payment run."
    else:
        _book(db, found, pending=-1)
        then = _place(db, found)
    payers = [] if is_invoice else dict.fromkeys(line["department"] for line in found["requisition-lines"])
    return _short(
        {
            "message": f"Approved '{title}' for {total}. {then}",
            "document": _short(db.get(table, number), SHORT_INVOICE if is_invoice else SHORT_REQUEST),
            "budget-remaining-in-usd": {d: _budget(db, d)["remaining"] for d in payers} or None,
        }
    )


@system.write("Reject request")
def reject_request(
    db: Db,
    request: Annotated[str, "Number of the request or invoice, such as 5125 or LW-88213, or words from its title."],
    reason: Annotated[str, "Why. The requester, or the supplier of an invoice, reads it."],
) -> Record:
    """Reject a request or an invoice that waits for the signed-in person. It always needs a reason. A rejected request
    is off the budget again, and a rejected invoice is disputed with the supplier."""
    table, found, step = _my_approval(db, request)
    number, is_invoice = found[KEYS[table]], table == "invoices"
    if len(reason.strip()) < 5:
        raise refuse("A rejection needs a reason that helps the other side to do better.")
    db.change("approvals", step["id"], status="Rejected", note=reason.strip(), **{"approval-date": db.now})
    for later in db.rows("approvals", **{"approvable-id": number, "status": "Waiting"}):
        db.remove("approvals", later["id"])
    db.change(table, number, status="Disputed" if is_invoice else "Rejected", **{"current-approval": ""})
    if is_invoice:
        then = f"{found['supplier']} gets your reason and has to send a corrected invoice."
    else:
        _book(db, found, pending=-1)
        then = f"{found['requested-by']} gets your reason, can change the request and send it again."
    return {
        "message": f"Rejected '{found['title']}'. {then}",
        "document": _short(db.get(table, number), SHORT_INVOICE if is_invoice else SHORT_REQUEST),
    }


@system.write("Withdraw request", destructive=True)
def withdraw_requisition(db: Db, requisition: Annotated[str, WHICH_REQUEST]) -> Record:
    """Withdraw a request of the signed-in person while it still waits for approval. It becomes a draft again and leaves
    the budget. What is already ordered can't be withdrawn."""
    waits = (PENDING, BUYER)
    _, request = _document(
        db, requisition, "requisitions", fits=lambda r: r["requested-by"] == db.me.name and r["status"] in waits
    )
    number, title, status = request["id"], request["title"], request["status"]
    if request["requested-by"] != db.me.name:
        then = " You can reject it instead." if request["current-approval"] == db.me.name else ""
        raise refuse(f"'{title}' belongs to {request['requested-by']}, and only they can withdraw it.{then}")
    if status not in waits:
        order = f" Order {request['po-number']} is with {request['supplier']}." if request["po-number"] else ""
        raise refuse(f"'{title}' can't be withdrawn anymore, because its status is {status}.{order}")
    for step in db.rows("approvals", **{"approvable-id": number}):
        db.remove("approvals", step["id"])
    if status == PENDING:
        _book(db, request, pending=-1)
    changed = db.change("requisitions", number, status=DRAFT, **{"current-approval": "", "submitted-at": ""})
    message = f"Withdrew '{title}'. It is a draft again, and nobody has to approve it."
    return {"message": message, "requisition": _short(changed, SHORT_REQUEST)}


@system.write("Mark as received")
def create_receipt(
    db: Db,
    purchase_order: Annotated[str, "Order number such as PO-7299, or words from its title."],
    quantity: Annotated[int | None, "How many arrived. Leave empty when everything that was missing arrived."] = None,
    line: Annotated[str, "Line number or words from the description. Only needed when several lines are open."] = "",
    note: Annotated[str, "Remark about the delivery, such as damage. Optional."] = "",
) -> Record:
    """Record that something on an order has arrived. It never takes more than was ordered. An invoice that waited for
    the receipt is approved as soon as everything is there."""
    _, order = _document(db, purchase_order, "purchase_orders", fits=lambda o: o["received-percent"] < 100)
    number, lines = order["po-number"], [dict(x) for x in order["order-lines"]]
    missing = {x["line-num"]: x["quantity"] - x["received"] for x in lines}
    if not any(missing.values()):
        raise refuse(f"Everything on {number} has been received already.")
    chosen = [
        x for x in lines if missing[x["line-num"]] and (_has(line, x["description"]) or line == str(x["line-num"]))
    ]
    if len(chosen) != 1:
        labels = [f"{x['line-num']} {x['description']}, {missing[x['line-num']]} missing" for x in chosen or lines]
        raise not_found(f"Say which line of {number} arrived.", labels)
    arrived, left = chosen[0], missing[chosen[0]["line-num"]]
    pieces = left if quantity is None else quantity
    if pieces < 1:
        raise refuse("A receipt needs a quantity of at least 1.")
    if pieces > left:
        raise refuse(f"Only {left} of {arrived['quantity']} are still missing on {number}, so {pieces} is too many.")
    arrived["received"] += pieces
    row = (str(db.next_number("receipts", 44801)), number, arrived["line-num"], arrived["description"], pieces)
    receipt = _table(RECEIPT, [(*row, arrived["uom"], db.me.name, db.now, note.strip())])[0]
    db.add("receipts", receipt["id"], receipt)
    order["order-lines"] = lines
    complete, then = _progress(order) == "Received", []
    for i in db.rows("invoices", **{"po-number": number, "status": "Pending Receipt"}) if complete else []:
        db.change("invoices", i["invoice-number"], status="Approved", **{"matching-status": "Matched"})
        then.append(f"{i['title']} matches now and gets paid on {i['net-due-date']}.")
    invoiced = sum(i["total"] for i in db.rows("invoices", **{"po-number": number}))
    status = "Closed" if complete and invoiced >= order["total"] else order["status"]
    fields = {"order-lines": lines, "received-percent": _received(order), "status": status}
    changed = db.change("purchase_orders", number, **fields)
    whole = db.rows("purchase_orders", **{"requisition-id": order["requisition-id"]})
    db.change("requisitions", order["requisition-id"], status=_progress(*whole))
    message = f"Received {pieces} x {arrived['description']} on {number}."
    return {
        "message": " ".join([message, *then]),
        "receipt": _short(receipt),
        "purchase-order": _short(changed, SHORT_ORDER),
        "still-missing": {x["description"]: x["quantity"] - x["received"] for x in lines},
    }


@system.write("Add comment")
def add_comment(
    db: Db,
    document: Annotated[str, "Number of the request, order or invoice, or words from its title."],
    comment: Annotated[str, "What to say. Everybody who works on it can read it."],
) -> Record:
    """Add a comment to a request, an order or an invoice in the name of the signed-in person. Use this to ask the
    requester something before a decision, or to leave a remark for the buyer."""
    table, found = _document(db, document, fits=lambda d: "order-lines" in d or d["current-approval"] == db.me.name)
    if not comment.strip():
        raise refuse("The comment is empty.")
    key, number = db.next_number("comments", 61201), found[KEYS[table]]
    row = (str(key), number, db.me.name, db.now, comment.strip()[:2000])
    entry = db.add("comments", key, _table("id document by created-at comment", [row])[0])
    reader = found.get("requested-by") or "Lena Hoffmann"
    who = f" {reader} gets a message." if reader != db.me.name else ""
    return {"message": f"Commented on '{found['title']}'.{who}", "comment": entry}
