"""Shopify, as a demo: Contoso's web shop with its orders, products, stock, customers and discounts."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Annotated

from .. import world
from ..kit import Answer, Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT

LOCATIONS = ("Seattle distribution center", "Louisville plant", "Munich office", "Singapore office")
SEATTLE, LOUISVILLE, MUNICH, _ = LOCATIONS

system = System(
    id="shopify",
    product="Shopify",
    vendor="Shopify Inc.",
    area="Commerce and logistics",
    segment="both",
    about="Run the web shop: see what sells, ship and refund orders, and keep products, stock and discounts current.",
    terms=(
        "Orders are called by their number, such as #1163. Stock at a location is on hand. The part that open orders "
        "need is committed, and the rest is available. Available goes below zero when more is sold than there is. "
        "Incoming stock is on its way. All amounts are in US dollars."
    ),
    screens=(
        Screen(
            "Orders",
            "orders",
            (
                Column("Order", "name"),
                Column("Date", "createdAt", "date"),
                Column("Customer", "customer", under="company"),
                Column("Total", "totalPrice", "money"),
                Column("Payment status", "displayFinancialStatus", "status"),
                Column("Fulfillment status", "displayFulfillmentStatus", "status"),
                Column("Items", "items", under="tags"),
            ),
            sort="-name",
        ),
        Screen(
            "Drafts",
            "draft_orders",
            (
                Column("Draft order", "name"),
                Column("Date", "createdAt", "date"),
                Column("Customer", "customer", under="company"),
                Column("Status", "status", "status"),
                Column("Total", "totalPrice", "money"),
                Column("Items", "items", under="note"),
            ),
            sort="-name",
        ),
        Screen(
            "Products",
            "products",
            (
                Column("Product", "title", under="variant"),
                Column("Status", "status", "status"),
                Column("SKU", "sku"),
                Column("Price", "price", "money"),
                Column("Available", "available", "number"),
                Column("Type", "productType"),
            ),
            sort="title",
        ),
        Screen(
            "Inventory",
            "inventory",
            (
                Column("Product", "name", under="sku"),
                Column("Unavailable", "unavailable", "number"),
                Column("Committed", "committed", "number"),
                Column("Available", "available", "number"),
                Column("On hand", "onHand", "number"),
                Column("Incoming", "incoming", "number"),
            ),
            group="location",
            order=LOCATIONS,
        ),
        Screen(
            "Discounts",
            "discounts",
            (
                Column("Title", "title", under="summary"),
                Column("Status", "status", "status"),
                Column("Used", "asyncUsageCount", "number"),
                Column("Starts", "startsAt", "date"),
                Column("Ends", "endsAt", "date"),
            ),
        ),
    ),
    asks=(
        Ask("What needs my attention in the web shop today?", "get_store_overview"),
        Ask(
            "Which orders can't ship because of the Desk Dock?",
            "get_orders",
            {"product": "Desk Dock", "can_ship": "no"},
        ),
        Ask(
            "Send Fourth Coffee their order. The tracking number is CM4471093218.",
            "fulfill_order",
            {"order": "#1163", "tracking_number": "CM4471093218"},
        ),
        Ask("How were sales over the last 30 days, by product?", "get_sales_report", {"group_by": "product"}),
        Ask("Is the offer for the headset working?", "get_discounts", {"search_text": "QUIET20"}),
        Ask(
            "Refund Fabrikam the display with the dead pixels.",
            "create_refund",
            {"order": "#1159", "item": "Curved Display 34", "restock": False, "reason": "A row of dead pixels"},
        ),
        Ask("Is Room Bar 2 ready to go on sale?", "get_product", {"product": "Room Bar 2"}),
        Ask(
            "Create a code for 15 percent off the webcam for the next two weeks.",
            "create_discount_code",
            lambda db: {
                "code": "WEBCAM15",
                "percentage": 15,
                "product": "Webcam",
                "ends_at": (db.today + timedelta(days=14)).isoformat(),
            },
        ),
        Ask("What do people leave behind at checkout?", "get_abandoned_checkouts"),
        Ask("Who are our best customers?", "get_customers", {"sort_by": "amountSpent", "limit": 5}),
    ),
    skill=Skill(
        name="web-shop",
        description=(
            "Use when the user asks about the Shopify web shop: orders and what can ship, stock, products "
            "and prices, customers, discounts, returns, refunds, abandoned checkouts, draft orders or sales numbers."
        ),
        body="""Help the person run the web shop.

## Find out

- "What needs my attention?": call `get_store_overview`. Start with the questions from colleagues, then the orders that
  can't ship.
- "Can it ship?": call `get_orders` for those that can or can't, or `get_order` for one. Say what is missing and when
  it comes in.
- "How much is left?": call `get_product`. Keep on hand and available apart. When available is below zero, say how many
  are sold that aren't there.
- "How is it going?": call `get_sales_report`. Net sales is the number that people mean by sales.
- `get_customers`, `get_discounts`, `get_returns`, `get_draft_orders` and `get_abandoned_checkouts` cover the rest.

## Change something

1. Look up the order or product first. Orders go by their number.
2. Say what will change, with the amount or the count, and wait for the person to agree.
3. Call `fulfill_order`, `create_refund`, `update_order`, `update_product`, `adjust_inventory`, `create_discount_code`
   or `create_draft_order`.
4. If the shop says no, give the reason and offer what would work, such as another location or a part of the order.

A refund can't be taken back, and the customer gets an email. Repeat the amount before you send it. Ask for the tracking
number if the person didn't give one. Never make one up.

## How to answer

- Lead with the answer and the number behind it.
- List at most seven orders, each with its number, customer, what they wait for and since when.
- Amounts are in US dollars.""",
    ),
    tones={
        "Paid": "ok",
        "Payment pending": "warn",
        "Partially refunded": "info",
        "Refunded": "calm",
        "Fulfilled": "ok",
        "Unfulfilled": "warn",
        "Partially fulfilled": "warn",
        "On hold": "stop",
        "Not required": "calm",
        "Active": "ok",
        "Draft": "info",
        "Archived": "calm",
        "Scheduled": "info",
        "Expired": "calm",
        "Open": "info",
        "Invoice sent": "warn",
        "Completed": "ok",
    },
)

FREE_SHIPPING_FROM, SHIPPING = 100, 9.90
NEW_BAR = world.Product("CS-502", "Contoso Room Bar 2", "Meeting rooms", 1399.00, 0, 0)
CARRIER = "Consolidated Messenger"

# Product, end of the SKU, option, and what is on the shelf at each location. None: the location doesn't stock it.
VARIANTS = (
    ("CS-200", "BK", "Black", 70, 172, 20, None), ("CS-200", "WH", "White", 42, 96, 12, None),
    ("CS-500", "", "", 25, 49, 12, None), ("CE-21", "", "", None, 118, 36, None),
    ("CH-70", "BK", "Black", 410, None, 96, 58), ("CH-70", "WH", "White", 312, None, 74, 40),
    ("CH-70", "SD", "Sand", 183, None, 44, 23), ("CW-30", "", "", 655, None, 88, 162),
    ("CD-40", "", "", 38, None, 0, None), ("CP-27", "", "", 221, None, 46, None),
    ("CP-34", "", "", 61, None, None, None), ("CN-10", "", "", None, 1774, 0, 536),
    ("CA-12", "", "", 0, None, 0, None), ("CC-02", "", "", 4912, None, 568, None),
    ("CU-65", "US", "US plug", 2806, None, None, None), ("CU-65", "EU", "EU plug", None, None, 214, None),
    ("CU-65", "UK", "UK plug", None, None, 130, None), ("CS-502", "", "Bar only", 0, None, None, None),
    ("CS-502", "SP", "With two speakers", 0, None, None, None),
)  # fmt: skip
UNAVAILABLE = {("CW-30", SEATTLE): 12, ("CP-34", SEATTLE): 2, ("CH-70-WH", MUNICH): 5}
INCOMING = {("CD-40", SEATTLE): (600, world.DOCK_DELIVERY)}

# Name, company, place, then how many orders they placed before these and what they spent on them.
CUSTOMERS = (
    ("Yara Costa", "Fourth Coffee", "Vancouver, BC", 6, 4180.40),
    ("Ruth Ellison", "Bellows College", "Boston, MA", 3, 9942.00),
    ("Theo Marsh", "Adventure Works Cycles", "Denver, CO", 4, 3310.75),
    ("Ben Tran", "Tailspin Toys", "Austin, TX", 5, 2204.10),
    ("Matthias Gruber", "Alpine Ski House", "Innsbruck, Austria", 1, 1498.80),
    ("Margie Doyle", "Margie's Travel", "Dublin, Ireland", 7, 1873.25),
    ("Noemi Frei", "Lucerne Publishing", "Lucerne, Switzerland", 2, 3027.00),
    ("Greta Lindqvist", "Fabrikam", "Chicago, IL", 9, 14386.90),
    ("Anouk Visser", "Wide World Importers", "Rotterdam, Netherlands", 2, 905.60),
    ("Dana Whitfield", "Northwind Traders", "Leeds, United Kingdom", 3, 2118.30),
    ("Hannah Pryce", "", "Portland, OR", 1, 119.00), ("Jonas Wessel", "", "Hamburg, Germany", 2, 464.10),
    ("Leah Fontaine", "", "San Diego, CA", 0, 0), ("Derek Colby", "", "Chicago, IL", 4, 688.25),
    ("Tobias Kern", "", "Stuttgart, Germany", 0, 0), ("Aisha Karimi", "", "Seattle, WA", 0, 0),
    ("Victor Almada", "", "Austin, TX", 2, 541.20), ("Maja Lindgren", "", "Minneapolis, MN", 1, 60.90),
    ("Simone Hale", "", "Brooklyn, NY", 3, 912.40), ("Elena Varga", "", "Boston, MA", 0, 0),
    ("Noah Kimball", "", "Denver, CO", 1, 205.65), ("Marta Kowalczyk", "", "Leeds, United Kingdom", 1, 142.80),
    ("Julian Sandoval", "", "San Jose, CA", 2, 377.30), ("Chloe Barrow", "", "Manchester, United Kingdom", 1, 54.00),
    ("Owen Tillman", "", "Louisville, KY", 0, 0), ("Renee Duval", "", "Toronto, ON", 1, 128.80),
    ("Caleb Norwood", "", "Spokane, WA", 0, 0), ("Ingrid Solheim", "", "Duluth, MN", 1, 79.00),
    ("Farid Nazari", "", "Houston, TX", 2, 298.70), ("Beth Langley", "", "Eugene, OR", 5, 1306.00),
    ("Paolo Bertani", "", "Munich, Germany", 1, 53.55), ("Katrin Vogel", "", "Berlin, Germany", 2, 261.80),
    ("Samuel Thorne", "", "London, United Kingdom", 3, 730.20),
)  # fmt: skip

# Code, percent or amount off, product or everything, first and last day, once per customer, used before.
DISCOUNTS = (
    ("QUIET20", 20, 0, "CH-70", -12, 9, True, 0),
    ("WELCOME10", 10, 0, "", -400, None, True, 88),
    ("CLASSROOM12", 12, 0, "", -210, None, False, 5),
    ("SORRY10", 0, 10.0, "", -150, None, True, 23),
    ("ROOMBAR2", 0, 100.0, "CS-502", world.LAUNCH, world.LAUNCH + 14, True, 0),
    ("DISPLAY15", 15, 0, "CP-27", -60, -39, True, 0),
)

# Number, days from today, time, customer, items as SKU:quantity, discount code. They are paid and shipped, unless the
# lists below say something else.
ORDERS = (
    (1133, -58, "15:20", "Derek Colby", "CH-70-BK CC-02:2"),
    (1134, -56, "09:41", "Greta Lindqvist", "CW-30:12 CH-70-BK:12"),
    (1135, -55, "18:03", "Hannah Pryce", "CP-27 CC-02", "DISPLAY15"),
    (1136, -53, "11:12", "Samuel Thorne", "CU-65-UK:2"),
    (1137, -51, "20:36", "Victor Almada", "CD-40 CP-27:2"), (1138, -50, "08:55", "Margie Doyle", "CW-30:3"),
    (1139, -48, "13:27", "Simone Hale", "CP-34"), (1140, -46, "16:44", "Ben Tran", "CD-40:6 CU-65-US:6 CC-02:6"),
    (1141, -45, "10:09", "Tobias Kern", "CH-70-WH"), (1142, -43, "22:18", "Elena Varga", "CW-30", "WELCOME10"),
    (1143, -41, "12:50", "Ruth Ellison", "CW-30:20", "CLASSROOM12"),
    (1144, -40, "07:33", "Katrin Vogel", "CP-27 CU-65-EU", "DISPLAY15"),
    (1145, -38, "19:02", "Owen Tillman", "CS-200-BK", "WELCOME10"), (1146, -37, "14:15", "Anouk Visser", "CN-10:10"),
    (1147, -35, "17:48", "Noah Kimball", "CD-40"), (1148, -34, "09:26", "Julian Sandoval", "CH-70-SD:2"),
    (1149, -32, "21:11", "Leah Fontaine", "CP-27"), (1150, -31, "13:39", "Theo Marsh", "CD-40:4 CP-27:4"),
    (1151, -29, "10:52", "Maja Lindgren", "CH-70-WH CC-02"), (1152, -28, "15:31", "Dana Whitfield", "CS-200-BK:4"),
    (1153, -27, "08:20", "Farid Nazari", "CA-12:2"),
    (1154, -26, "18:57", "Caleb Norwood", "CW-30 CU-65-US", "WELCOME10"),
    (1155, -24, "12:04", "Renee Duval", "CP-27:2"), (1156, -23, "16:22", "Paolo Bertani", "CH-70-BK"),
    (1157, -22, "11:40", "Noemi Frei", "CE-21:3"), (1158, -21, "20:13", "Beth Langley", "CD-40 CC-02"),
    (1159, -20, "09:05", "Greta Lindqvist", "CP-34:4"), (1160, -19, "14:48", "Ingrid Solheim", "CW-30"),
    (1161, -18, "22:30", "Aisha Karimi", "CS-200-WH", "WELCOME10"),
    (1162, -17, "13:16", "Chloe Barrow", "CU-65-UK CC-02:2"),
    (1163, -16, "10:25", "Yara Costa", "CD-40:12 CU-65-US:12"),
    (1164, -15, "17:09", "Marta Kowalczyk", "CH-70-SD"),
    (1165, -14, "09:33", "Ruth Ellison", "CD-40:30", "CLASSROOM12"), (1166, -13, "19:45", "Derek Colby", "CC-02:3"),
    (1167, -12, "15:02", "Hannah Pryce", "CH-70-BK", "QUIET20"),
    (1168, -12, "21:27", "Julian Sandoval", "CH-70-WH", "QUIET20"),
    (1169, -11, "08:46", "Katrin Vogel", "CH-70-BK:2", "QUIET20"),
    (1170, -11, "14:19", "Theo Marsh", "CD-40:10 CP-27:10"),
    (1171, -10, "11:55", "Simone Hale", "CH-70-SD CC-02", "QUIET20"), (1172, -10, "18:38", "Owen Tillman", "CW-30"),
    (1173, -9, "10:07", "Matthias Gruber", "CD-40:9 CU-65-EU:9"),
    (1174, -9, "16:50", "Victor Almada", "CH-70-BK CU-65-US", "QUIET20"),
    (1175, -8, "12:33", "Ben Tran", "CH-70-BK:8", "QUIET20"), (1176, -8, "20:05", "Elena Varga", "CD-40"),
    (1177, -7, "09:18", "Maja Lindgren", "CP-34 CD-40"), (1178, -7, "17:41", "Samuel Thorne", "CH-70-WH", "QUIET20"),
    (1179, -6, "13:03", "Noah Kimball", "CH-70-BK", "QUIET20"), (1180, -6, "22:10", "Leah Fontaine", "CD-40:2"),
    (1181, -5, "10:44", "Margie Doyle", "CH-70-SD:4", "QUIET20"), (1182, -5, "15:57", "Caleb Norwood", "CP-27"),
    (1183, -4, "11:21", "Tobias Kern", "CD-40 CU-65-EU"), (1184, -4, "19:36", "Renee Duval", "CH-70-WH:2", "QUIET20"),
    (1185, -3, "08:59", "Greta Lindqvist", "CS-500:3 CE-21:3"), (1186, -3, "16:12", "Beth Langley", "CW-30 CC-02"),
    (1187, -2, "12:26", "Ingrid Solheim", "CH-70-BK", "QUIET20"),
    (1188, -2, "20:49", "Farid Nazari", "CP-27:2 CU-65-US:2"),
    (1189, -1, "09:52", "Dana Whitfield", "CH-70-BK:15", "QUIET20"), (1190, -1, "14:37", "Aisha Karimi", "CW-30"),
    (1191, -1, "21:15", "Paolo Bertani", "CH-70-WH CC-02", "QUIET20"), (1192, 0, "05:48", "Chloe Barrow", "CP-27"),
)  # fmt: skip
OPEN = {1163, 1165, 1173, 1176, 1177, 1180, 1183, 1185, 1188, 1189, 1190, 1191, 1192}
UNPAID = {1165, 1189}
SHIPPED_IN_PART = {1170: "CP-27"}
ON_HOLD = {1185: "Incorrect address"}
CANCELED = {1153: "Items unavailable", 1160: "Customer changed or canceled order"}
NOTES = {  # Tags, and the note on the order
    1153: ("sold out", ""),
    1159: ("return", "Four displays for the control room."),
    1163: ("waiting for stock", "Please ship to the roastery, not to the shops."),
    1165: ("education, waiting for stock", "Purchase order 4471. They need the docks before classes start."),
    1170: ("waiting for stock", ""),
    1173: ("waiting for stock", "Reception is closed between 12 and 2."),
    1176: ("", "It's a present. Please leave out the invoice."),
    1185: ("address check", ""),
    1189: ("phone order", "Ordered by phone. They pay the invoice within 30 days."),
}
# Order, days from today, time, by, comment. A comment that names somebody waits for them.
COMMENTS = (
    (1153, -26, "09:00", "Christie Cline", "Canceled from our side. The Air Monitor was sold out when he ordered."),
    (1170, -8, "10:15", "Lynne Robbins", "The displays went out. The docks wait until we know who gets the 38."),
    (1173, -6, "11:05", "Oliver Brandt", "Munich has no docks left. I asked Seattle for ten, for this one and #1183."),
    (1163, -3, "16:20", "Lynne Robbins",
     f"@{SEAT} Fourth Coffee paid two weeks ago and calls every day. Can I send their 12 docks now?"),
    (1165, -2, "15:10", "Christie Cline",
     f"@{SEAT} Bellows College wants 30 of the 38 docks and hasn't paid yet. Send them, or serve the others first?"),
    (1185, -2, "14:32", "Lynne Robbins", "Their loading dock is closed. Greta sends us the new address."),
    (1159, -1, "09:45", "Adele Vance",
     f"@{SEAT} One of the four has a row of dead pixels. They want the money back, not a new one. Is that fine?"),
)  # fmt: skip
# Order, SKU, quantity, status, reason, what the customer says, asked on, refunded on
RETURNS = (
    (1134, "CW-30", 2, "Return closed", "Customer changed their mind", "Two desks fewer than planned.", -44, -38),
    (1141, "CH-70-WH", 1, "Return closed", "Damaged or defective", "The left ear is silent.", -36, -30),
    (1155, "CP-27", 1, "Return closed", "Customer changed their mind", "One display is enough.", -19, -12),
    (1135, "CP-27", 1, "Declined", "Customer changed their mind", "Asked 46 days after the order. We allow 30.", -9),
    (1156, "CH-70-BK", 1, "Return in progress", "Customer changed their mind", "The parcel is on its way back.", -7),
    (1157, "CE-21", 1, "Return requested", "Received the wrong item", "One of the three has a dark frame.", -3),
    (1159, "CP-34", 1, "Return requested", "Damaged or defective", "A row of dead pixels.", -2),
)
# Number, days from today, by, customer, items, percent off, status, note
DRAFTS = (
    (20, -5, "Christie Cline", "Dana Whitfield", "CH-70-BK:15", 20, "Completed", "Became order #1189."),
    (21, -4, "Lynne Robbins", "Noemi Frei", "CP-34:6", 5, "Invoice sent", "Six displays for the new photo desk."),
    (22, -3, SEAT, "Ruth Ellison", "CH-70-BK:40", 12, "Open", "Waits for the person who holds their budget."),
    (23, -2, "Christie Cline", "Greta Lindqvist", "CN-10:60", 0, "Invoice sent", "For one floor. She pays by card."),
)
# Days from today, time, name, items, recovery email, order that came out of it
CHECKOUTS = (
    (-12, "19:22", "Priscilla Tanaka", "CD-40:2", "Sent", ""),
    (-10, "09:10", "Simone Hale", "CH-70-SD", "Sent", "#1171"),
    (-10, "20:41", "Gareth Boone", "CD-40 CP-27", "Sent", ""), (-8, "13:58", "Lucas Fenwick", "CD-40:4", "Sent", ""),
    (-6, "22:35", "Nadia Rahimi", "CS-500", "Sent", ""), (-5, "08:17", "Margie Doyle", "CH-70-SD:4", "Sent", "#1181"),
    (-4, "18:03", "Erik Halvorsen", "CD-40", "Not sent", ""), (-3, "12:12", "Bianca Moretti", "CP-34", "Sent", ""),
    (-2, "21:46", "Tim Ashworth", "CH-70-BK CU-65-US", "Sent", ""),
    (-1, "17:29", "Olga Reinholt", "CP-27:2 CD-40:2", "Scheduled", ""),
)  # fmt: skip


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _words(text: str) -> set[str]:
    return set(re.findall(r"[\w-]+", text.casefold())) - {"the", "a", "of", "for", "and", "s", "contoso"}


def _matches(search: str, *parts: object) -> bool:
    """Whether every word of the search begins a word of the text, in any order. "Webcams" finds "Webcam"."""
    line = _words(" ".join(str(p) for p in parts))
    return all(any(word.startswith(s.rstrip("s")) for word in line) for s in _words(search))


def _find(db: Db, table: str, what: str, *fields: str, noun: str) -> Record:
    """Like `db.need`, but "headset black" also finds "Contoso Wireless Headset - Black"."""
    try:
        return db.need(table, what, *fields, noun=noun)
    except Answer:
        found = [r for r in db.rows(table) if _words(what) and _matches(what, *(r[f] for f in fields))]
        if len(found) > 1:
            labels = [", ".join(r[f] for f in fields if r[f]) for r in found[:8]]
            raise not_found(f"{len(found)} {noun}s match '{what}'. Say which one you mean.", labels) from None
        if not found:
            raise
        return found[0]


def _order(db: Db, what: str) -> Record:
    return _find(db, "orders", what, "customer", "company", "name", noun="order")


def _choice(value: str, options: tuple[str, ...], what: str) -> str:
    """The option that this text or a part of it names. Empty stays empty."""
    text = value.strip().casefold()
    exact = [o for o in options if o.casefold() == text]
    found = exact or [o for o in options if text and text in o.casefold()]
    if text and len(found) != 1:
        raise not_found(f"Say which {what} you mean by '{value}'.", found or options)
    return found[0] if found else ""


def _filled(record: Record, *fields: str) -> Record:
    """These fields, or all of them, without the empty ones."""
    return {k: v for k, v in (pick(record, *fields) if fields else record).items() if v not in (None, "", [])}


def _days_since(db: Db, moment: str) -> int:
    return (db.today - date.fromisoformat(moment[:10])).days


def _gid(kind: str, first: int, n: int) -> str:
    return f"gid://shopify/{kind}/{first + n * 32768}"


def _event(db: Db, order: str, message: str, by: str = "", at: str = "") -> None:
    """A line in the timeline of an order."""
    number = db.next_number("timeline")
    event = {"id": number, "order": order, "at": at or db.now, "by": by or db.me.name, "message": message}
    db.add("timeline", number, event)


def _basket(lines: list[tuple[Record, int]], percent: float = 0, only: str = "") -> Record:
    """Line items with their amounts, for an order or a draft. The discount counts for SKUs that begin with `only`."""
    items = [
        {
            "sku": product["sku"],
            "name": product["name"],
            "quantity": quantity,
            "currentQuantity": quantity,
            "unfulfilledQuantity": quantity,
            "originalUnitPrice": product["price"],
            "totalDiscount": round(quantity * product["price"] * percent / 100, 2)
            if product["sku"].startswith(only)
            else 0,
        }
        for product, quantity in lines
    ]
    subtotal = round(sum(_worth(x, x["quantity"]) for x in items), 2)
    shipping = 0 if subtotal >= FREE_SHIPPING_FROM else SHIPPING
    return {
        "items": ", ".join(f"{x['quantity']} × {x['name'].removeprefix('Contoso ')}" for x in items),
        "lineItems": items,
        "totalDiscounts": round(sum(x["totalDiscount"] for x in items), 2),
        "subtotalPrice": subtotal,
        "totalShippingPrice": shipping,
        "totalPrice": round(subtotal + shipping, 2),
    }


def _worth(line: Record, quantity: int) -> float:
    """What so many units of a line cost after the discount."""
    total = line["quantity"] * line["originalUnitPrice"] - line["totalDiscount"]
    return round(total / line["quantity"] * quantity, 2)


def _with_status(order: Record) -> Record:
    """The order with the statuses that follow from what was paid, refunded and shipped."""
    paid, refunded, shipped = order["totalReceived"], order["totalRefunded"], order["fulfillments"]
    if any(x["unfulfilledQuantity"] for x in order["lineItems"]):
        fulfillment = "On hold" if order["holdReason"] else "Partially fulfilled" if shipped else "Unfulfilled"
    else:
        fulfillment = "Fulfilled" if shipped else "Not required"
    payment = "Refunded" if refunded >= paid else "Partially refunded" if refunded else "Paid"
    return {
        **order,
        "displayFinancialStatus": payment if paid else "Payment pending",
        "displayFulfillmentStatus": fulfillment,
        "netPayment": round(paid - refunded, 2),
    }


def _shipped(order: Record, what: dict[str, int], at: str, **shipment: str) -> Record:
    """The order after a shipment of these units, by SKU."""
    lines = [{**x, "unfulfilledQuantity": x["unfulfilledQuantity"] - what.get(x["sku"], 0)} for x in order["lineItems"]]
    name = f"{order['name']}-F{len(order['fulfillments']) + 1}"
    new = {"name": name, "createdAt": at, **shipment, "quantityBySku": what}
    return _with_status({**order, "lineItems": lines, "fulfillments": [*order["fulfillments"], new]})


def _refunded(order: Record, line: Record, quantity: int, amount: float, note: str, at: str) -> Record:
    """The order after a refund. Units that haven't shipped go first, and then they won't ship."""
    unshipped = min(quantity, line["unfulfilledQuantity"])
    left = {"currentQuantity": line["currentQuantity"] - quantity}
    left["unfulfilledQuantity"] = line["unfulfilledQuantity"] - unshipped
    refund = {"createdAt": at, "name": line["name"], "quantity": quantity, "amount": amount, "note": note}
    changed = {
        "lineItems": [{**x, **left} if x["sku"] == line["sku"] else x for x in order["lineItems"]],
        "refunds": [*order["refunds"], refund],
        "totalRefunded": round(order["totalRefunded"] + amount, 2),
    }
    return _with_status({**order, **changed})


def _recount(db: Db) -> None:
    """Brings the stock in line with the open orders. Every change to an order or to stock ends with this."""
    for row in db.rows("inventory"):
        orders = db.rows("orders", location=row["location"])
        needed = sum(x["unfulfilledQuantity"] for o in orders for x in o["lineItems"] if x["sku"] == row["sku"])
        db.change("inventory", row["id"], committed=needed, available=row["onHand"] - row["unavailable"] - needed)
    for p in db.rows("products"):
        db.change("products", p["sku"], available=sum(r["available"] for r in db.rows("inventory", sku=p["sku"])))


def _lacking(db: Db) -> dict[str, list[Record]]:
    """What each open order lacks at its location, when the oldest orders get the stock first."""
    levels = {r["id"]: r for r in db.rows("inventory")}
    left = {key: r["onHand"] - r["unavailable"] for key, r in levels.items()}
    lacking: dict[str, list[Record]] = {}
    for o in db.rows("orders"):
        needs = {
            f"{x['sku']} {o['location']}": x["unfulfilledQuantity"] for x in o["lineItems"] if x["unfulfilledQuantity"]
        }
        short = [key for key, needed in needs.items() if left[key] < needed]
        if not short:
            left |= {key: left[key] - needed for key, needed in needs.items()}
        for key in short:
            entry = {**pick(levels[key], "name", "location"), "needed": needs[key], "leftForThisOrder": left[key]}
            coming = pick(levels[key], "incoming", "expectedOn") if levels[key]["incoming"] else {}
            lacking.setdefault(o["name"], []).append({**entry, **coming})
    return lacking


# ---- Seed ------------------------------------------------------------------------------------------------------------


@system.seed
def seed(db: Db) -> None:
    catalog = {p.code: p for p in (*world.PRODUCTS, NEW_BAR)}
    products, levels = [], []
    for n, (code, end, option, *stock) in enumerate(VARIANTS):
        p, sku = catalog[code], f"{code}-{end}" if end else code
        product = {
            "id": _gid("ProductVariant", 45233910284509, n),
            "sku": sku,
            "name": f"{p.name} - {option}" if option else p.name,
            "title": p.name,
            "variant": option,
            "productType": p.family,
            "status": "Draft" if p is NEW_BAR else "Active",
            "price": 0 if end == "SP" else p.price,
            "inventoryPolicy": "Continue selling when out of stock" if sku == "CD-40" else "Stop at zero",
            "available": 0,
        }
        products.append(product)
        for location, count in zip(LOCATIONS, stock, strict=True):
            if count is not None:
                incoming, on = INCOMING.get((sku, location), (0, None))
                level = {"id": f"{sku} {location}", **pick(product, "sku", "name"), "location": location}
                level |= {"onHand": count, "unavailable": UNAVAILABLE.get((sku, location), 0), "committed": 0}
                levels.append({**level, "available": 0, "incoming": incoming, "expectedOn": on and db.day(on)})
    db.fill("products", products, key="sku")
    db.fill("inventory", levels, key="id")
    fields = ("displayName", "company", "place", "ordersBefore", "spentBefore")
    customers = [dict(zip(fields, row, strict=True)) for row in CUSTOMERS]
    for n, c in enumerate(customers):
        private = f"{c['displayName'].lower().replace(' ', '.')}@mailbox.example"
        c["id"] = _gid("Customer", 7710482365661, n)
        c["email"] = world.email_at(c["company"], c["displayName"]) if c["company"] else private
    db.fill("customers", customers, key="displayName")
    db.fill("orders", [_past_order(db, *row) for row in ORDERS], key="name")
    discounts = []
    for code, percent, amount, product, start, end, once, before in DISCOUNTS:
        name = catalog[product].name if product else ""
        discount = _discount(db, code, percent, amount, name, db.day(start), end and db.day(end), once)
        discounts.append({**discount, "asyncUsageCount": before + len(db.rows("orders", discountCode=code))})
    db.fill("discounts", discounts, key="title")
    db.fill("timeline", [], key="id")
    for number, day, clock, by, message in COMMENTS:
        _event(db, f"#{number}", message, by, db.moment(day, clock))
    returns = []
    for number, sku, quantity, status, reason, words, asked, *refunded in RETURNS:
        order = db.get("orders", f"#{number}")
        line = next(x for x in order["lineItems"] if x["sku"] == sku)
        amount = _worth(line, quantity) if refunded else 0
        if refunded:
            changed = _refunded(order, line, quantity, amount, reason, db.moment(refunded[0], "15:10"))
            db.change("orders", order["name"], **changed)
        returned = {"name": f"{order['name']}-R1", "order": order["name"], **pick(order, "customer", "company")}
        returned |= {"status": status, "sku": sku, "item": line["name"], "quantity": quantity, "returnReason": reason}
        returns.append({**returned, "customerNote": words, "requestedAt": db.day(asked), "refundedAmount": amount})
    db.fill("returns", returns, key="name")
    drafts = []
    for number, day, by, customer, items, percent, status, note in DRAFTS:
        draft = _draft(number, db.get("customers", customer), _parsed(db, items), percent, note, by, db.moment(day))
        drafts.append({**draft, "status": status})
    db.fill("draft_orders", drafts, key="name")
    checkouts = [
        {
            "name": f"#{38472019554817 + n * 32768}",
            "createdAt": db.moment(day, clock),
            "customer": customer,
            **pick(_basket(_parsed(db, items)), "items", "subtotalPrice"),
            "emailStatus": email,
            "recoveryStatus": f"Recovered by {order}" if order else "Not recovered",
        }
        for n, (day, clock, customer, items, email, order) in enumerate(CHECKOUTS)
    ]
    db.fill("abandoned_checkouts", checkouts, key="name")
    _recount(db)


def _parsed(db: Db, items: str) -> list[tuple[Record, int]]:
    pairs = [item.partition(":") for item in items.split()]
    return [(db.get("products", sku), int(count or 1)) for sku, _, count in pairs]


def _past_order(db: Db, number: int, day: int, clock: str, name: str, items: str, code: str = "") -> Record:
    customer = db.get("customers", name)
    percent, only = next(((d[1], d[3]) for d in DISCOUNTS if d[0] == code), (0, ""))
    basket = _basket(_parsed(db, items), percent, only)
    tags, note = NOTES.get(number, ("", ""))
    abroad = len(customer["place"].split(", ")[1]) > 2  # A country, not a state or province
    place = MUNICH if abroad else LOUISVILLE if items[:2] in ("CS", "CE", "CN") else SEATTLE
    order = {
        "id": _gid("Order", 5932180471005, number),
        "name": f"#{number}",
        "createdAt": db.moment(day, clock),
        "customer": name,
        "company": customer["company"],
        "displayFinancialStatus": "",
        "displayFulfillmentStatus": "",
        "tags": tags,
        "note": note,
        "shipTo": customer["place"],
        "location": place,
        "discountCode": code,
        **basket,
        "totalReceived": 0 if number in UNPAID else basket["totalPrice"],
        "totalRefunded": 0,
        "paymentDue": db.day(day + 30) if number in UNPAID else None,
        "holdReason": ON_HOLD.get(number, ""),
        "cancelledAt": db.moment(day + 1) if number in CANCELED else None,
        "cancelReason": CANCELED.get(number, ""),
        "fulfillments": [],
        "refunds": [],
    }
    if number in CANCELED:
        (line,) = basket["lineItems"]
        order = _refunded(order, line, line["quantity"], order["totalPrice"], CANCELED[number], order["cancelledAt"])
    elif number not in OPEN:
        only = SHIPPED_IN_PART.get(number, "")
        what = {x["sku"]: x["quantity"] for x in basket["lineItems"] if only in ("", x["sku"])}
        shipment = {"trackingCompany": CARRIER, "trackingNumber": f"CM{4460000000 + number * 7919}"}
        at = db.moment(min(day + 1 + number % 2, -1), "16:30")
        order = _shipped(order, what, at, location=order["location"], **shipment)
    return _with_status(order)


def _discount(
    db: Db, code: str, percent: float, amount: float, product: str, start: str, end: str | None, once: bool
) -> Record:
    off = f"{percent:g}% off" if percent else f"${amount:.2f} off"
    return {
        "title": code,
        "summary": f"{off} {product or 'the entire order'}{', once per customer' if once else ''}",
        "status": _discount_status(db, start, end),
        "startsAt": start,
        "endsAt": end,
        "asyncUsageCount": 0,
    }


def _discount_status(db: Db, start: str, end: str | None) -> str:
    today = db.today.isoformat()
    return "Scheduled" if start > today else "Expired" if end and end < today else "Active"


def _draft(number: int, customer: Record, lines: list, percent: float, note: str, by: str, at: str) -> Record:
    return {
        "name": f"#D{number}",
        "createdAt": at,
        "createdBy": by,
        "customer": customer["displayName"],
        "company": customer["company"],
        "status": "Open",
        **_basket(lines, percent),
        "discountPercent": percent,
        "note": note,
    }


# ---- Tools that read -------------------------------------------------------------------------------------------------


def _sales(db: Db, since: date, days: int) -> list[Record]:
    """Sales on the day of the order and reversals on the day of the refund, as Shopify's reports count them."""
    nothing = dict.fromkeys(("grossSales", "discounts", "salesReversals", "shipping"), 0)
    entries = []
    for o in db.rows("orders"):
        for n, x in enumerate(o["lineItems"]):
            sale = {"day": o["createdAt"][:10], "product": x["name"], "order": o["name"], "netQuantity": x["quantity"]}
            gross = {"grossSales": x["quantity"] * x["originalUnitPrice"], "discounts": x["totalDiscount"]}
            entries.append({**nothing, **sale, **gross, "shipping": 0 if n else o["totalShippingPrice"]})
        for r in o["refunds"]:
            back = {"day": r["createdAt"][:10], "product": r["name"], "order": "", "netQuantity": -r["quantity"]}
            entries.append({**nothing, **back, "salesReversals": r["amount"]})
    return [e for e in entries if since.isoformat() <= e["day"] < (since + timedelta(days=days)).isoformat()]


def _sum(entries: list[Record]) -> Record:
    fields = ("grossSales", "discounts", "salesReversals", "shipping")
    total = {name: round(sum(e[name] for e in entries), 2) for name in fields}
    net = round(total["grossSales"] - total["discounts"] - total["salesReversals"], 2)
    orders = len({e["order"] for e in entries} - {""})
    counts = {"orders": orders, "netQuantity": sum(e["netQuantity"] for e in entries)}
    return {**counts, **total, "netSales": net, "totalSales": round(net + total["shipping"], 2)}


def _still_needs(db: Db, product: Record) -> list[str]:
    """What a draft still needs before it can go on sale."""
    needs = [] if product["price"] else [f"{product['name']} has no price"]
    return needs if product["available"] > 0 else [*needs, f"{product['name']} has no stock"]


@system.read("Get store overview")
def get_store_overview(db: Db) -> Record:
    """Get what needs attention in the shop today: questions from colleagues to the signed-in person, orders that can or
    can't ship, holds, unpaid orders, return requests, products that ran out, drafts, and the sales of the last seven
    days. Use this first when the user asks how the shop is doing or what there is to do."""
    acted = {t["order"]: t["at"] for t in db.rows("timeline", by=db.me.name)}
    asked = [t for t in db.rows("timeline") if t["message"].startswith(f"@{db.me.name} ")]
    ready = get_orders(db, can_ship="yes", limit=60)["orders"][::-1]
    late, held = get_orders(db, can_ship="no")["orders"][::-1], get_orders(db, fulfillment_status="On hold")["orders"]
    unpaid = get_orders(db, payment_status="Payment pending")["orders"]
    fields = ("name", "customer", "company", "items", "totalPrice", "daysWaiting", "lacks", "holdReason")
    active = db.rows("products", status="Active")
    return {
        "today": db.today.isoformat(),
        "questionsForYou": [without(t, "id") for t in asked if t["at"] > acted.get(t["order"], "")],
        "readyToShip": [o["name"] for o in ready],
        "cannotShip": [pick(o, *fields) for o in late],
        "onHold": [pick(o, *fields) for o in held],
        "paymentPending": [pick(o, "name", "customer", "company", "totalPrice", "paymentDue") for o in unpaid],
        "returnRequests": get_returns(db, "Return requested")["returns"],
        "nothingAvailable": [pick(p, "name", "available") for p in active if p["available"] <= 0],
        "drafts": [need for p in db.rows("products", status="Draft") for need in _still_needs(db, p)],
        "lastSevenDays": _sum(_sales(db, db.today - timedelta(days=6), 7)),
    }


@system.read("Find orders")
def get_orders(
    db: Db,
    customer: Annotated[str, "Only orders of this customer or company. Empty for all."] = "",
    product: Annotated[str, "Only orders with this product, by name or SKU. Empty for all."] = "",
    fulfillment_status: Annotated[str, "Unfulfilled, Partially fulfilled, On hold, Fulfilled or Not required."] = "",
    payment_status: Annotated[str, "Paid, Payment pending, Partially refunded or Refunded."] = "",
    can_ship: Annotated[
        str, '"no" for open orders that lack stock, "yes" for those that can ship. Empty for all.'
    ] = "",
    tag: Annotated[str, "Only orders with this tag, for example waiting for stock."] = "",
    limit: Annotated[int, "How many orders to return at most."] = 15,
) -> Record:
    """Find orders, latest first, by customer, product, status, tag, or whether the stock is enough to ship them. Orders
    that can't ship say what they lack and when more comes in."""
    states = ("Unfulfilled", "Partially fulfilled", "On hold", "Fulfilled", "Not required")
    shipping = _choice(fulfillment_status, states, "fulfillment status")
    paying = _choice(payment_status, ("Paid", "Payment pending", "Partially refunded", "Refunded"), "payment status")
    wanted = _choice(can_ship, ("yes", "no"), "answer")
    lacking = _lacking(db)
    found = []
    for o in db.rows("orders")[::-1]:
        waits = o["displayFulfillmentStatus"] in states[:3]
        able = "" if not waits or o["holdReason"] else "no" if o["name"] in lacking else "yes"
        if (
            _matches(customer, o["customer"], o["company"])
            and (not product or any(_matches(product, x["name"], x["sku"]) for x in o["lineItems"]))
            and shipping in ("", o["displayFulfillmentStatus"])
            and paying in ("", o["displayFinancialStatus"])
            and wanted in ("", able)
            and _matches(tag, o["tags"])
        ):
            fields = ("name", "createdAt", "customer", "company", "items", "totalPrice", "displayFinancialStatus")
            order = _filled(o, *fields, "displayFulfillmentStatus", "holdReason", "tags", "paymentDue")
            more = {"daysWaiting": _days_since(db, o["createdAt"])} if waits else {}
            found.append({**order, **more, **({"lacks": lacking[o["name"]]} if able == "no" else {})})
    return {"total": len(found), "orders": found[: max(1, limit)]}


@system.read("Get an order")
def get_order(
    db: Db, order: Annotated[str, "Order number such as #1163, or the customer if they have only one order."]
) -> Record:
    """Get one order with its items, amounts, shipments with tracking numbers, refunds, returns, tags, note and the
    timeline with comments from colleagues. If it can't ship, it says what is missing."""
    o = _order(db, order)
    shipments = [
        {**f, "displayStatus": "Delivered" if _days_since(db, f["createdAt"]) >= 4 else "In transit"}
        for f in o["fulfillments"]
    ]
    timeline = sorted(db.rows("timeline", order=o["name"]), key=lambda t: t["at"])
    found = {
        **without(o, "items", "fulfillments"),
        "fulfillments": shipments,
        "returns": [without(r, "order", "customer", "company") for r in db.rows("returns", order=o["name"])],
        "lacks": _lacking(db).get(o["name"]),
        "timeline": [pick(t, "at", "by", "message") for t in timeline],
    }
    return _filled(found)


@system.read("Find products")
def get_products(
    db: Db,
    search_text: Annotated[str, "Words from the name, SKU or type. Empty for all."] = "",
    status: Annotated[str, "Only this status: Active, Draft or Archived."] = "",
    available_below: Annotated[int | None, "Only products with fewer units available than this. Empty for all."] = None,
) -> Record:
    """List products and their variants with SKU, status, price and what is available in total, the scarcest first. Use
    this for "what do we sell?" and "what is running out?". For stock by location, get one product."""
    wanted = _choice(status, ("Active", "Draft", "Archived"), "product status")
    found = [
        _filled(p, "name", "sku", "status", "productType", "price") | pick(p, "available")
        for p in db.rows("products")
        if _matches(search_text, p["name"], p["sku"], p["productType"])
        and wanted in ("", p["status"])
        and (available_below is None or p["available"] < available_below)
    ]
    return {"total": len(found), "products": sorted(found, key=lambda p: p["available"])}


def _variants(db: Db, what: str) -> list[Record]:
    """All variants of the product that the text names, or the one variant that it names."""
    rows, text = db.rows("products"), what.strip().casefold()
    exact = [p for p in rows if text in (p["title"].casefold(), p["title"].casefold().removeprefix("contoso "))]
    found = exact or [p for p in rows if text and _matches(what, p["name"], p["sku"])]
    if len({p["title"] for p in found}) == 1:
        return found
    return [_find(db, "products", what, "name", "sku", noun="product")]


@system.read("Get a product")
def get_product(
    db: Db, product: Annotated[str, "Name or SKU of the product, for example Desk Dock or CD-40."]
) -> Record:
    """Get one product with its variants and prices, and for each location what is on hand, committed, available and
    coming in. Also says what sold in the last 30 days, which open orders lack it, and what a draft still needs."""
    variants = _variants(db, product)
    names = {p["name"] for p in variants}
    sold = [e for e in _sales(db, db.today - timedelta(days=29), 30) if e["product"] in names]
    lacking = {name: [x for x in items if x["name"] in names] for name, items in _lacking(db).items()}
    return {
        **pick(variants[0], "title", "status", "productType"),
        "variants": [
            {
                **_filled(p, "id", "name", "sku", "price", "available", "inventoryPolicy"),
                "inventoryLevels": [
                    _filled(without(r, "id", "sku", "name")) for r in db.rows("inventory", sku=p["sku"])
                ],
            }
            for p in variants
        ],
        "lastThirtyDays": pick(_sum(sold), "orders", "netQuantity", "netSales"),
        "ordersThatLackIt": [{"order": name, "needed": x[0]["needed"]} for name, x in lacking.items() if x],
        "stillNeeds": [need for p in variants if p["status"] == "Draft" for need in _still_needs(db, p)],
    }


@system.read("Find customers")
def get_customers(
    db: Db,
    search_text: Annotated[str, "Name, company, email or city. Empty for all."] = "",
    sort_by: Annotated[str, "amountSpent or numberOfOrders. The highest comes first."] = "amountSpent",
    limit: Annotated[int, "How many customers to return at most."] = 10,
) -> Record:
    """List customers with the number of their orders and what they spent in total, best customers first. When only one
    matches, the answer includes their latest orders."""
    field = _choice(sort_by, ("amountSpent", "numberOfOrders"), "way to sort") or "amountSpent"
    found = []
    for c in db.rows("customers"):
        if _matches(search_text, c["displayName"], c["company"], c["email"], c["place"]):
            orders = db.rows("orders", customer=c["displayName"])
            spent = round(c["spentBefore"] + sum(o["netPayment"] for o in orders), 2)
            totals = {"numberOfOrders": c["ordersBefore"] + len(orders), "amountSpent": spent}
            found.append({**_filled(c, "id", "displayName", "company", "email", "place"), **totals})
    result = {"total": len(found), "customers": sorted(found, key=lambda c: -c[field])[: max(1, limit)]}
    if len(found) == 1:
        result["latestOrders"] = get_orders(db, customer=found[0]["displayName"], limit=8)["orders"]
    return result


@system.read("Get discounts")
def get_discounts(
    db: Db,
    search_text: Annotated[str, "Code or product. Empty for all."] = "",
    status: Annotated[str, "Only this status: Active, Scheduled or Expired."] = "",
) -> Record:
    """List discount codes with what they give, when they run, how often they were used, and what the orders with the
    code brought in over the last 60 days. Use this for "is the offer working?"."""
    wanted = _choice(status, ("Active", "Scheduled", "Expired"), "discount status")
    found = []
    for d in db.rows("discounts"):
        d["status"] = _discount_status(db, d["startsAt"], d["endsAt"])
        if _matches(search_text, d["title"], d["summary"]) and wanted in ("", d["status"]):
            orders = db.rows("orders", discountCode=d["title"])
            given, sold = (round(sum(o[name] for o in orders), 2) for name in ("totalDiscounts", "subtotalPrice"))
            found.append({**_filled(d), "orders": len(orders), "discountGiven": given, "salesAfterDiscount": sold})
    return {"total": len(found), "discounts": found}


@system.read("Get abandoned checkouts")
def get_abandoned_checkouts(db: Db, days: Annotated[int, "How many days to look back."] = 30) -> Record:
    """List checkouts that people left without paying, latest first, with the items, the value, and whether they came
    back after the recovery email. Also counts which products are in the checkouts that were lost."""
    found = [c for c in db.rows("abandoned_checkouts")[::-1] if _days_since(db, c["createdAt"]) <= days]
    lost = [c for c in found if c["recoveryStatus"] == "Not recovered"]
    names = {p["title"].removeprefix("Contoso ") for p in db.rows("products")}
    counts = {name: sum(f"× {name}" in c["items"] for c in lost) for name in sorted(names)}
    return {
        "total": len(found),
        "notRecovered": len(lost),
        "valueNotRecovered": round(sum(c["subtotalPrice"] for c in lost), 2),
        "productsNotRecovered": dict(sorted(((k, n) for k, n in counts.items() if n), key=lambda x: -x[1])),
        "abandonedCheckouts": found[:20],
    }


@system.read("Get returns")
def get_returns(
    db: Db,
    status: Annotated[str, "Return requested, Return in progress, Return closed or Declined. Empty for all."] = "",
) -> Record:
    """List returns with the item, the reason, what the customer says and what was refunded. Use this to see which
    returns wait for an answer or for their money."""
    states = ("Return requested", "Return in progress", "Return closed", "Declined")
    wanted = _choice(status, states, "return status")
    found = [without(r, "sku") for r in db.rows("returns") if wanted in ("", r["status"])]
    return {"total": len(found), "returns": sorted(found, key=lambda r: r["requestedAt"], reverse=True)}


@system.read("Get draft orders")
def get_draft_orders(db: Db, status: Annotated[str, "Open, Invoice sent or Completed. Empty for all."] = "") -> Record:
    """List draft orders: offers that a colleague put together for a customer, with items, discount, total and whether
    the invoice is out. A draft order isn't a sale yet and doesn't take stock."""
    wanted = _choice(status, ("Open", "Invoice sent", "Completed"), "draft order status")
    found = [without(d, "lineItems") for d in db.rows("draft_orders")[::-1] if wanted in ("", d["status"])]
    return {"total": len(found), "draftOrders": found}


@system.read("Get sales report")
def get_sales_report(
    db: Db,
    days: Annotated[int, "How many days, counted back from today. The shop keeps 60 days."] = 30,
    group_by: Annotated[str, '"day" for sales over time or "product" for sales by product.'] = "day",
) -> Record:
    """Get the sales numbers of a period by day or by product: orders, gross sales, discounts, reversals from refunds,
    net sales, shipping and total sales, with the period before to compare. Everything is counted from the orders."""
    group = _choice(group_by, ("day", "product"), "way to group") or "day"
    days = min(max(1, days), 60)
    since = db.today - timedelta(days=days - 1)
    entries = _sales(db, since, days)
    rows = [{group: k, **_sum([e for e in entries if e[group] == k])} for k in sorted({e[group] for e in entries})]
    if group == "product":  # Shipping belongs to the order, not to a product
        rows = sorted((without(r, "shipping", "totalSales") for r in rows), key=lambda r: -r["netSales"])
    before = _sum(_sales(db, since - timedelta(days=days), days))
    return {
        "since": since.isoformat(),
        "until": db.today.isoformat(),
        "total": _sum(entries),
        "periodBefore": pick(before, "orders", "netSales") if days <= 30 else "The shop keeps only 60 days.",
        "rows": rows,
    }


# ---- Tools that change something -------------------------------------------------------------------------------------


def _money(amount: float) -> str:
    return f"${amount:,.2f}"


def _line_of(order: Record, item: str) -> Record:
    found = [x for x in order["lineItems"] if item.strip() and _matches(item, x["name"], x["sku"])]
    if len(found) != 1:
        raise not_found(
            f"Say which item of {order['name']} you mean.", [f"{x['name']}, {x['sku']}" for x in order["lineItems"]]
        )
    return found[0]


def _day(db: Db, text: str, what: str) -> str:
    try:
        return date.fromisoformat(text.strip()).isoformat()
    except ValueError:
        raise refuse(f"{what} needs a date such as {db.today.isoformat()}.") from None


@system.write("Update a product", idempotent=True)
def update_product(
    db: Db,
    product: Annotated[str, "Name or SKU. The name of a product with variants means all of them."],
    price: Annotated[float | None, "New price in US dollars. Leave out to keep it."] = None,
    status: Annotated[str, "Active puts it on sale, Draft and Archived take it off. Empty to keep it."] = "",
) -> Record:
    """Change the price or the status of a product, for all its variants or for one SKU. Orders that people have already
    placed keep their price. A product without a price can't go on sale."""
    wanted = _choice(status, ("Active", "Draft", "Archived"), "product status")
    if price is None and not wanted:
        raise refuse("Say what to change: the price or the status.")
    if price is not None and price <= 0:
        raise refuse("A price has to be more than zero.")
    variants = _variants(db, product)
    whole = db.rows("products", title=variants[0]["title"])
    if wanted == "Active":
        free = [p["name"] for p in whole if not p["price"] and not (price and p in variants)]
        if free:
            raise refuse(f"{' and '.join(free)} has no price yet. Set it first, then the product can go on sale.")
    before = [pick(p, "name", "sku", "price", "status") for p in variants]
    if price is not None:
        for p in variants:
            db.change("products", p["sku"], price=round(price, 2))
    for p in whole if wanted else []:  # A status counts for all variants
        db.change("products", p["sku"], status=wanted)
    after = [pick(db.get("products", p["sku"]), "name", "sku", "price", "status", "available") for p in variants]
    message = f"Changed {variants[0]['title']}."
    if wanted == "Active" and not any(p["available"] > 0 for p in whole):
        message += " It is on sale now, but nothing is in stock."
    return {"message": message, "before": before, "products": after}


@system.write("Adjust inventory")
def adjust_inventory(
    db: Db,
    product: Annotated[str, "Name or SKU of the product. With variants, say which one."],
    location: Annotated[str, "Seattle distribution center, Louisville plant, Munich office or Singapore office."],
    change: Annotated[int, "How many units to add. A negative number takes units away."],
    reason: Annotated[
        str, "Correction, Count, Received, Return restock, Damaged, Theft or loss, Promotion or donation."
    ] = "Correction",
) -> Record:
    """Add units to the stock at one location or take them away, with a reason. What is available changes by the same
    number. Received units come off what is on its way. Use this after a count, a delivery or damage."""
    reasons = ("Correction", "Count", "Received", "Return restock", "Damaged", "Theft or loss", "Promotion or donation")
    why = _choice(reason, reasons, "reason") or "Correction"
    place = _choice(location, LOCATIONS, "location")
    p = _find(db, "products", product, "name", "sku", noun="product")
    level = db.get("inventory", f"{p['sku']} {place}")
    if not level:
        places = [r["location"] for r in db.rows("inventory", sku=p["sku"])]
        raise refuse(f"{p['name']} isn't stocked at {place or 'that location'}. Choose one of these.", locations=places)
    if not change:
        raise refuse("Say how many units to add or take away.")
    if level["onHand"] + change < 0:
        raise refuse(f"{place} has only {level['onHand']} of {p['name']} on hand, so {-change} can't be taken away.")
    changes = {"onHand": level["onHand"] + change}
    if why == "Received" and level["incoming"]:
        left = max(0, level["incoming"] - change)
        changes |= {"incoming": left, "expectedOn": level["expectedOn"] if left else None}
    db.change("inventory", level["id"], **changes)
    _recount(db)
    lacking = [order for order, items in _lacking(db).items() if any(x["name"] == p["name"] for x in items)]
    fields = ("location", "onHand", "committed", "available", "incoming", "expectedOn")
    return {
        "message": f"{'Added' if change > 0 else 'Took away'} {abs(change)} of {p['name']} at {place}. Reason: {why}.",
        "before": _filled(level, *fields),
        "now": _filled(db.get("inventory", level["id"]), *fields),
        "ordersThatStillLackIt": lacking,
    }


@system.write("Create discount code")
def create_discount_code(
    db: Db,
    code: Annotated[str, "What customers type at checkout, for example WEBCAM15."],
    percentage: Annotated[float, "Percent off, from 1 to 100. Use this or the amount."] = 0,
    amount: Annotated[float, "US dollars off. Use this or the percentage."] = 0,
    product: Annotated[str, "Product that it counts for. Empty for the entire order."] = "",
    starts_at: Annotated[str, "First day, such as 2027-01-15. Empty for today."] = "",
    ends_at: Annotated[str, "Last day. Empty for no end."] = "",
    once_per_customer: Annotated[bool, "Whether each customer can use it only once."] = False,
) -> Record:
    """Create a discount code with a percentage or an amount off, for one product or the entire order. It works from its
    first day on, so agree on the value and the dates with the user first."""
    name = code.strip().upper()
    if not re.fullmatch(r"[A-Z0-9_-]{3,30}", name):
        raise refuse("A code has 3 to 30 letters and numbers, without spaces.")
    if db.get("discounts", name):
        raise refuse(f"The code {name} exists already. Choose another one.")
    if (percentage > 0) == (amount > 0) or percentage > 100:
        raise refuse("Give either a percentage from 1 to 100 or an amount in US dollars.")
    start = _day(db, starts_at, "The first day") if starts_at else db.today.isoformat()
    end = _day(db, ends_at, "The last day") if ends_at else None
    if end and end < start:
        raise refuse(f"The last day, {end}, comes before the first, {start}.")
    title = _variants(db, product)[0]["title"] if product else ""
    discount = _discount(db, name, percentage, amount, title, start, end, once_per_customer)
    db.add("discounts", name, discount)
    return {"message": f"Created {name}: {discount['summary']}.", "discount": _filled(db.get("discounts", name))}


@system.write("Tag or note an order", idempotent=True)
def update_order(
    db: Db,
    order: Annotated[str, "Order number such as #1163."],
    add_tags: Annotated[list[str] | None, "Tags to add, for example waiting for stock."] = None,
    remove_tags: Annotated[list[str] | None, "Tags to take off."] = None,
    note: Annotated[str, "New note on the order. It replaces the old one. Empty to keep it."] = "",
) -> Record:
    """Add or remove tags of an order, or write its note. Customers don't see tags or notes. This doesn't change items,
    amounts or shipping."""
    o = _order(db, order)
    gone = {t.strip().casefold() for t in remove_tags or []}
    tags = [t for t in o["tags"].split(", ") if t and t.casefold() not in gone]
    tags += [t.strip() for t in add_tags or [] if t.strip() and t.strip() not in tags]
    changes = {"tags": ", ".join(tags), "note": note.strip()[:5000] or o["note"]}
    if changes == pick(o, "tags", "note"):
        raise refuse(f"{o['name']} has these tags and this note already.", **changes)
    changed = db.change("orders", o["name"], **changes)
    _event(db, o["name"], f"{db.me.name} changed the {'note' if note.strip() else 'tags'} on this order.")
    return {"message": f"Changed {o['name']}.", "order": pick(changed, "name", "customer", "tags", "note")}


@system.write("Fulfill an order")
def fulfill_order(
    db: Db,
    order: Annotated[str, "Order number such as #1163."],
    tracking_number: Annotated[str, "Tracking number of the parcel. Ask for it, and never make one up."],
    items: Annotated[
        dict[str, int] | None,
        'Units by SKU for a part of the order, such as {"CD-40": 10}. Empty for all that is open.',
    ] = None,
    location: Annotated[str, "Where it ships from. Empty for the location that the order is assigned to."] = "",
    tracking_company: Annotated[str, "Carrier of the parcel."] = CARRIER,
) -> Record:
    """Mark an order, or a part of it, as shipped from a location, with its tracking number. The stock goes down and the
    customer gets an email. It can't ship more than is on hand, and never a canceled order."""
    o = _order(db, order)
    name, place = o["name"], _choice(location, LOCATIONS, "location") or o["location"]
    if o["cancelledAt"]:
        raise refuse(f"{name} was canceled on {o['cancelledAt'][:10]}, so it can't be fulfilled.")
    if o["holdReason"]:
        raise refuse(f"{name} is on hold: {o['holdReason']}. Somebody has to release the hold in Shopify first.")
    still_open = {x["sku"]: x["unfulfilledQuantity"] for x in o["lineItems"] if x["unfulfilledQuantity"]}
    if not still_open:
        raise refuse(f"Nothing in {name} is left to fulfill. It is {o['displayFulfillmentStatus'].lower()}.")
    if not tracking_number.strip():
        raise refuse("The tracking number is missing. The customer gets it in the email.")
    what = {_line_of(o, item)["sku"]: quantity for item, quantity in (items or {}).items()} or still_open
    for sku, quantity in what.items():
        if not 0 < quantity <= still_open.get(sku, 0):
            raise refuse(f"{name} has {still_open.get(sku, 0)} of {sku} left to fulfill, not {quantity}.")
        levels = {r["location"]: r for r in db.rows("inventory", sku=sku)}
        shelf = {where: r["onHand"] - r["unavailable"] for where, r in levels.items()}
        if shelf.get(place, 0) < quantity:
            coming = {where: pick(r, "incoming", "expectedOn") for where, r in levels.items() if r["incoming"]}
            message = f"{place} has {shelf.get(place, 0)} of {sku} on hand, and {name} needs {quantity}."
            raise refuse(f"{message} Ship a part, or wait for more.", onHand=shelf, onItsWay=coming)
    for sku, quantity in what.items():
        level = db.get("inventory", f"{sku} {place}")
        db.change("inventory", level["id"], onHand=level["onHand"] - quantity)
    parcel = {"trackingCompany": tracking_company.strip() or CARRIER, "trackingNumber": tracking_number.strip()}
    changed = db.change("orders", name, **_shipped(o, what, db.now, location=place, **parcel))
    count = f"{sum(what.values())} item{'' if sum(what.values()) == 1 else 's'}"
    _event(db, name, f"{db.me.name} fulfilled {count} from {place}.")
    _recount(db)
    return {
        "message": f"Shipped {count} of {name} from {place}. The customer gets an email.",
        "order": pick(changed, "name", "customer", "company", "displayFulfillmentStatus", "displayFinancialStatus"),
        "shipment": changed["fulfillments"][-1],
        "leftAtLocation": [pick(db.get("inventory", f"{sku} {place}"), "name", "onHand", "available") for sku in what],
    }


@system.write("Refund an item", destructive=True)
def create_refund(
    db: Db,
    order: Annotated[str, "Order number such as #1159."],
    item: Annotated[str, "Name or SKU of the item on that order."],
    quantity: Annotated[int, "How many units to refund."] = 1,
    amount: Annotated[float, "US dollars to give back. 0 for what the units cost after the discount."] = 0,
    restock: Annotated[bool, "Whether units that had shipped go back into stock. False if they are broken."] = True,
    reason: Annotated[str, "Why. Only colleagues see it."] = "",
) -> Record:
    """Give a customer the money back for units of one item. This can't be undone, so repeat the amount to the user.
    Units that haven't shipped yet are taken off the order. An open return for the item is closed."""
    o = _order(db, order)
    line = _line_of(o, item)
    if not o["totalReceived"]:
        raise refuse(f"Nothing has been paid for {o['name']} yet, so there is nothing to refund.")
    if not 0 < quantity <= line["currentQuantity"]:
        raise refuse(f"{o['name']} has {line['currentQuantity']} of {line['name']} left to refund, not {quantity}.")
    money = round(amount, 2) or _worth(line, quantity)
    if not 0 < money <= o["netPayment"]:
        raise refuse(f"{o['name']} has {_money(o['netPayment'])} left to refund, so {_money(money)} isn't possible.")
    shipped = quantity - min(quantity, line["unfulfilledQuantity"])
    level = db.get("inventory", f"{line['sku']} {o['location']}")
    if restock and shipped and level:
        db.change("inventory", level["id"], onHand=level["onHand"] + shipped)
    changed = db.change("orders", o["name"], **_refunded(o, line, quantity, money, reason.strip(), db.now))
    for r in db.rows("returns", order=o["name"], sku=line["sku"]):
        if r["status"] in ("Return requested", "Return in progress"):
            db.change("returns", r["name"], status="Return closed", refundedAmount=money)
    _event(db, o["name"], f"{db.me.name} refunded {_money(money)} for {quantity} × {line['name']}.")
    _recount(db)
    fields = ("name", "customer", "company", "displayFinancialStatus", "displayFulfillmentStatus", "totalPrice")
    return {
        "message": f"Refunded {_money(money)} to {o['customer']} for {quantity} × {line['name']}.",
        "order": pick(changed, *fields, "totalRefunded", "netPayment"),
        "putBackInStock": shipped if restock else 0,
    }


@system.write("Create draft order")
def create_draft_order(
    db: Db,
    customer: Annotated[str, "Name, company or email of the customer."],
    items: Annotated[dict[str, int], 'Units by SKU or product name, for example {"CP-27": 4}.'],
    percentage: Annotated[float, "Percent off all items. 0 for none."] = 0,
    note: Annotated[str, "Note for colleagues."] = "",
) -> Record:
    """Create a draft order for a customer, with prices from the shop and an optional discount. It isn't a sale yet: a
    colleague sends the invoice from Shopify, and the order comes when the customer pays."""
    buyer = _find(db, "customers", customer, "email", "displayName", "company", noun="customer")
    if not items or any(quantity < 1 for quantity in items.values()):
        raise refuse("A draft order needs at least one item, with one unit or more.")
    if not 0 <= percentage < 100:
        raise refuse("The discount has to be between 0 and 99 percent.")
    lines = [(_find(db, "products", item, "name", "sku", noun="product"), n) for item, n in items.items()]
    if free := [p["name"] for p, _ in lines if not p["price"]]:
        raise refuse(f"{free[0]} has no price yet. Set it first.")
    number = db.next_number("draft_orders")
    draft = _draft(number, buyer, lines, percentage, note.strip(), db.me.name, db.now)
    db.add("draft_orders", draft["name"], draft)
    short = [
        f"{p['name']}: {max(0, p['available'])} available, {n} on this draft" for p, n in lines if p["available"] < n
    ]
    return {
        "message": f"Created {draft['name']} for {buyer['displayName']}, {_money(draft['totalPrice'])} in total.",
        "draftOrder": without(draft, "lineItems"),
        **({"notEnoughInStock": short} if short else {}),
    }
