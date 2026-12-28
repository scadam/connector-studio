"""QuickBooks Online, as a demo: the complete books of a small Contoso shop that opened four months ago.

Every invoice, payment, bill and expense since the opening is here. So profit, cash and sales tax are added up from the
records themselves, and agree with each other after every change.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated, Literal

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT

SHOP = "Contoso Home Office Shop"
TONES = {
    "ok": ("Paid", "Posted", "Accepted"),
    "info": ("Open",),
    "warn": ("Partially paid", "Pending"),
    "stop": ("Overdue", "Rejected"),
    "calm": ("Excluded", "Closed"),
}

system = System(
    id="quickbooks",
    product="QuickBooks Online",
    vendor="Intuit Inc.",
    area="Finance and ERP",
    segment="smb",
    about="Keep the books of a small shop: send invoices, get paid, sort bank transactions and see what is left.",
    terms=(
        f"The books belong to the {SHOP}, a small store in Seattle that the signed-in person runs. An estimate is a "
        "quote and becomes an invoice once the customer accepts it. A bill is paid later, an expense is already paid. "
        "Bank transactions arrive as pending. They count only after somebody posts them to a category or matches them "
        "to an invoice. All amounts are in US dollars."
    ),
    screens=(
        Screen(
            "Invoices",
            "invoices",
            (
                Column("No.", "DocNumber"),
                Column("Customer", "Customer", under="Memo"),
                Column("Date", "TxnDate", "date"),
                Column("Due date", "DueDate", "date"),
                Column("Amount", "TotalAmt", "money"),
                Column("Balance", "Balance", "money"),
                Column("Status", "Status", "status", under="Delivery"),
            ),
            group="Status",
            order=("Overdue", "Partially paid", "Open", "Paid"),
            sort="-DocNumber",
        ),
        Screen(
            "Bank transactions",
            "bank_transactions",
            (
                Column("Date", "TxnDate", "date"),
                Column("Description", "Description", under="Payee"),
                Column("Spent", "Spent", "money"),
                Column("Received", "Received", "money"),
                Column("Category or match", "Category"),
                Column("Status", "Status", "status"),
            ),
            group="Status",
            order=("Pending", "Posted", "Excluded"),
            sort="-TxnDate",
        ),
        Screen(
            "Expenses",
            "expenses",
            (
                Column("Payee", "Payee", under="Memo"),
                Column("Date", "TxnDate", "date"),
                Column("Total", "TotalAmt", "money"),
                Column("Entered by", "EnteredBy", "person"),
            ),
            group="Category",
            sort="-TxnDate",
        ),
        Screen(
            "Bills",
            "bills",
            (
                Column("Vendor", "Vendor", under="Memo"),
                Column("No.", "DocNumber"),
                Column("Due date", "DueDate", "date"),
                Column("Amount", "TotalAmt", "money"),
                Column("Status", "Status", "status"),
            ),
            group="Status",
            order=("Overdue", "Open", "Paid"),
            sort="DueDate",
        ),
        Screen(
            "Estimates",
            "estimates",
            (
                Column("No.", "DocNumber"),
                Column("Customer", "Customer", under="Memo"),
                Column("Expiration date", "ExpirationDate", "date"),
                Column("Amount", "TotalAmt", "money"),
                Column("Status", "Status", "status"),
            ),
            group="Status",
            order=("Accepted", "Pending", "Closed", "Rejected"),
            sort="-DocNumber",
        ),
    ),
    asks=(
        Ask("What needs my attention in the shop today?", "get_business_overview"),
        Ask("How did we do last month?", "get_profit_and_loss"),
        Ask("Which invoices are overdue?", "search_invoices", {"status": "Overdue"}),
        Ask("Send Margie's Travel a friendly reminder.", "send_invoice", {"invoice": "Margie's Travel"}),
        Ask("What is in the bank feed that I still have to sort?", "search_bank_transactions"),
        Ask(
            "The hardware store charge was for repairs in the shop. Sort it.",
            "categorize_bank_transaction",
            {"transaction": "Hardware store", "category": "Repairs"},
        ),
        Ask(
            "Invoice Ines Barreto for a webcam and a home office setup, and send it.",
            "create_invoice",
            {"customer": "Ines Barreto", "items": {"Contoso Webcam": 1, "Home office setup": 1}},
        ),
        Ask("Can we pay all our bills this month?", "get_cash_flow"),
        Ask("How much sales tax do we owe, and when?", "get_sales_tax_liability"),
        Ask(
            "Owen Tadlock paid the rest of his invoice in cash.",
            "create_payment",
            {"invoice": "Owen Tadlock", "payment_method": "Cash"},
        ),
    ),
    skill=Skill(
        name="shop-bookkeeping",
        description=(
            "Use when the user asks about the shop's invoices, customers, estimates, bills, expenses, bank "
            "transactions, profit and loss, cash flow, sales tax or prices in QuickBooks Online, or wants to send an "
            "invoice or a reminder, record a payment or an expense, sort a bank transaction or write an estimate."
        ),
        body="""Help the owner of a small shop keep the books in QuickBooks. They sell things, they aren't accountants.

## Find out

- "How are we doing?" or "what should I do?": call `get_business_overview`. It ends with a to-do list.
- Profit is not cash. Use `get_profit_and_loss` for what was earned and `get_cash_flow` for what is in the bank.
- "Who owes us money?": call `search_invoices` with the status Overdue. Check `search_bank_transactions` too. The money
  may be there already and only needs a match.
- Before you quote or invoice a product, look at price and stock with `search_items`.

## Change something

1. Show what you are about to do: who, what, how much with tax. An email to a customer can't be taken back.
2. Wait for the person to agree.
3. Call the tool, for example `create_invoice`, `create_payment` or `send_invoice`.
4. Say what changed, such as the new balance.

For bank transactions, go through a few at a time. Suggest a category for each and let the person confirm them together
before you call `categorize_bank_transaction`. If you aren't sure about one, ask what it was for.

## How to answer

- Plain words and short sentences. Say "money in" and "money out" when that is clearer.
- Lead with the number that was asked for, then one or two things worth knowing.
- Be kind in reminders. The first one assumes that the customer just forgot.""",
    ),
    tones={status: tone for tone, statuses in TONES.items() for status in statuses},
)

TAX_RATE = 10.55
"""Percent in Seattle. What is shipped out of the state isn't taxed."""
OPENED, START_MONEY = 121, 15_000.00
"""Days ago, and what Contoso put into the bank account on that day."""

# Product: when to order again. Name and price are those of the company, and the shop pays 55 percent of the price.
REORDER = {"CW-30": 6, "CH-70": 6, "CD-40": 4, "CP-27": 3, "CP-34": 1, "CS-200": 2, "CU-65": 8, "CC-02": 15}
SERVICES = (
    ("SETUP", "Home office setup", 180.00),
    ("TIDY", "Cable tidy-up, per hour", 75.00),
    ("CHECK", "Video call check, online", 60.00),
    ("RENT", "Meeting kit rental, per day", 65.00),
    ("DELIVER", "Delivery in Seattle", 25.00),
)

# Name, contact, days to pay, taxed, notes
CUSTOMERS = (
    ("Woodgrove Bank", "Arjun Patel", 30, True, "Home offices for advisers in Seattle. Accounting pays on Thursdays."),
    ("Bellows College", "Ruth Ellison", 30, True, "For teachers who live in Seattle. Put their order number on it."),
    ("Adventure Works Cycles", "Theo Marsh", 30, True, "The office above their Seattle store. Prefers a phone call."),
    ("Humongous Insurance", "Colette Dubois", 30, True, "Adjusters who work from home. Wants photos after each setup."),
    ("Margie's Travel", "Margie Doyle", 15, True, "Forgets invoices, and pays at once when somebody reminds her."),
    ("Tailspin Toys", "Ben Tran", 30, False, "We ship to Austin."),
    ("Fourth Coffee", "Yara Costa", 30, False, "We ship to Vancouver. The parcel needs a list for customs."),
    ("Dorothy Quill", "", 15, True, "Teaches piano online. Pays by check."),
    ("Owen Tadlock", "", 15, True, "Architect. Works at night, so no calls before noon."),
    ("Ines Barreto", "", 15, True, "Translator. Her desk is in the kitchen, so everything has to be small."),
    ("Gwen Ashby", "", 15, True, "Records a podcast about gardens."),
    ("Ruben Castellano", "", 15, True, "Family therapist. Sees people by video."),
    ("Hannah Whitlock", "", 15, True, "Illustrator. Checks the colors before she takes a display."),
    ("Carol Penrose", "", 15, True, "Tax adviser. Very busy in spring."),
)

# Customer, days ago, items, days since it was paid (or that and a part of the amount), delivery, memo
INVOICES = (
    ("Dorothy Quill", 117, {"CW-30": 1, "CH-70": 1, "CHECK": 1}, 104, "Viewed", "Camera above the piano keys"),
    ("Owen Tadlock", 114, {"CP-27": 2, "CD-40": 1, "SETUP": 1, "TIDY": 2}, 101, "Viewed", "Drawing desk, two displays"),
    ("Woodgrove Bank", 110, {"CH-70": 4, "CW-30": 4, "SETUP": 2}, 82, "Viewed", "First two advisers"),
    ("Ines Barreto", 106, {"CP-34": 1, "CD-40": 1, "DELIVER": 1}, 95, "Viewed", "Desk in the kitchen"),
    ("Bellows College", 102, {"RENT": 5, "CS-200": 1}, 74, "Sent", "Alumni week"),
    ("Gwen Ashby", 98, {"CH-70": 2, "CW-30": 1, "TIDY": 1}, 84, "Viewed", "Podcast corner"),
    ("Tailspin Toys", 95, {"CW-30": 6, "CU-65": 6}, 66, "Viewed", "Six designers at home"),
    ("Ruben Castellano", 91, {"CW-30": 1, "CH-70": 1, "CU-65": 1, "CHECK": 1}, 77, "Viewed", "Video sessions"),
    ("Fourth Coffee", 88, {"CS-200": 2, "CH-70": 2}, 59, "Sent", "Training room"),
    ("Hannah Whitlock", 84, {"CP-34": 1, "SETUP": 1, "TIDY": 1}, 70, "Viewed", "Display for drawing"),
    ("Adventure Works Cycles", 80, {"CD-40": 4, "CP-27": 4, "SETUP": 2}, 52, "Viewed", "Four desks above the store"),
    ("Carol Penrose", 77, {"CP-27": 1, "CD-40": 1, "CC-02": 2, "SETUP": 1}, 63, "Viewed", "Office in the spare room"),
    ("Margie's Travel", 73, {"CH-70": 3, "CW-30": 3, "CHECK": 3}, 57, "Viewed", "Three travel advisers"),
    ("Woodgrove Bank", 69, {"CP-27": 3, "CD-40": 3, "SETUP": 3}, 40, "Viewed", "Three more advisers"),
    ("Humongous Insurance", 65, {"SETUP": 4, "TIDY": 6}, 36, "Viewed", "Four adjusters, their own devices"),
    ("Dorothy Quill", 61, {"CS-200": 1, "CC-02": 1}, 48, "Viewed", "Better sound for lessons"),
    ("Owen Tadlock", 58, {"CP-34": 1, "DELIVER": 1}, 44, "Viewed", "Third display"),
    ("Fourth Coffee", 54, {"CW-30": 3, "CH-70": 3}, 25, "Viewed", "Kits for store managers"),
    ("Bellows College", 51, {"CH-70": 6}, None, "Viewed", "Headsets for language teachers"),
    ("Gwen Ashby", 47, {"TIDY": 3, "CHECK": 1}, 33, "Viewed", "Less noise on the microphone"),
    ("Tailspin Toys", 44, {"CP-27": 2, "CU-65": 2}, (12, 400.00), "Viewed", "Two displays, paid in parts"),
    ("Adventure Works Cycles", 40, {"CD-40": 2, "CU-65": 4, "SETUP": 2}, 12, "Viewed", "Two more desks"),
    ("Ines Barreto", 37, {"CH-70": 1}, 24, "Viewed", "Headset for interpreting"),
    ("Margie's Travel", 34, {"RENT": 6, "CHECK": 1}, None, "Viewed", "Meeting kit for the travel fair"),
    ("Ruben Castellano", 31, {"CP-34": 1, "SETUP": 1}, 15, "Viewed", "Bigger picture for families"),
    ("Woodgrove Bank", 28, {"CH-70": 5, "CW-30": 5, "SETUP": 5}, None, "Viewed", "Five more advisers"),
    ("Carol Penrose", 25, {"TIDY": 1, "CU-65": 1}, 13, "Viewed", "Cables under the desk"),
    ("Hannah Whitlock", 22, {"CD-40": 1, "CU-65": 1, "CC-02": 1}, None, "Viewed", "Dock for the tablet"),
    ("Humongous Insurance", 19, {"CP-27": 4, "CD-40": 4, "SETUP": 4}, None, "Viewed", "Four more adjusters"),
    ("Bellows College", 15, {"CS-200": 2, "RENT": 3}, None, "Sent", "Weekend workshop"),
    ("Fourth Coffee", 12, {"CU-65": 10, "CC-02": 10}, None, "Viewed", "Chargers for ten stores"),
    ("Owen Tadlock", 9, {"TIDY": 3}, (4, 100.00), "Viewed", "Moved the desk to the window"),
    ("Tailspin Toys", 6, {"CH-70": 8}, None, "Sent", "Eight testers"),
    ("Dorothy Quill", 3, {"CHECK": 1}, None, "Viewed", "Checked the new camera"),
    ("Gwen Ashby", 1, {"CW-30": 1, "CP-27": 1}, None, "Not sent", "Second desk for a co-host"),
)

# Customer, days ago, items, status, memo. Estimates are good for 30 days.
ESTIMATES = (
    ("Adventure Works Cycles", 86, {"CD-40": 4, "CP-27": 4, "SETUP": 2}, "Closed", "Four desks, became invoice 1011"),
    ("Humongous Insurance", 72, {"SETUP": 4, "TIDY": 6}, "Closed", "Four adjusters, became invoice 1015"),
    ("Ruben Castellano", 38, {"CS-200": 2, "CP-27": 1}, "Rejected", "Too much for now, he just wants a bigger display"),
    ("Humongous Insurance", 27, {"CP-27": 4, "CD-40": 4, "SETUP": 4}, "Closed", "Four more, became invoice 1029"),
    ("Adventure Works Cycles", 13, {"CD-40": 6, "CP-27": 6, "SETUP": 3}, "Accepted", "Waits for more docks"),
    ("Carol Penrose", 8, {"CP-34": 1, "SETUP": 1, "TIDY": 2}, "Accepted", "Said yes on the phone"),
    ("Woodgrove Bank", 5, {"CH-70": 10, "CW-30": 10, "CP-27": 10, "SETUP": 10}, "Pending", "Ten new advisers"),
    ("Fourth Coffee", 2, {"CS-200": 3}, "Pending", "Speakers for three more training rooms"),
)

ADS, FEES, CAR = "Advertising & marketing", "Bank charges & fees", "Car & truck"
INSURANCE, LEGAL, MEALS = "Insurance", "Legal & professional services", "Meals & entertainment"
OFFICE, PAYROLL, RENT = "Office supplies & software", "Payroll expenses", "Rent & lease"
REPAIRS, SHIPPING, UTILITIES = "Repairs & maintenance", "Shipping, freight & delivery", "Utilities"
CATEGORIES = (ADS, FEES, CAR, INSURANCE, LEGAL, MEALS, OFFICE, PAYROLL, RENT, REPAIRS, SHIPPING, UTILITIES)
UNKNOWN = "Uncategorized Expense"
INVENTORY, SALES_TAX = "Inventory", "Sales tax payable"
"""Money that goes out without being an expense: stock costs something once it is sold, and the tax was never ours."""

# Number, days ago, days since it was paid, products that Contoso delivered to the shop
DELIVERIES = (
    ("CO-4471", 121, 92,
     {"CW-30": 14, "CH-70": 14, "CD-40": 8, "CP-27": 8, "CP-34": 2, "CS-200": 4, "CU-65": 20, "CC-02": 40}),
    ("CO-4630", 83, 54, {"CW-30": 8, "CH-70": 12, "CD-40": 7, "CP-27": 6, "CP-34": 2}),
    ("CO-4788", 49, 20, {"CW-30": 4, "CH-70": 8, "CD-40": 4, "CP-27": 4, "CS-200": 4, "CU-65": 20}),
    ("CO-4902", 17, None, {"CW-30": 6, "CH-70": 6, "CP-27": 2, "CP-34": 1}),
)  # fmt: skip
# Number, vendor, days ago, category, amount, days since it was paid, memo
BILLS = (
    ("FU-2190", "First Up Consultants", 62, LEGAL, 450.00, 20, "Bookkeeping help for the first quarter"),
    ("CM-70290", "Consolidated Messenger", 41, SHIPPING, 138.20, 27, "Nine parcels"),
    ("SV-1150", "Southridge Video", 33, ADS, 380.00, None, "Photos of three finished home offices"),
    ("GD-3142", "Graphic Design Institute", 26, ADS, 312.00, None, "Window print for the Room Bar 2 evening"),
    ("BF-0907", "Best For You Organics", 9, MEALS, 160.00, None, "Snacks for the Room Bar 2 evening, deposit"),
)
# Day of the month, payee, category, amount, memo
MONTHLY = (
    (1, "Contoso", RENT, 950.00, "Shop floor at headquarters"),
    (5, "Humongous Insurance", INSURANCE, 64.50, "Shop insurance"),
    (9, "Proseware", OFFICE, 49.00, "Booking calendar and cash register"),
    (12, "The Phone Company", UTILITIES, 89.90, "Internet and shop phone"),
    (28, "Payroll", PAYROLL, 1_420.00, "Part-time helper"),
)
# Days ago, payee, category, amount, entered by, memo
EXPENSES = (
    (119, "Office supply store", OFFICE, 142.35, SEAT, "Shelf labels, tape, two extension cords"),
    (113, "Graphic Design Institute", ADS, 268.00, SEAT, "500 opening flyers"),
    (94, "Consolidated Messenger", SHIPPING, 41.20, "Lynne Robbins", "Webcams to Austin"),
    (87, "Consolidated Messenger", SHIPPING, 52.75, "Lynne Robbins", "Speakers to Vancouver"),
    (84, "Parking garage", CAR, 24.00, SEAT, "Setup at Hannah Whitlock's"),
    (79, "Best For You Organics", MEALS, 58.60, SEAT, "Coffee and fruit for the first workshop"),
    (68, "Hardware store", REPAIRS, 36.75, SEAT, "Drill bits and wall plugs"),
    (53, "Consolidated Messenger", SHIPPING, 48.90, "Lynne Robbins", "Kits to Vancouver"),
    (46, "Graphic Design Institute", ADS, 190.00, SEAT, "Ad in the neighborhood paper"),
    (38, "Office supply store", OFFICE, 63.10, "Christie Cline", "Printer paper and toner"),
    (30, "Hardware store", REPAIRS, 88.40, SEAT, "New lamp for the demo desk"),
    (19, "Parking garage", CAR, 32.00, SEAT, "Setup at Humongous Insurance's adjusters"),
    (11, "Consolidated Messenger", SHIPPING, 22.40, "Lynne Robbins", "Chargers to Vancouver"),
)
# Days ago, what the bank wrote, amount, payee, category if there is a suggestion (or the invoice that fits), status
BANK = (
    (19, "PARKING 3RD AVE GARAGE", 32.00, "Parking garage", CAR, "Posted"),
    (11, "CONSOLIDATED MSGR 70402 MEMPHIS", 22.40, "Consolidated Messenger", SHIPPING, "Posted"),
    (10, "PROSEWARE SUBSCRIPTION LONDON", 49.00, "Proseware", "Charged twice, they send it back", "Excluded"),
    (8, "ELECTRONICS REPAIR CTR 22", 95.00, "Repair center", UNKNOWN, "Pending"),
    (6, "DEPOSIT H WHITLOCK", None, "Hannah Whitlock", "1028", "Pending"),
    (5, "OFFICE SUPPLY 88120 SEATTLE", 52.19, "Office supply store", OFFICE, "Pending"),
    (4, "WOODGROVE BANK SERVICE FEE", 18.00, "Woodgrove Bank", FEES, "Pending"),
    (4, "GRAPHIC DESIGN INST BERLIN", 86.50, "Graphic Design Institute", ADS, "Pending"),
    (3, "BEST4YOU ORGANICS SEATTLE", 36.40, "Best For You Organics", MEALS, "Pending"),
    (2, "HARDWARE STORE 0114 SEATTLE", 47.82, "Hardware store", UNKNOWN, "Pending"),
    (2, "DEPOSIT BELLOWS COLLEGE AP", None, "Bellows College", "1019", "Pending"),
    (1, "CONSOLIDATED MSGR 70447 MEMPHIS", 64.35, "Consolidated Messenger", SHIPPING, "Pending"),
    (1, "PARKING 3RD AVE GARAGE", 18.00, "Parking garage", CAR, "Pending"),
)


def _status(db: Db, t: Record) -> str:
    """How an invoice or a bill stands today."""
    if not t["Balance"]:
        return "Paid"
    if t["DueDate"] < db.today.isoformat():
        return "Overdue"
    return "Partially paid" if t["Balance"] < t["TotalAmt"] else "Open"


def _refresh(db: Db) -> None:
    """Brings the status on the screens up to date. Without any change, an invoice becomes overdue overnight."""
    for table in ("invoices", "bills"):
        for t in db.rows(table):
            db.change(table, t["DocNumber"], Status=_status(db, t))


def _sale(db: Db, customer: Record, items: dict[str, float]) -> Record:
    """The lines of an invoice or estimate at list price, with sales tax and total."""
    lines = []
    for name, quantity in items.items():
        item = db.need("items", name, "Name", noun="product or service")
        service, whole = item["Type"] == "Service", float(quantity).is_integer()
        if quantity <= 0 or not (service or whole):
            raise refuse(f"{item['Name']} needs a {'quantity' if service else 'whole number'} above zero.")
        quantity = int(quantity) if whole else quantity
        amount = round(quantity * item["UnitPrice"], 2)
        lines.append({**pick(item, "Sku", "Name"), "Qty": quantity, "UnitPrice": item["UnitPrice"], "Amount": amount})
    subtotal = round(sum(line["Amount"] for line in lines), 2)
    # The tiny extra makes half a cent count as a whole one, as on a real invoice.
    tax = round(subtotal * TAX_RATE / 100 + 1e-9, 2) if customer["Taxable"] else 0.0
    return {"Line": lines, "SubTotal": subtotal, "TotalTax": tax, "TotalAmt": round(subtotal + tax, 2)}


def _invoice(db: Db, customer: Record, sale: Record, day: int, delivery: str, memo: str) -> Record:
    """Adds an invoice, so many days from the start, and takes its products out of stock."""
    for line in sale["Line"]:
        left = db.get("items", line["Sku"])["QtyOnHand"]
        db.change("items", line["Sku"], QtyOnHand=None if left is None else left - line["Qty"])
    events = {"Not sent": [], "Sent": ["Sent"], "Viewed": ["Sent", "Viewed"]}[delivery]
    number = db.next_number("invoices", 1001)
    record = {
        "DocNumber": str(number),
        "Customer": customer["DisplayName"],
        "TxnDate": db.day(day),
        "DueDate": db.day(day + customer["TermDays"]),
        **sale,
        "Balance": sale["TotalAmt"],
        "Status": "Open",
        "Delivery": delivery,
        "Activity": [{"Date": db.day(day + n), "Event": event} for n, event in enumerate(events)],
        "Memo": memo,
    }
    db.add("invoices", number, record)
    _refresh(db)
    return db.get("invoices", number)


def _estimate(db: Db, customer: Record, items: dict[str, float], day: int, status: str, by: str, memo: str) -> Record:
    """Adds an estimate that is good for 30 days."""
    number = db.next_number("estimates", 2001)
    dates = {"TxnDate": db.day(day), "ExpirationDate": db.day(day + 30)}
    record = {"DocNumber": str(number), "Customer": customer["DisplayName"], **dates, **_sale(db, customer, items)}
    return db.add("estimates", number, record | {"Status": status, "PreparedBy": by, "Memo": memo})


def _receive(db: Db, invoice: Record, amount: float, method: str, day: str) -> Record:
    """Records a payment. When the same money waits in the bank feed, that is matched at once."""
    number, left = invoice["DocNumber"], round(invoice["Balance"] - amount, 2)
    for t in db.rows("bank_transactions", Status="Pending", Invoice=number, Received=amount):
        db.change("bank_transactions", t["Id"], Status="Posted", Category=f"Payment for invoice {number}")
    db.change("invoices", number, Balance=left)
    _refresh(db)
    key = db.next_number("payments", 501)
    payment = {"Id": str(key), "Invoice": number, "Customer": invoice["Customer"], "TxnDate": day}
    return db.add("payments", key, payment | {"TotalAmt": amount, "PaymentMethod": method})


def _spend(db: Db, day: str, payee: str, category: str, amount: float, by: str, memo: str) -> Record:
    """Records an expense. When the same charge waits in the bank feed, that is matched at once."""
    _refresh(db)
    same = [t for t in db.rows("bank_transactions", Status="Pending", Spent=amount) if t["Payee"] == payee]
    for t in same[:1]:
        db.change("bank_transactions", t["Id"], Status="Posted", Category=category)
    key = db.next_number("expenses", 301)
    expense = {"Id": str(key), "TxnDate": day, "Payee": payee, "Category": category, "TotalAmt": amount}
    return db.add("expenses", key, expense | {"EnteredBy": by, "Memo": memo})


def _moves(db: Db) -> list[tuple[str, float]]:
    """Everything that went into or out of the bank account, as far as it is in the books."""
    company = db.rows("company")[0]
    return [
        (company["OpenedOn"], company["StartMoney"]),
        *((p["TxnDate"], p["TotalAmt"]) for p in db.rows("payments")),
        *((e["TxnDate"], -e["TotalAmt"]) for e in db.rows("expenses")),
        *((b["PaidOn"], -b["TotalAmt"]) for b in db.rows("bills") if b["PaidOn"]),
    ]


def _balance(db: Db) -> float:
    return round(sum(amount for _, amount in _moves(db)), 2)


def _returns(db: Db) -> list[Record]:
    """A sales tax return for every month with sales. Each one is due on the 25th of the next month."""
    paid, returns = [e["Memo"] for e in db.rows("expenses", Category=SALES_TAX)], {}
    for invoice in db.rows("invoices"):
        first = date.fromisoformat(invoice["TxnDate"]).replace(day=1)
        due = (first + timedelta(days=32)).replace(day=25).isoformat()
        new = {"Period": f"{first:%b %Y}", "GrossSales": 0, "TaxableSales": 0, "TaxAmount": 0, "DueDate": due}
        month = returns.setdefault(first, new)
        sales = {"GrossSales": invoice["SubTotal"], "TaxableSales": invoice["SubTotal"] if invoice["TotalTax"] else 0}
        for name, amount in (sales | {"TaxAmount": invoice["TotalTax"]}).items():
            month[name] = round(month[name] + amount, 2)
    for first, month in returns.items():
        late, over = month["DueDate"] < db.today.isoformat(), first < db.today.replace(day=1)
        open_status = "Overdue" if late else "Due" if over else "Still collecting"
        month["Status"] = "Paid" if f"Sales tax for {month['Period']}" in paid else open_status
    return list(returns.values())


@system.seed
def seed(db: Db) -> None:
    company = {"CompanyName": SHOP, "City": "Seattle", "PrimaryAdmin": SEAT, "OpenedOn": db.day(-OPENED)}
    company |= {"StartMoney": START_MONEY, "BankAccount": "Woodgrove Checking (4417)"}
    db.fill("company", [company], key="CompanyName")
    prices = {p.code: p for p in world.PRODUCTS}
    items = [(sku, prices[sku].name, "Inventory", prices[sku].price, reorder) for sku, reorder in REORDER.items()]
    items += [(sku, name, "Service", price, None) for sku, name, price in SERVICES]
    fields = ("Sku", "Name", "Type", "UnitPrice", "ReorderPoint")
    items = [dict(zip(fields, item, strict=True)) for item in items]
    for item in items:
        bought = sum(products.get(item["Sku"], 0) for *_, products in DELIVERIES)
        stocked = {"PurchaseCost": round(item["UnitPrice"] * 0.55, 2), "QtyOnHand": bought}
        item |= stocked if item["Type"] == "Inventory" else {"PurchaseCost": 0, "QtyOnHand": None}
        if item["Sku"] == "CD-40":
            next_one = date.fromisoformat(db.workday(world.DOCK_DELIVERY))
            item["Note"] = f"Contoso has hardly any left. The next delivery comes on {next_one:%B} {next_one.day}."
    db.fill("items", items, key="Sku")
    customers = []
    for name, contact, days, taxed, notes in CUSTOMERS:
        email = world.email_at(name, contact) if contact else world.email_at("Mail", name)
        about = {"DisplayName": name, "Contact": contact or name, "PrimaryEmailAddr": email, "TermDays": days}
        customers.append(about | {"Taxable": taxed, "Notes": notes})
    db.fill("customers", customers, key="DisplayName")
    for table in ("invoices", "payments", "estimates", "bills", "expenses", "bank_transactions"):
        db.fill(table, [], key="")

    for name, ago, wanted, paid, delivery, memo in INVOICES:
        customer = db.get("customers", name)
        invoice = _invoice(db, customer, _sale(db, customer, wanted), -ago, delivery, memo)
        if paid:
            when, amount = paid if isinstance(paid, tuple) else (paid, invoice["TotalAmt"])
            method = "Check" if name == "Dorothy Quill" else "Bank transfer" if customer["TermDays"] == 30 else "Card"
            _receive(db, invoice, amount, method, db.day(-when))
    for name, ago, wanted, status, memo in ESTIMATES:
        _estimate(db, db.get("customers", name), wanted, -ago, status, SEAT, memo)

    def cost(products: dict[str, int]) -> float:
        return round(sum(db.get("items", sku)["PurchaseCost"] * n for sku, n in products.items()), 2)

    stock = [(d[0], "Contoso", d[1], INVENTORY, cost(d[3]), d[2], f"{sum(d[3].values())} products") for d in DELIVERIES]
    terms = {s.name: s.terms for s in world.SUPPLIERS}
    for number, vendor, ago, category, amount, paid, memo in (*stock, *BILLS):
        dates = {"TxnDate": db.day(-ago), "DueDate": db.day(terms.get(vendor, 30) - ago)}
        money = {"TotalAmt": amount, "Balance": 0 if paid else amount, "PaidOn": db.day(-paid) if paid else None}
        bill = {"DocNumber": number, "Vendor": vendor, **dates, "Category": category, **money, "Memo": memo}
        db.add("bills", number, bill)

    opened, spent = db.start - timedelta(days=OPENED), [(db.day(-ago), *rest) for ago, *rest in EXPENSES]
    month = opened.replace(day=1)
    while month <= db.start:
        for day, payee, category, amount, memo in MONTHLY:
            if opened <= month.replace(day=day) <= db.start:
                spent.append((month.replace(day=day).isoformat(), payee, category, amount, SEAT, memo))
        month = (month + timedelta(days=32)).replace(day=1)
    for r in _returns(db):
        if r["DueDate"] < db.start.isoformat():
            when = (date.fromisoformat(r["DueDate"]) - timedelta(days=3)).isoformat()
            memo = f"Sales tax for {r['Period']}"
            spent.append((when, "State Department of Revenue", SALES_TAX, r["TaxAmount"], SEAT, memo))
    for expense in sorted(spent):
        _spend(db, *expense)

    for key, (ago, text, amount, payee, fits, status) in enumerate(BANK, 701):
        about = {"Id": str(key), "TxnDate": db.day(-ago), "Description": text, "Payee": payee, "Status": status}
        if invoice := db.get("invoices", fits):
            about |= {"Received": invoice["Balance"], "Invoice": fits, "Category": f"Match with invoice {fits}"}
        else:
            about |= {"Spent": amount, "Category": fits}
        db.add("bank_transactions", key, about)
    waiting = sum(t.get("Received", 0) - t.get("Spent", 0) for t in db.rows("bank_transactions", Status="Pending"))
    db.change("company", SHOP, BankBalance=round(_balance(db) + waiting, 2))


# ---- What the tools share --------------------------------------------------------------------------------------------


def _sum(rows: list[Record], field: str = "TotalAmt") -> float:
    return round(sum(r[field] for r in rows), 2)


def _shown(db: Db, t: Record) -> Record:
    """An invoice or a bill in a list, as it stands today."""
    late = (db.today - date.fromisoformat(t["DueDate"])).days if t["Balance"] else 0
    shown = without(t, "Line", "SubTotal", "TotalTax", "Activity") | {"Status": _status(db, t)}
    return shown | ({"DaysOverdue": late} if late > 0 else {"DueInDays": -late} if t["Balance"] else {})


def _one(db: Db, rows: list[Record], key: str, what: str, *fields: str, noun: str) -> Record:
    """Looks among some records only, for example the open invoices, so that a name is enough."""
    return Db({"some": {r[key]: r for r in rows}}, db.start, db.today, db.me).need("some", what, *fields, noun=noun)


def _open_invoice(db: Db, what: str) -> Record:
    """An invoice by number, or the open one of a customer."""
    unpaid = [i for i in db.rows("invoices") if i["Balance"]]
    found = db.get("invoices", what.strip().lstrip("#")) or _one(
        db, unpaid, "DocNumber", what, "Customer", noun="open invoice"
    )
    if not found["Balance"]:
        raise refuse(f"Invoice {found['DocNumber']} for {found['Customer']} is paid in full. Nothing is open on it.")
    return found


def _days(db: Db, start: str, end: str) -> tuple[date, date]:
    """The first and last day that somebody asked for. Without them, the last full month."""
    last = db.today.replace(day=1) - timedelta(days=1)
    try:
        until = date.fromisoformat(end) if end else db.today if start else last
        since = date.fromisoformat(start) if start else until.replace(day=1)
    except ValueError:
        raise refuse(f"Dates look like {db.today.isoformat()}.") from None
    return since, until


def _profit(db: Db, since: date, until: date) -> Record:
    """Profit and loss. A sale counts on the day of its invoice, a cost on the day of its bill."""

    def within(t: Record) -> bool:
        return since.isoformat() <= t["TxnDate"] <= until.isoformat()

    income, cost, spent = {"Sales of Product Income": 0, "Services": 0}, 0, dict.fromkeys(CATEGORIES, 0)
    for line in (line for invoice in db.rows("invoices") if within(invoice) for line in invoice["Line"]):
        item = db.get("items", line["Sku"])
        income["Services" if item["Type"] == "Service" else "Sales of Product Income"] += line["Amount"]
        cost += line["Qty"] * item["PurchaseCost"]
    for t in (*db.rows("expenses"), *db.rows("bills")):
        if within(t) and t["Category"] in spent:
            spent[t["Category"]] += t["TotalAmt"]
    income = {name: round(amount, 2) for name, amount in income.items()}
    spent = {name: round(amount, 2) for name, amount in sorted(spent.items(), key=lambda s: -s[1]) if amount}
    total, costs = round(sum(income.values()), 2), round(sum(spent.values()), 2)
    gross = round(total - cost, 2)
    result = {"Income": income, "TotalIncome": total, "CostOfGoodsSold": round(cost, 2), "GrossProfit": gross}
    return result | {"Expenses": spent, "TotalExpenses": costs, "NetIncome": round(gross - costs, 2)}


# ---- Tools -----------------------------------------------------------------------------------------------------------


@system.read("Business overview")
def get_business_overview(db: Db) -> Record:
    """Get the shop at a glance: money in the bank, last month's profit, what customers owe, and a to-do list with
    overdue invoices, bills, bank transactions to sort, stock and sales tax. Use this for "how are we doing?" and "what
    should I do?"."""
    company, since, until = db.rows("company")[0], *_days(db, "", "")
    unpaid = [_shown(db, i) for i in db.rows("invoices") if i["Balance"]]
    late = [i for i in unpaid if i["Status"] == "Overdue"]
    soon = (db.today + timedelta(days=7)).isoformat()
    bills = [b for b in db.rows("bills") if b["Balance"] and b["DueDate"] <= soon]
    tax = [r for r in _returns(db) if r["Status"] in ("Due", "Overdue")]
    low = [i["Name"] for i in db.rows("items") if i["ReorderPoint"] and i["QtyOnHand"] < i["ReorderPoint"]]
    accepted = [e["DocNumber"] for e in db.rows("estimates", Status="Accepted")]
    todo = [
        ("Remind customers, their invoices are overdue", [i["DocNumber"] for i in late], _sum(late, "Balance")),
        ("Sort bank transactions", [t["Payee"] for t in db.rows("bank_transactions", Status="Pending")], None),
        ("Pay bills that are due within a week", [b["DocNumber"] for b in bills], _sum(bills, "Balance")),
        ("Send new invoices", [i["DocNumber"] for i in unpaid if i["Delivery"] == "Not sent"], None),
        ("Turn accepted estimates into invoices", accepted, None),
        ("Order products that run low", low, None),
        ("File and pay sales tax", [r["Period"] for r in tax], _sum(tax, "TaxAmount")),
    ]
    return {
        **pick(company, "CompanyName", "PrimaryAdmin", "BankAccount", "BankBalance"),
        "InQuickBooks": _balance(db),
        "LastMonth": {"Month": f"{since:%b %Y}"} | without(_profit(db, since, until), "Income", "Expenses"),
        "CustomersOwe": _sum(unpaid, "Balance"),
        "ToDo": [
            {"Task": task, "Count": len(which), "Which": which} | ({"Amount": amount} if amount else {})
            for task, which, amount in todo
            if which
        ],
    }


@system.read("Find invoices")
def search_invoices(
    db: Db,
    status: Annotated[
        Literal["All", "Unpaid", "Overdue", "Open", "Partially paid", "Paid", "Viewed", "Not sent"],
        "Only these. Unpaid means everything with a balance, Viewed those that the customer saw but hasn't paid.",
    ] = "All",
    customer: Annotated[str, "Only invoices of this customer."] = "",
    limit: Annotated[int, "How many to return at most."] = 15,
) -> Record:
    """Find invoices by status or customer, the most urgent first, with balance, due date and whether the customer has
    seen them. Also gives how much is open on all of them together."""
    name = db.need("customers", customer, "Contact", noun="customer")["DisplayName"] if customer else ""
    rows = [i | {"Status": _status(db, i)} for i in db.rows("invoices") if name in ("", i["Customer"])]
    if status == "Viewed":
        rows = [i for i in rows if i["Balance"] and "Viewed" in [a["Event"] for a in i["Activity"]]]
    elif status != "All":
        rows = [i for i in rows if status in (i["Status"], i["Delivery"]) or (status == "Unpaid" and i["Balance"])]
    rows.sort(key=lambda i: (not i["Balance"], i["DueDate"]))
    shown = [_shown(db, i) for i in rows[: max(1, limit)]]
    return {"Count": len(rows), "Balance": _sum(rows, "Balance"), "Invoices": shown}


@system.read("Get invoice")
def get_invoice(db: Db, invoice: Annotated[str, "Number of the invoice, for example 1024."]) -> Record:
    """Get one invoice with its lines, sales tax, payments and what happened to it: when it was sent, viewed and
    reminded of."""
    found = db.need("invoices", invoice.lstrip("#"), "Customer", noun="invoice")
    payments = [
        pick(p, "TxnDate", "TotalAmt", "PaymentMethod") for p in db.rows("payments", Invoice=found["DocNumber"])
    ]
    return {"Invoice": found | _shown(db, found), "Payments": payments}


@system.read("Get customer")
def get_customer(db: Db, customer: Annotated[str, "Name of the customer, or of the person there."]) -> Record:
    """Get a customer with contact, notes, open balance, unpaid invoices, estimates and how much they bought so far."""
    found = db.need("customers", customer, "Contact", noun="customer")
    invoices = db.rows("invoices", Customer=found["DisplayName"])
    unpaid = [_shown(db, i) for i in invoices if i["Balance"]]
    estimates = [without(e, "Line", "Customer") for e in db.rows("estimates", Customer=found["DisplayName"])]
    sums = {"Balance": _sum(unpaid, "Balance"), "Overdue": _sum([i for i in unpaid if "DaysOverdue" in i], "Balance")}
    sums |= {"InvoicedSoFar": _sum(invoices), "NumberOfInvoices": len(invoices)}
    return {"Customer": found | sums, "UnpaidInvoices": unpaid, "Estimates": estimates}


@system.read("Find estimates")
def search_estimates(
    db: Db,
    status: Annotated[
        Literal["All", "Pending", "Accepted", "Closed", "Rejected"], "Only estimates with this status."
    ] = "All",
) -> Record:
    """Find estimates, the newest first. Pending ones wait for the customer, accepted ones can become an invoice, and
    closed ones already did."""
    rows = [without(e, "SubTotal", "TotalTax") for e in db.rows("estimates") if status in ("All", e["Status"])]
    for row in rows:
        row["Line"] = {line["Name"]: line["Qty"] for line in row["Line"]}
    return {"Count": len(rows), "TotalAmt": _sum(rows), "Estimates": rows[::-1][:25]}


@system.read("Find bills")
def search_bills(
    db: Db,
    status: Annotated[Literal["Unpaid", "Overdue", "Paid", "All"], "Only these. Unpaid includes overdue."] = "Unpaid",
) -> Record:
    """Find bills from vendors and what is still to pay, the next one due first. Use this for "which bills do I have to
    pay?"."""
    rows = [_shown(db, b) for b in db.rows("bills")]
    rows = [b for b in rows if status in ("All", b["Status"]) or (status == "Unpaid" and b["Balance"])]
    rows.sort(key=lambda b: b["DueDate"])
    return {"Count": len(rows), "Balance": _sum(rows, "Balance"), "Bills": rows[:25]}


@system.read("Find expenses")
def search_purchases(
    db: Db,
    category: Annotated[str, "Only this category, for example Shipping. Leave empty for all."] = "",
    start_date: Annotated[str, "First day, as YYYY-MM-DD. Leave both dates empty for the last full month."] = "",
    end_date: Annotated[str, "Last day, as YYYY-MM-DD."] = "",
) -> Record:
    """Find what the shop spent, added up by category, with the single expenses and bills. Products from Contoso are not
    in here. They are stock, and count as a cost when they are sold."""
    since, until = _days(db, start_date, end_date)
    names = [c for c in CATEGORIES if category.casefold().strip() in c.casefold()]
    rows = [
        {"Type": kind, "Payee": t.get("Payee") or t["Vendor"], **pick(t, "TxnDate", "Category", "TotalAmt", "Memo")}
        for kind, table in (("Expense", "expenses"), ("Bill", "bills"))
        for t in db.rows(table)
        if since.isoformat() <= t["TxnDate"] <= until.isoformat() and t["Category"] in names
    ]
    if not names:
        raise not_found(f"There is no category '{category}'.", CATEGORIES)
    sums = {name: _sum([r for r in rows if r["Category"] == name]) for name in names}
    rows.sort(key=lambda r: r["TxnDate"], reverse=True)
    dates = {"StartDate": since.isoformat(), "EndDate": until.isoformat(), "TotalAmt": _sum(rows)}
    return {**dates, "ByCategory": {name: amount for name, amount in sums.items() if amount}, "Expenses": rows[:25]}


@system.read("Bank transactions")
def search_bank_transactions(
    db: Db,
    status: Annotated[Literal["Pending", "Posted", "Excluded"], "Pending ones still have to be sorted."] = "Pending",
) -> Record:
    """List bank transactions, normally the pending ones that nobody has sorted yet. Each comes with the category or the
    invoice that QuickBooks suggests."""
    company, rows = db.rows("company")[0], db.rows("bank_transactions", Status=status)
    balances = {**pick(company, "BankAccount", "BankBalance"), "InQuickBooks": _balance(db)}
    return {**balances, "Count": len(rows), "Transactions": sorted(rows, key=lambda t: t["TxnDate"], reverse=True)}


@system.read("Profit and loss")
def get_profit_and_loss(
    db: Db,
    start_date: Annotated[str, "First day, as YYYY-MM-DD. Leave both dates empty for the last full month."] = "",
    end_date: Annotated[str, "Last day, as YYYY-MM-DD."] = "",
) -> Record:
    """Get the profit and loss of a period: income, cost of goods sold, expenses by category and what is left, next to
    the period before. Use this for "did we make money?"."""
    since, until = _days(db, start_date, end_date)
    end = since - timedelta(days=1)
    whole_month = since.day == 1 and (until + timedelta(days=1)).day == 1 and since.month == until.month
    start = end.replace(day=1) if whole_month else end - (until - since)
    before = {"StartDate": start.isoformat(), "EndDate": end.isoformat()} | _profit(db, start, end)
    dates = {"StartDate": since.isoformat(), "EndDate": until.isoformat()}
    return dates | _profit(db, since, until) | {"PeriodBefore": without(before, "Income", "Expenses")}


@system.read("Cash flow")
def get_cash_flow(db: Db) -> Record:
    """Get the money that came in and went out in each month since the shop opened, and what to expect in the next 30
    days from open invoices, bills, regular costs and sales tax. Use this for "can we pay our bills?"."""
    months: dict[str, Record] = {}
    balance = 0.0
    for day, amount in sorted(_moves(db)):
        month = months.setdefault(f"{date.fromisoformat(day):%b %Y}", {"MoneyIn": 0, "MoneyOut": 0})
        month["MoneyIn" if amount > 0 else "MoneyOut"] += abs(amount)
        month["EndBalance"] = balance = balance + amount
    rows = [{"Month": name} | {k: round(v, 2) for k, v in month.items()} for name, month in months.items()]
    limit = (db.today + timedelta(days=30)).isoformat()
    taxes = [r for r in _returns(db) if r["Status"] != "Paid" and r["DueDate"] <= limit]
    unpaid = [t for table in ("invoices", "bills") for t in db.rows(table) if t["Balance"] and t["DueDate"] <= limit]
    money_in = _sum([t for t in unpaid if "Customer" in t], "Balance")
    out = {
        "Bills": _sum([t for t in unpaid if "Vendor" in t], "Balance"),
        "RegularCosts": round(sum(m[3] for m in MONTHLY), 2),
        "SalesTax": _sum(taxes, "TaxAmount"),
    }
    left = round(balance + money_in - sum(out.values()), 2)
    ahead = {"BalanceToday": round(balance, 2), "FromCustomers": money_in, **out, "BalanceIn30Days": left}
    return {"Months": rows, "Next30Days": ahead | {"IfNoCustomerPays": round(left - money_in, 2)}}


@system.read("Sales tax")
def get_sales_tax_liability(db: Db) -> Record:
    """Get the sales tax that the shop collected and owes, month by month, with taxable sales, due date and whether it
    is paid. Use this for "how much sales tax do we owe?"."""
    returns = _returns(db)
    owed = [r for r in returns if r["Status"] in ("Due", "Overdue")]
    about = {"Agency": "State Department of Revenue", "Rate": f"Seattle, {TAX_RATE}%"}
    now = next((r for r in returns if r["Status"] == "Still collecting"), None)
    return about | {
        "DueNow": _sum(owed, "TaxAmount"),
        "CollectedThisMonth": now["TaxAmount"] if now else 0,
        "Returns": returns,
    }


@system.read("Products and services")
def search_items(
    db: Db, text: Annotated[str, "Part of the name or the item code. Leave empty for the whole list."] = ""
) -> Record:
    """List products and services with price, cost and how many are in the shop. Use this before you quote or invoice
    something."""
    rows = [i for i in db.rows("items") if text.casefold().strip() in f"{i['Name']} {i['Sku']}".casefold()]
    for i in rows:
        if i["ReorderPoint"] and i["QtyOnHand"] < i["ReorderPoint"]:
            i["RunsLow"] = True
    return {"Count": len(rows), "Items": rows}


@system.write("Create invoice")
def create_invoice(
    db: Db,
    customer: Annotated[str, "Name of the customer. Leave empty when you use an estimate."] = "",
    items: Annotated[
        dict[str, float] | None,
        'Products and services with quantity or hours, for example {"Contoso Webcam": 2, "Home office setup": 1}.',
    ] = None,
    estimate: Annotated[str, "Number of an accepted estimate that becomes this invoice."] = "",
    send: Annotated[bool, "Email it to the customer right away."] = True,
    memo: Annotated[str, "What it is for, in a few words."] = "",
) -> Record:
    """Create an invoice at list prices with sales tax, take the products out of stock and email it to the customer.
    An accepted estimate can be turned into an invoice too."""
    if estimate:
        quote = db.need("estimates", estimate, noun="estimate")
        if quote["Status"] != "Accepted":
            raise refuse(
                f"Estimate {quote['DocNumber']} is {quote['Status'].lower()}. Only accepted ones can be invoiced."
            )
        customer, items = quote["Customer"], {line["Sku"]: line["Qty"] for line in quote["Line"]}
        memo = memo or quote["Memo"]
    who = db.need("customers", customer, "Contact", noun="customer")
    if not items:
        raise refuse("An invoice needs at least one product or service.")
    day = (db.today - db.start).days
    new = _invoice(db, who, _sale(db, who, items), day, "Sent" if send else "Not sent", memo.strip()[:200])
    if estimate:
        db.change("estimates", quote["DocNumber"], Status="Closed", Memo=f"Became invoice {new['DocNumber']}")
    sold = [db.get("items", line["Sku"]) for line in new["Line"]]
    short = [pick(item, "Name", "QtyOnHand", "Note") for item in sold if (item["QtyOnHand"] or 0) < 0]
    done = f"sent to {who['PrimaryEmailAddr']}" if send else "saved, but not sent"
    message = f"Invoice {new['DocNumber']} for {who['DisplayName']} over {new['TotalAmt']:,.2f} dollars is {done}."
    return {"message": message, "Invoice": without(new, "Activity")} | ({"NotEnoughInStock": short} if short else {})


@system.write("Record payment")
def create_payment(
    db: Db,
    invoice: Annotated[str, "Number of the invoice, or the customer if they have just one open."],
    amount: Annotated[float | None, "How much was paid. Leave empty for the whole balance."] = None,
    payment_method: Annotated[str, "Cash, Check, Card or Bank transfer."] = "Card",
) -> Record:
    """Record that a customer paid an invoice, in full or in part. Money that already waits in the bank feed is matched
    to it. A paid invoice takes no more payments."""
    found = _open_invoice(db, invoice)
    paid = found["Balance"] if amount is None else round(amount, 2)
    if not 0 < paid <= found["Balance"]:
        raise refuse(f"Only {found['Balance']:,.2f} dollars are open on invoice {found['DocNumber']}.")
    _receive(db, found, paid, payment_method, db.today.isoformat())
    left = db.get("invoices", found["DocNumber"])["Balance"]
    rest = f"{left:,.2f} dollars are still open" if left else "It is paid in full"
    message = f"Recorded {paid:,.2f} dollars from {found['Customer']} for invoice {found['DocNumber']}. {rest}."
    return {"message": message, "Invoice": _shown(db, db.get("invoices", found["DocNumber"]))}


@system.write("Send invoice or reminder")
def send_invoice(
    db: Db,
    invoice: Annotated[str, "Number of the invoice, or the customer if they have just one open."],
    message: Annotated[str, "What to write. Leave empty for a short and friendly text."] = "",
) -> Record:
    """Email an unpaid invoice to the customer. The first email brings the invoice, every later one is a friendly
    reminder, at most one a day. An email can't be taken back."""
    found = _open_invoice(db, invoice)
    who, number = db.get("customers", found["Customer"]), found["DocNumber"]
    due = date.fromisoformat(found["DueDate"])
    when, amount = f"{due:%B} {due.day}", f"{found['Balance']:,.2f} dollars"
    if found["Delivery"] == "Not sent":
        event, subject = "Sent", f"Invoice {number} from {SHOP}"
        text = f"here is invoice {number} over {amount}. Please pay it by {when}. Thank you!"
    else:
        event, subject = "Reminder sent", f"Reminder: invoice {number} from {SHOP}"
        text = f"a quick reminder of invoice {number}, due on {when}. {amount} are still open. Thank you!"
    news = {"Date": db.today.isoformat(), "Event": event}
    if news in found["Activity"]:
        raise refuse(f"{who['Contact']} got a reminder of invoice {number} today. Give them a little time.")
    changed = db.change("invoices", number, Activity=[*found["Activity"], news], Delivery=event)
    _refresh(db)
    email = {"To": who["PrimaryEmailAddr"], "Subject": subject}
    email["Message"] = message.strip() or f"Hello {who['Contact'].split()[0]}, {text}"
    return {"message": f"Emailed {who['Contact']}: {subject}.", "Email": email, "Invoice": _shown(db, changed)}


def _category(name: str) -> str:
    """The category that somebody means, even if they give only a part of its name."""
    found = [c for c in CATEGORIES if name.strip().casefold() in c.casefold()]
    if not name.strip() or len(found) != 1:
        what = f"'{name}' isn't clear" if name.strip() else "QuickBooks has no suggestion for this one"
        raise not_found(f"{what}. Say which category it belongs to.", found or CATEGORIES)
    return found[0]


@system.write("Sort bank transaction")
def categorize_bank_transaction(
    db: Db,
    transaction: Annotated[str, "Who was paid or who paid, the text from the bank, or the ID."],
    category: Annotated[str, "Category for the money spent. Leave empty to take what QuickBooks suggests."] = "",
    memo: Annotated[str, "What it was for."] = "",
) -> Record:
    """Post a pending bank transaction: money spent becomes an expense in a category, and money from a customer is
    matched to their invoice as a payment."""
    pending = db.rows("bank_transactions", Status="Pending")
    found = _one(db, pending, "Id", transaction, "Payee", "Description", noun="pending bank transaction")
    if number := found.get("Invoice"):
        invoice = _open_invoice(db, number)
        _receive(db, invoice, min(found["Received"], invoice["Balance"]), "Bank transfer", found["TxnDate"])
        result = f"Matched {found['Received']:,.2f} dollars from {found['Payee']} to invoice {number}."
    else:
        chosen = _category(category or found["Category"].replace(UNKNOWN, ""))
        _spend(db, found["TxnDate"], found["Payee"], chosen, found["Spent"], db.me.name, memo or found["Description"])
        result = f"Posted {found['Spent']:,.2f} dollars at {found['Payee']} to {chosen}."
    left = len(db.rows("bank_transactions", Status="Pending"))
    return {"message": f"{result} {left} are left to sort.", "Transaction": db.get("bank_transactions", found["Id"])}


@system.write("Add expense")
def create_purchase(
    db: Db,
    payee: Annotated[str, "Who was paid."],
    amount: Annotated[float, "How much, with tax."],
    category: Annotated[str, "Category, for example Advertising or Office supplies."],
    memo: Annotated[str, "What it was for."] = "",
    purchase_date: Annotated[str, "When it was paid, as YYYY-MM-DD. Leave empty for today."] = "",
) -> Record:
    """Add an expense that is already paid, for example from a receipt. If the same charge waits in the bank feed, it is
    matched and doesn't count twice."""
    if amount <= 0 or not payee.strip():
        raise refuse("An expense needs a payee and an amount above zero.")
    chosen, day = _category(category), _days(db, purchase_date or db.today.isoformat(), "")[0]
    if day > db.today:
        raise refuse("That day is still to come. A bill that is paid later is not an expense yet.")
    waiting = len(db.rows("bank_transactions", Status="Pending"))
    new = _spend(db, day.isoformat(), payee.strip(), chosen, round(amount, 2), db.me.name, memo.strip()[:200])
    matched = " It matches a bank transaction." if len(db.rows("bank_transactions", Status="Pending")) < waiting else ""
    return {"message": f"Added {new['TotalAmt']:,.2f} dollars to {chosen}.{matched}", "Expense": new}


@system.write("Create estimate")
def create_estimate(
    db: Db,
    customer: Annotated[str, "Name of the customer."],
    items: Annotated[
        dict[str, float], 'Products and services with quantity or hours, for example {"Contoso Webcam": 2}.'
    ],
    memo: Annotated[str, "What it is for, in a few words."] = "",
) -> Record:
    """Write an estimate at list prices with sales tax. It is good for 30 days and waits for the customer as pending.
    Nothing leaves the stock yet."""
    who = db.need("customers", customer, "Contact", noun="customer")
    if not items:
        raise refuse("An estimate needs at least one product or service.")
    day = (db.today - db.start).days
    new = _estimate(db, who, items, day, "Pending", db.me.name, memo.strip()[:200])
    message = f"Estimate {new['DocNumber']} for {who['DisplayName']} over {new['TotalAmt']:,.2f} dollars is ready."
    return {"message": message, "Estimate": new}
