"""SAP S/4HANA, as a demo: purchasing from requisition to payment, stock by plant, sales orders and cost centers."""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable
from datetime import date, timedelta
from typing import Annotated

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import CUSTOMERS, PRODUCTS, SEAT, SUPPLIERS, Colleague, email_at

TONES = {
    "In Approval": "warn", "Approved": "info", "Rejected": "stop", "Not Yet Sent": "calm", "Sent": "info",
    "Follow-On Documents": "ok", "Follow-On Document Created": "ok", "Not Delivered": "calm",
    "Partially Delivered": "warn", "Completely Delivered": "ok", "Blocked for Payment": "stop",
    "Free for Payment": "info", "Cleared": "ok", "Price": "stop", "Quantity": "stop", "Quality": "warn",
    "Manual": "warn", "Credit limit": "stop", "Bottleneck material": "stop", "Export papers missing": "warn",
    "Check free-of-charge delivery": "warn", "Credit OK": "ok", "Credit block": "stop", "Open": "info",
    "In Process": "warn", "Completed": "ok",
}  # fmt: skip

system = System(
    id="s4hana",
    product="SAP S/4HANA",
    vendor="SAP SE",
    area="Finance and ERP",
    segment="enterprise",
    about="Buy, receive and pay for goods, see what is in stock, and keep sales orders and cost centers on track.",
    terms=(
        "A purchase requisition asks for something, a purchase order buys it, and its items are numbered 00010, 00020. "
        "To release means to approve. A plant keeps stock in storage locations: unrestricted, in quality inspection or "
        "reserved. A payment block holds an invoice, a delivery block holds a sales order."
    ),
    screens=(
        Screen(
            "Manage Purchase Orders",
            "purchase_orders",
            (
                Column("Purchase order", "PurchaseOrder", under="PurchaseOrderItemText"),
                Column("Supplier", "SupplierName", under="Supplier"),
                Column("Delivery date", "ScheduleLineDeliveryDate", "date"),
                Column("Net order value", "PurchaseOrderNetAmount", "money", under="DocumentCurrency"),
                Column("Status", "PurchaseOrderStatus", "status"),
                Column("Goods receipt", "GoodsReceiptStatus", "status"),
                Column("Next approver", "NextApprover", "person"),
            ),
            sort="-PurchaseOrder",
        ),
        Screen(
            "Manage Purchase Requisitions",
            "purchase_requisitions",
            (
                Column("Purchase requisition", "PurchaseRequisition", under="PurchaseRequisitionItemText"),
                Column("Quantity", "RequestedQuantity", "number", under="BaseUnit"),
                Column("Delivery date", "DeliveryDate", "date"),
                Column("Requisitioner", "RequisitionerName", "person"),
                Column("Status", "PurchaseRequisitionStatus", "status"),
                Column("Purchase order", "PurchaseOrder", under="SupplierName"),
            ),
            sort="-PurchaseRequisition",
        ),
        Screen(
            "Stock - Multiple Materials",
            "stock",
            (
                Column("Material", "Material", under="MaterialName"),
                Column("Storage location", "StorageLocation", under="StorageLocationName"),
                Column("Unrestricted", "UnrestrictedStock", "number"),
                Column("In quality inspection", "QualityInspectionStock", "number"),
                Column("Reserved", "ReservedStock", "number"),
                Column("Available", "AvailableStock", "number"),
            ),
            group="PlantName",
            sort="Material",
        ),
        Screen(
            "Supplier Invoices List",
            "supplier_invoices",
            (
                Column("Supplier invoice", "SupplierInvoice", under="SupplierInvoiceIDByInvcgParty"),
                Column("Invoicing party", "SupplierName", under="InvoicingParty"),
                Column("Gross amount", "InvoiceGrossAmount", "money", under="DocumentCurrency"),
                Column("Net due date", "NetDueDate", "date"),
                Column("Payment status", "PaymentStatus", "status"),
                Column("Blocking reason", "BlockingReason", "status"),
                Column("Purchase order", "PurchaseOrder"),
            ),
            sort="NetDueDate",
        ),
        Screen(
            "Manage Sales Orders",
            "sales_orders",
            (
                Column("Sales order", "SalesOrder", under="PurchaseOrderByCustomer"),
                Column("Sold-to party", "SoldToPartyName", under="SoldToParty"),
                Column("Requested delivery", "RequestedDeliveryDate", "date"),
                Column("Net value", "TotalNetAmount", "money", under="TransactionCurrency"),
                Column("Delivery block", "DeliveryBlockReasonText", "status"),
                Column("Credit", "CreditStatus", "status"),
                Column("Overall status", "OverallStatus", "status", under="DeliveryStatus"),
            ),
            sort="-SalesOrder",
        ),
    ),
    asks=(
        Ask("When can we ship the Desk Dock again?", "get_stock_requirements_list", {"material": "Desk Dock"}),
        Ask("What is waiting for my release?", "get_my_inbox"),
        Ask("Do we have every part for the first Room Bar 2 run?", "get_material_stock", {"material": "Room Bar 2"}),
        Ask(
            "Release the purchase order for the Room Bar 2 housings.",
            "release_purchase_order",
            {"purchase_order": "4500001287"},
        ),
        Ask(
            f"Why hasn't Litware been paid for invoice {world.BLOCKED_INVOICE}?",
            "get_supplier_invoice",
            {"supplier_invoice": world.BLOCKED_INVOICE},
        ),
        Ask(
            "Release that invoice. I agreed to the higher magnet price with Kim Abercrombie, for this delivery only.",
            "release_supplier_invoice",
            {
                "supplier_invoice": world.BLOCKED_INVOICE,
                "explanation": "Higher magnet price agreed with Kim Abercrombie, for this delivery only.",
            },
        ),
        Ask("Which sales orders are blocked for delivery, and why?", "list_sales_orders", {"blocked_only": True}),
        Ask(
            "The 600 Desk Docks from Litware are here. Post the goods receipt.",
            "post_goods_receipt",
            {"purchase_order": "4500001262", "quantity": 600},
        ),
        Ask("How much is left on my cost centers this year?", "get_cost_center_report"),
        Ask(
            "We are 48 speaker drivers short for the first run. Ask for 100 more, here in four weeks.",
            "create_purchase_requisition",
            lambda db: {
                "material": "RB2-1200",
                "quantity": 100,
                "delivery_date": (db.today + timedelta(days=28)).isoformat(),
                "note": "The pilot run used 48 of the drivers for the first run.",
            },
        ),
    ),
    skill=Skill(
        name="purchasing-and-stock",
        description=(
            "Use when the user asks about purchase orders, purchase requisitions, suppliers, material stock, supplier "
            "invoices, payment or delivery blocks, sales orders or cost centers in SAP S/4HANA, or wants to release or "
            "reject an order, post a goods receipt, release an invoice or ask for material."
        ),
        body="""Help the person with purchasing, stock, invoices and sales orders in SAP S/4HANA.

## Find out

- "What do I have to approve?": call `get_my_inbox`. Start with what has to be released soonest.
- "When can we ship again?" or "Do we have enough?": call `get_stock_requirements_list` for one material. Give the
  stock, the shortage, and the day it ends.
- Parts for a product: call `get_material_stock` with the product's name. An order that is still in approval hasn't
  reached the supplier yet, so say so.
- Before you explain a blocked invoice, call `get_supplier_invoice`. It compares order, goods receipt and invoice.
- Blocked sales orders: call `list_sales_orders`. It gives the reason and the stock behind each order.
- Money that is left: call `get_cost_center_report`. Available is plan minus actual minus commitment.

## Change something

1. Look the document up first, and name its number, partner and amount.
2. Say what will change and what follows from it. Then wait for a clear yes.
3. Call `release_purchase_order`, `reject_purchase_order`, `change_purchase_order_item`, `post_goods_receipt`,
   `release_supplier_invoice`, `remove_delivery_block` or `create_purchase_requisition`.
4. Never make up a reason. A rejection and a price difference need the person's own words, so ask for them.
5. When the system says no, pass on the reason and what would work instead.

## How to answer

- Lead with the answer. Then list at most seven documents, each with number, partner, amount and date.
- Write numbers as SAP does, such as 4500001262, item 00010, plant 1720, and add the name of the material.
- Say "nine days overdue" instead of only giving the date.
- Keep every amount in its own currency.""",
    ),
    tones=TONES,
)

IN_APPROVAL, NOT_SENT, SENT, FOLLOW_ON, REJECTED = STATUSES = (
    "In Approval", "Not Yet Sent", "Sent", "Follow-On Documents", "Rejected",
)  # fmt: skip
BLOCKED, FREE, CLEARED = "Blocked for Payment", "Free for Payment", "Cleared"
BLOCKS = {
    "01": "Credit limit", "03": "Bottleneck material", "04": "Export papers missing",
    "05": "Check free-of-charge delivery",
}  # fmt: skip
IN_USD = {"USD": 1.0, "EUR": 1.08, "GBP": 1.27, "CAD": 0.73, "SGD": 0.74, "CHF": 1.12}
COMPANY_CODES = {"1710": "USD", "1010": "EUR", "1110": "GBP", "2310": "SGD"}
# Plant: name, storage location for finished goods, its name. Louisville also has 171C for components.
PLANTS = {
    "1710": ("Louisville Plant", "171A", "Finished goods"),
    "1720": ("Seattle Distribution Center", "172A", "Shipping"),
    "1010": ("Munich", "101A", "Standard storage"),
    "2310": ("Singapore", "231A", "Standard storage"),
}
BUYERS = {"001": "Daniel Osei", "002": "Hana Suzuki", "003": "Christie Cline"}

# Trading goods: supplier and days to deliver. Contoso makes its other products in Louisville.
BOUGHT = {"CD-40": ("Litware", 42), "CU-65": ("Litware", 30), "CC-02": ("Litware", 30)}
SAFETY = {
    "CS-200": 150, "CS-500": 60, "CE-21": 40, "CH-70": 400, "CW-30": 300, "CD-40": 150, "CP-27": 80, "CP-34": 40,
    "CN-10": 500, "CA-12": 100, "CU-65": 600, "CC-02": 900,
}  # fmt: skip
# Pieces that are free to use, by plant. Products add up to what world.py says.
HELD = {
    "CS-200": {"1710": 268, "1720": 112, "1010": 32}, "CS-500": {"1710": 49, "1720": 25, "1010": 12},
    "CE-21": {"1710": 118, "1010": 36}, "CH-70": {"1720": 905, "1010": 214, "2310": 121},
    "CW-30": {"1720": 655, "1010": 88, "2310": 162}, "CD-40": {"1720": 38}, "CP-27": {"1720": 221, "1010": 46},
    "CP-34": {"1720": 61}, "CN-10": {"1710": 1774, "2310": 536}, "CU-65": {"1720": 2806, "1010": 344},
    "CC-02": {"1720": 4912, "1010": 568}, "RB2-1200": {"1710": 3952}, "DB-5010": {"1710": 1240},
    "DP-2700": {"1710": 212}, "DP-2710": {"1710": 96}, "HS-3020": {"1710": 3420}, "HS-3050": {"1710": 5210},
    "SP-2010": {"1710": 1180},
}  # fmt: skip
IN_INSPECTION = {"CA-12": 64, "RB2-1400": 400}

DRIVER_PRICE = world.BLOCKED_INVOICE_AGREED / 4000
# Number, name, price in US dollars, supplier, days to deliver, inspected on arrival
PARTS = (
    ("RB2-1100", "Housing, Room Bar 2", 38.40, "VanArsdel", 28, True),
    ("RB2-1110", "Front grille, Room Bar 2", 7.65, "VanArsdel", 28, True),
    ("RB2-1200", "Speaker driver, Room Bar 2", DRIVER_PRICE, "Litware", 21, True),
    ("RB2-1300", "Microphone board, Room Bar 2", 18.75, "Litware", 35, True),
    ("RB2-1400", "Main board, Room Bar 2", 86.40, "Litware", 42, True),
    ("RB2-1500", "Retail box, Room Bar 2", 5.24, "Graphic Design Institute", 21, False),
    ("RB2-1510", "Quick start guide, Room Bar 2", 1.30, "Graphic Design Institute", 14, False),
    ("AM-4010", "Air quality sensor, Air Monitor", 21.40, "Litware", 35, True),
    ("DB-5010", "Wall bracket, Door Display", 3.10, "VanArsdel", 21, False),
    ("DP-2700", "Panel 27-inch, Display 27", 118.00, "Litware", 35, False),
    ("DP-2710", "Stand, Display 27", 11.25, "VanArsdel", 28, False),
    ("HS-3020", "Battery cell, Wireless Headset", 2.15, "Litware", 30, False),
    ("HS-3050", "Retail box, Wireless Headset", 0.99, "Graphic Design Institute", 21, False),
    ("SP-2010", "Housing, Room Speaker", 9.80, "VanArsdel", 28, True),
)
# Order, what it makes, product, pieces, first and last day, parts
PRODUCTION = (
    ("1000181", "Air Monitor, 800 pieces", "CA-12", 800, -6, 2, [("AM-4010", 800)]),
    ("1000185", "Display 27, 400 pieces", "CP-27", 400, 17, 24, [("DP-2700", 400), ("DP-2710", 400)]),
    ("1000188", "Room Bar 2, first run of 1,000", "", 1000, 30, 41,
     [("RB2-1100", 1000), ("RB2-1110", 1000), ("RB2-1200", 4000), ("RB2-1300", 1000), ("RB2-1400", 1000),
      ("RB2-1500", 1000), ("RB2-1510", 1000)]),
    ("1000190", "Wireless Headset, 2,500 pieces", "CH-70", 2500, 5, 12, [("HS-3020", 2500), ("HS-3050", 2500)]),
)  # fmt: skip

# Number, supplier, purchasing group, days ago, created by, state (a number: that many releases are done), note, items.
# Item: material or text, quantity, price, agreed day, expected day, received, on day. For costs also: unit, cost
# center, account. Days count from today.
ORDERS = (
    ("4500001194", "VanArsdel", "001", 96, "Daniel Osei", SENT, "", [("SP-2010", 2500, 9.80, -61, -61, 2500, -62)]),
    ("4500001203", "Trey Research", "001", 88, "Daniel Osei", SENT,
     "Passed from 1.5 meters. Rosalind Meyer has the report.",
     [("Drop test, Room Bar 2", 1, 3900.00, -21, -21, 1, -20, "AU", "17101210", "65100000")]),
    ("4500001209", "Litware", "002", 79, "Hana Suzuki", SENT, "", [("CU-65", 2000, 15.20, -26, -26, 2000, -25)]),
    ("4500001218", "Litware", "002", 72, "Hana Suzuki", SENT, "Price fixed at 11.60 when we ordered, for all 4,000.",
     [("RB2-1200", 4000, DRIVER_PRICE, -52, -52, 4000, -50)]),
    ("4500001224", "Graphic Design Institute", "003", 66, "Christie Cline", SENT, "",
     [("HS-3050", 6000, 0.92, -40, -40, 6000, -38)]),
    ("4500001230", "A. Datum Corporation", "002", 58, "Samira Nasser", SENT,
     "Walt Perkins counted ten laptops, not twelve. A. Datum is looking for the second box.",
     [("Laptop 14-inch for the plant floor", 12, 1890.00, -30, -30, 10, -28, "PC", "17101500", "65200000")]),
    ("4500001236", "VanArsdel", "001", 52, "Daniel Osei", SENT, "", [("DB-5010", 1500, 3.10, -17, -17, 1500, -16)]),
    ("4500001239", "Litware", "002", 48, "Hana Suzuki", SENT,
     "The other 600 boards come on one truck with the microphone boards.",
     [("RB2-1400", 1000, 86.40, -6, 9, 400, -5), ("RB2-1300", 1000, 18.75, 9, 9, 0, 0)]),
    ("4500001243", "Litware", "002", 45, "Hana Suzuki", SENT,
     "Two reminders, no new date. Air Monitor stands still until these arrive.",
     [("AM-4010", 800, 21.40, -9, -9, 0, 0)]),
    ("4500001247", "Consolidated Messenger", "001", 41, "Oliver Brandt", SENT, "Every Tuesday, one truck.",
     [("Weekly truck, Louisville to Seattle", 13, 1140.00, 50, 50, 6, -12, "AU", "17101400", "65400000")]),
    ("4500001251", "Trey Research", "001", 37, "Irvin Sayers", SENT,
     "The lab starts as soon as the last two units are there.",
     [("Radio and safety certification, Room Bar 2", 1, 14800.00, 24, 24, 0, 0, "AU", "17101210", "65100000")]),
    ("4500001256", "Litware", "002", 35, "Hana Suzuki", SENT, "Litware says the missing 2,000 cells are on the road.",
     [("HS-3020", 5000, 2.15, -3, -3, 3000, -4)]),
    ("4500001262", "Litware", "002", 34, "Hana Suzuki", SENT,
     "Litware moved all 600 by one week. Their connector boards came in late.",
     [("CD-40", 600, 96.30, world.DOCK_DELIVERY - 7, world.DOCK_DELIVERY, 0, 0)]),
    ("4500001266", "Southridge Video", "003", 30, "Megan Bowen", SENT, "Two days of shooting in the San Diego studio.",
     [("Launch film, Room Bar 2", 1, 18500.00, 23, 23, 0, 0, "AU", "17101300", "65300000")]),
    ("4500001270", "VanArsdel", "001", 26, "Daniel Osei", SENT, "", [("DP-2710", 800, 11.25, 6, 6, 0, 0)]),
    ("4500001274", "Graphic Design Institute", "003", 19, "Christie Cline", SENT,
     "Printing starts when Grady Archie sends the artwork.",
     [("RB2-1500", 1000, 4.85, 26, 26, 0, 0), ("RB2-1510", 1000, 1.20, 26, 26, 0, 0)]),
    ("4500001278", "First Up Consultants", "001", 14, "Lidia Holloway", REJECTED,
     "The beta test with Woodgrove Bank already answers this.",
     [("Pricing study, Room Bar 2", 12, 1800.00, 20, 20, 0, 0, "DAY", "17101200", "65100000")]),
    ("4500001280", "A. Datum Corporation", "002", 12, "Samira Nasser", SENT, "Henrietta Mueller sets it up herself.",
     [("Build server, 64 cores", 1, 9860.00, 3, 3, 0, 0, "PC", "10101200", "65200000")]),
    ("4500001282", "The Phone Company", "003", 9, "Samira Nasser", SENT, "",
     [("Mobile contracts, 38 lines, per month", 3, 1254.00, 62, 62, 1, -8, "MON", "17101700", "65800000")]),
    ("4500001284", "Consolidated Messenger", "001", 7, "Oliver Brandt", NOT_SENT,
     "Goes out as soon as Hana Suzuki confirms the weight.",
     [("Air freight, two pallets to Singapore", 1, 2310.00, 13, 13, 0, 0, "AU", "17101400", "65400000")]),
    ("4500001285", "Proseware", "003", 6, "Felix Andersson", 1, "The old scanner runs out at the end of the month.",
     [("Vulnerability scanner, one year", 1, 8400.00, 19, 19, 0, 0, "AU", "17101700", "65200000")]),
    ("4500001286", "A. Datum Corporation", "002", 3, "Samira Nasser", 0,
     f"For {world.NEW_HIRE}, who joins us in {world.NEW_HIRE_CITY} in two weeks. A. Datum needs eight working days.",
     [("Laptop 14-inch, 32 GB, German keyboard", 1, 2480.00, world.NEW_HIRE_START - 3, world.NEW_HIRE_START - 3, 0, 0,
       "PC", "10101200", "65200000"),
      ("On-site service, three years", 1, 310.00, world.NEW_HIRE_START - 3, world.NEW_HIRE_START - 3, 0, 0,
       "AU", "10101200", "65200000")]),
    ("4500001287", "VanArsdel", "002", 2, "Hana Suzuki", 1,
     "VanArsdel needs four weeks, and the first run starts two days later. There is no slack.",
     [("RB2-1100", 1000, 38.40, 28, 28, 0, 0), ("RB2-1110", 1000, 7.65, 28, 28, 0, 0)]),
    ("4500001288", "Litware", "002", 2, "Hana Suzuki", 2, "Litware keeps this price until the end of the month.",
     [("DP-2700", 500, 118.00, 17, 17, 0, 0)]),
    ("4500001289", "Litware", "002", 1, "Hana Suzuki", 1,
     "Second run of 1,000 bars, at the price from the new contract. No bar of the first run is sold yet.",
     [("RB2-1400", 1000, 84.10, 63, 63, 0, 0)]),
)  # fmt: skip

# Number, days ago, requisitioner, material or text, quantity, price, day, supplier, cost center, account, state, note.
# State: an order number, a status, or the name of the person who has to approve.
REQUISITIONS = (
    ("10001828", 44, "Oliver Brandt", "Pallet labels, box of ten rolls", 6, 38.00, -30, "", "17101400", "65500000",
     REJECTED, "Nestor Wilke: there are still two full boxes in building B."),
    ("10001833", 31, "Walt Perkins", "Battery for forklift 3", 1, 4350.00, -10, "", "17101500", "65700000",
     "Approved", "No supplier yet. The one from last time closed down."),
    ("10001836", 24, "Walt Perkins", "DP-2700", 500, 118.00, 17, "Litware", "", "", "4500001288", ""),
    ("10001839", 21, "Johanna Lorenz", "AM-4010", 300, 23.10, 12, "", "", "", "Approved",
     "We need a second source. Litware doesn't answer about the 800."),
    ("10001842", 13, "Johanna Lorenz", "RB2-1100", 1000, 38.40, 28, "VanArsdel", "", "", "4500001287", ""),
    ("10001843", 13, "Johanna Lorenz", "RB2-1110", 1000, 7.65, 28, "VanArsdel", "", "", "4500001287", ""),
    ("10001846", 9, "Rosalind Meyer", "Reference microphone, calibrated", 2, 1240.00, 16, "Trey Research", "17101600",
     "65500000", "Approved", "One for the lab, one for the end of the line."),
    ("10001848", 7, "Irvin Sayers", "RB2-1400", 1000, 84.10, 63, "Litware", "", "", "4500001289", ""),
    ("10001850", 6, "Henrietta Mueller", "Laptop 14-inch, 32 GB, German keyboard", 1, 2480.00, 11,
     "A. Datum Corporation", "10101200", "65200000", "4500001286", f"For {world.NEW_HIRE}."),
    ("10001852", 4, SEAT, "Acoustic panels for the demo room", 24, 58.00, 15, "", "17101200", "65500000", "Approved",
     "The room echoes, and customers notice it."),
    ("10001854", 3, SEAT, "Prototype tooling, wall mount for Room Bar 2", 1, 12800.00, 24, "VanArsdel", "17101210",
     "65600000", "Patti Fernandez", "Every beta customer asked for a wall mount."),
    ("10001855", 1, "Lynne Robbins", "CD-40", 400, 96.30, 56, "Litware", "", "", "Adele Vance",
     "For the spring offer in the stores."),
)  # fmt: skip

# Number, supplier's number, order, quantity, amount, days ago, state or blocking reason, who has to clear it, note
INVOICES = (
    ("5105600352", "VA-5388", "4500001194", 2500, 24500.00, 60, CLEARED, "", ""),
    ("5105600357", world.BLOCKED_INVOICE, "4500001218", 4000, world.BLOCKED_INVOICE_AMOUNT, 47, "Price", SEAT,
     "Kim Abercrombie says magnets got more expensive. Nobody here has confirmed the new price."),
    ("5105600361", "GD-3115", "4500001224", 6000, 5520.00, 37, CLEARED, "", ""),
    ("5105600366", "AD-60417", "4500001230", 12, 22680.00, 27, "Quantity", "Samira Nasser",
     "Twelve laptops on the invoice, ten on the goods receipt."),
    ("5105600369", "LW-88790", "4500001209", 2000, 30400.00, 24, FREE, "", ""),
    ("5105600373", "TR-2207", "4500001203", 1, 3900.00, 19, FREE, "", ""),
    ("5105600377", "VA-5561", "4500001236", 1500, 4650.00, 15, FREE, "", ""),
    ("5105600381", "CM-70418", "4500001247", 6, 6840.00, 11, FREE, "", ""),
    ("5105600384", "PC-20931", "4500001282", 1, 1254.00, 8, "Manual", "Lena Hoffmann",
     "New bank details on this invoice. I called Phyllis Harris and wait for a letter that confirms them."),
    ("5105600388", "LW-89051", "4500001239", 400, 34560.00, 4, "Quality", "Rosalind Meyer",
     "The 400 boards are still in quality inspection."),
    ("5105600389", "LW-89066", "4500001256", 3000, 6450.00, 3, FREE, "", ""),
)  # fmt: skip

# Number, customer, customer's reference, days ago, requested day, block, status, delivery, note, items.
# Item: material, quantity, delivered, net price, plant.
SALES = (
    ("1002118", "Relecloud", "RC-7741", 92, -68, "", "Completed", "80001502", "",
     [("CS-500", 52, 52, 1598.00, "2310"), ("CS-200", 72, 72, 429.00, "2310"), ("CE-21", 88, 88, 318.00, "2310")]),
    ("1002126", "Northwind Traders", "NW/2208", 63, -38, "", "Completed", "80001517", "",
     [("CS-500", 31, 31, 949.00, "1010"), ("CS-200", 40, 40, 255.00, "1010"), ("CE-21", 51, 51, 189.00, "1010")]),
    ("1002139", "Woodgrove Bank", "WGB-55102", 41, 5, "", "In Process", "80001549",
     "Floors one to three are delivered. The last two follow together.",
     [("CS-500", 54, 33, 1169.00, "1710"), ("CS-200", 132, 80, 314.00, "1710"), ("CE-21", 120, 72, 233.00, "1710")]),
    ("1002144", "Alpine Ski House", "Bestellung 118", 25, -4, "", "In Process", "80001556",
     "Delivered. Billing waits for the signed delivery note.",
     [("CS-500", 9, 9, 1119.00, "1010"), ("CE-21", 9, 9, 223.00, "1010")]),
    ("1002151", "Fourth Coffee", "FC-3390", 20, -6, "03", "Open", "",
     "Yara Costa can wait if all 45 come together.",
     [("CD-40", 45, 0, 279.00, "1720"), ("CU-65", 45, 0, 55.00, "1720")]),
    ("1002155", "Margie's Travel", "MT-0417", 16, -2, "01", "Open", "",
     "Two invoices are overdue. Pradeep Gupta releases the credit when one of them is paid.",
     [("CH-70", 14, 0, 163.00, "1010"), ("CW-30", 14, 0, 102.00, "1010")]),
    ("1002158", "Tailspin Toys", "TT-90215", 14, 4, "03", "Open", "",
     "Ben Tran wants docks and displays on the same day.",
     [("CD-40", 60, 0, 206.00, "1720"), ("CP-27", 60, 0, 341.00, "1720")]),
    ("1002160", "Lucerne Publishing", "LP-4471", 12, 2, "04", "Open", "",
     "Oliver Brandt: the export declaration came back this morning, number DE-448120.",
     [("CH-70", 35, 0, 167.00, "1010"), ("CU-65", 35, 0, 39.50, "1010")]),
    ("1002163", "Adventure Works Cycles", "AWC-1187", 11, -2, "03", "Open", "",
     "Theo Marsh asked twice. They move into the new office next week.",
     [("CD-40", 24, 0, 214.00, "1720"), ("CU-65", 24, 0, 41.00, "1720")]),
    ("1002166", "Fabrikam", "FAB-60718", 8, 2, "", "In Process", "80001561", "Is being picked in Seattle.",
     [("CH-70", 80, 0, 172.00, "1720"), ("CD-40", 8, 0, 219.00, "1720")]),
    ("1002170", "Bellows College", "BC loan 3", 6, 7, "05", "Open", "",
     "On loan for a month, before they decide about the lecture halls. Somebody from the product team has to agree.",
     [("CS-500", 2, 0, 0.00, "1710"), ("CE-21", 2, 0, 0.00, "1710")]),
    ("1002172", "Bellows College", "BC-20417", 5, 23, "", "Open", "", "", [("CS-200", 42, 0, 321.00, "1710")]),
    ("1002174", "Humongous Insurance", "HI-77031", 3, 33, "", "Open", "", "One truck, Saturday delivery.",
     [("CS-500", 24, 0, 1182.00, "1710"), ("CS-200", 40, 0, 318.00, "1710"), ("CE-21", 64, 0, 236.00, "1710")]),
    ("1002177", "Wide World Importers", "WWI-45520", 1, 8, "", "Open", "", "",
     [("CC-02", 480, 0, 10.90, "1010"), ("CU-65", 300, 0, 34.50, "1010")]),
)  # fmt: skip

ACCOUNTS = {
    "61000000": "Travel expenses", "62100000": "Salaries and wages", "65100000": "Consulting and testing",
    "65200000": "IT equipment and licenses", "65300000": "Advertising and events", "65400000": "Freight",
    "65500000": "Supplies and small equipment", "65600000": "Tooling and prototypes", "65700000": "Maintenance",
    "65800000": "Telecommunications", "65900000": "Rent and utilities",
}  # fmt: skip
# Cost center, name, who is responsible, then for each account: plan for the year, and actual costs as a share of
# what the plan allows up to today.
COST_CENTERS = (
    ("17101200", "Workplace Products", SEAT,
     [("62100000", 742000, 0.98), ("61000000", 46000, 1.09), ("65100000", 60000, 0.71), ("65500000", 24000, 0.62)]),
    ("17101210", "Room Bar 2 Program", SEAT,
     [("65100000", 52000, 0.34), ("65600000", 88000, 1.12), ("61000000", 18000, 0.66), ("65500000", 9000, 0.44)]),
    ("10101200", "Product Development Munich", SEAT,
     [("62100000", 96000, 0.99), ("65200000", 14000, 0.27), ("61000000", 9000, 0.81), ("65500000", 4000, 0.58)]),
    ("17101300", "Marketing", "Megan Bowen",
     [("62100000", 468000, 0.97), ("65300000", 640000, 0.93), ("61000000", 38000, 0.88), ("65500000", 7500, 0.71)]),
    ("17101400", "Operations and Logistics", "Nestor Wilke",
     [("62100000", 525000, 1.01), ("65400000", 310000, 1.07), ("65500000", 12000, 0.58)]),
    ("17101500", "Louisville Production", "Lee Gu",
     [("62100000", 2140000, 1.02), ("65700000", 185000, 0.89), ("65200000", 40000, 0.47), ("65500000", 64000, 0.95)]),
    ("17101600", "Quality Lab", "Rosalind Meyer", [("62100000", 212000, 1.0), ("65500000", 38000, 0.91)]),
    ("17101700", "Information Technology", "Allan Deyoung",
     [("62100000", 498000, 0.94), ("65200000", 420000, 0.96), ("65800000", 31000, 0.99), ("65500000", 15000, 0.63)]),
    ("17101800", "Finance", "Amira Haddad",
     [("62100000", 415000, 0.98), ("65100000", 72000, 0.83), ("65500000", 5000, 0.77)]),
    ("11101900", "London Office", "Carla Mendes",
     [("65900000", 264000, 1.0), ("65700000", 48000, 0.92), ("65500000", 6000, 0.82)]),
)  # fmt: skip

MOVEMENT_TYPES = {
    "101": "Goods receipt", "201": "Goods issue for cost center", "251": "Goods issue for sales",
    "261": "Goods issue for production", "321": "Quality inspection to unrestricted", "601": "Goods issue for delivery",
}  # fmt: skip
# Movement type, material, quantity, days ago, plant, by, text. Goods receipts come from ORDERS.
MOVEMENTS = (
    ("261", "RB2-1200", 48, 19, "1710", "Walt Perkins", "Pilot run, 12 bars"),
    ("601", "CS-500", 33, 13, "1710", "Walt Perkins", "80001549 Woodgrove Bank"),
    ("601", "CE-21", 9, 5, "1010", "Oliver Brandt", "80001556 Alpine Ski House"),
    ("251", "CD-40", 17, 6, "1720", "Lynne Robbins", "Seattle store"),
    ("201", "CS-500", 2, 4, "1710", "Megan Bowen", "17101300 Marketing, photo shoot"),
    ("321", "SP-2010", 2500, 60, "1710", "Rosalind Meyer", "80 checked, no defects"),
)

ITEM = (
    "PurchaseOrderItemUniqueID PurchaseOrder PurchaseOrderItem PurchaseOrderItemText Material Plant StorageLocation "
    "OrderQuantity PurchaseOrderQuantityUnit NetPriceAmount NetAmount DocumentCurrency AccountAssignmentCategory "
    "CostCenter GLAccount SchedLineStscDeliveryDate ScheduleLineDeliveryDate PlannedDeliveryDurationInDays "
    "GoodsReceiptQuantity IsCompletelyDelivered"
)
ORDER = (
    "PurchaseOrder PurchaseOrderType PurchaseOrderItemText Supplier SupplierName CompanyCode PurchasingOrganization "
    "PurchasingGroup PurchasingGroupName PurchaseOrderDate CreatedByUser PaymentTerms DocumentCurrency "
    "PurchaseOrderStatus NextApprover ApprovalSteps Note"
)
REQUISITION = (
    "PurchaseRequisition PurchaseRequisitionItem PurchaseRequisitionItemText Material Plant RequestedQuantity BaseUnit "
    "PurchaseRequisitionPrice ItemNetAmount PurReqnItemCurrency AccountAssignmentCategory CostCenter GLAccount "
    "CreationDate DeliveryDate RequisitionerName SupplierName PurchaseRequisitionStatus NextApprover PurchaseOrder Note"
)
INVOICE = (
    "SupplierInvoice FiscalYear CompanyCode InvoicingParty SupplierName SupplierInvoiceIDByInvcgParty DocumentDate "
    "PostingDate NetDueDate PaymentTerms DocumentCurrency InvoiceGrossAmount PaymentStatus PaymentBlockingReason "
    "BlockingReason PurchaseOrder PurchaseOrderItem QuantityInPurchaseOrderUnit ProcessorName Note"
)
DOCUMENT = (
    "MaterialDocument MaterialDocumentYear PostingDate GoodsMovementType GoodsMovementTypeName Material Plant "
    "StorageLocation QuantityInEntryUnit EntryUnit PurchaseOrder PurchaseOrderItem MaterialDocumentHeaderText "
    "CreatedByUser"
)
SALES_ORDER = (
    "SalesOrder SalesOrderType SalesOrganization SoldToParty SoldToPartyName PurchaseOrderByCustomer SalesOrderDate "
    "RequestedDeliveryDate TransactionCurrency TotalNetAmount SalesEmployee OverallStatus DeliveryStatus "
    "DeliveryBlockReason DeliveryBlockReasonText TotalCreditCheckStatus CreditStatus OutboundDelivery Note to_Item"
)


def _table(fields: str, rows: Iterable[tuple]) -> list[Record]:
    """Records from compact rows."""
    names = fields.split()
    return [dict(zip(names, row, strict=True)) for row in rows]


@system.seed
def seed(db: Db) -> None:
    suppliers = (
        (str(s.number), s.name, s.supplies, s.city, s.code, s.currency, f"NT{s.terms}", s.contact)
        + (email_at(s.name, s.contact), round(s.rating * 20))
        for s in SUPPLIERS
    )
    names = "Supplier SupplierName SupplierProfile CityName Country PurchaseOrderCurrency PaymentTerms "
    names += "ContactPersonName EmailAddress SupplierEvaluationScore"
    db.fill("suppliers", _table(names, suppliers), key="Supplier")

    materials: list[tuple] = []
    for p in PRODUCTS:
        plant = "1710" if p.family in ("Meeting rooms", "Buildings") else "1720"
        supplier, days = BOUGHT.get(p.code, ("", 0))
        row = (p.code, p.name, "HAWA" if supplier else "FERT", p.cost, supplier, days, False)
        materials.append((*row, SAFETY.get(p.code, 100), plant, PLANTS[plant][1], SEAT))
    for part in PARTS:
        owner = SEAT if part[0].startswith("RB2") else "Lee Gu"
        materials.append((*part[:2], "ROH", *part[2:], 0, "1710", "171C", owner))
    names = "Material MaterialName MaterialType StandardPrice SupplierName PlannedDeliveryDurationInDays "
    names += "InspectionIsRequired SafetyStockQuantity Plant StorageLocation ResponsiblePersonName"
    db.fill("materials", _table(names, materials), key="Material")
    making = (
        (number, text, code, pieces, _on(db, first), _on(db, last), _table("Material RequiredQuantity", parts))
        for number, text, code, pieces, first, last, parts in PRODUCTION
    )
    names = "ManufacturingOrder ManufacturingOrderText Material TotalQuantity ScheduledStartDate ScheduledEndDate "
    db.fill("production_orders", _table(names + "Components", making), key="ManufacturingOrder")

    so_far = db.start.timetuple().tm_yday / 365
    centers = ((c, name, c[:4], COMPANY_CODES[c[:4]], owner) for c, name, owner, _ in COST_CENTERS)
    names = "CostCenter CostCenterName CompanyCode CompanyCodeCurrency CostCtrResponsiblePersonName"
    db.fill("cost_centers", _table(names, centers), key="CostCenter")
    costs = (
        (f"{center}/{account}", center, account, plan, round(plan * so_far * pace, 2))
        for center, _, _, accounts in COST_CENTERS
        for account, plan, pace in accounts
    )
    db.fill("cost_lines", _table("Key CostCenter GLAccount PlanAmount ActualAmount", costs), key="Key")
    _seed_purchasing(db)
    _seed_sales_and_stock(db)


def _seed_purchasing(db: Db) -> None:
    orders, items, receipts = [], [], []
    for number, supplier, group, ago, creator, state, note, lines in ORDERS:
        party = db.need("suppliers", supplier, "SupplierName")
        currency, rows = party["PurchaseOrderCurrency"], []
        for n, (what, pieces, price, agreed, due, received, _, *cost) in enumerate(lines, 1):
            unit, center, account = cost or ("PC", "", "")
            m = db.get("materials", what) or {"Plant": center[:4], "PlannedDeliveryDurationInDays": 10}
            place = (m.get("MaterialName", what), m.get("Material", ""), m["Plant"], m.get("StorageLocation", ""))
            row = (f"{number}{n * 10:05}", number, f"{n * 10:05}", *place, pieces, unit, price)
            row += (round(pieces * price, 2), currency, "K" if center else "", center, account, _on(db, agreed))
            rows.append((*row, _on(db, due), m["PlannedDeliveryDurationInDays"], received, received == pieces))
        own = _table(ITEM, rows)
        for line, item in zip(lines, own, strict=True):
            if item["GoodsReceiptQuantity"]:
                store = "Walt Perkins" if item["Plant"] == "1710" else "Lynne Robbins"
                receipts.append((line[6], item, creator if item["CostCenter"] else store))
        steps = _steps(db, _usd(sum(i["NetAmount"] for i in own), currency), _owner(db, own[0]), creator)
        waiting = isinstance(state, int)
        for k, step in enumerate(steps[: state if waiting else None]):
            step |= {"Decision": "Released", "DecisionDate": _on(db, min(k - ago, 0))}
        if waiting:
            steps[state]["Decision"] = "Waiting"
        elif state == REJECTED:
            steps[-1] |= {"Decision": REJECTED, "Note": note}
        company = "1010" if own[0]["Plant"] == "1010" else "1710"
        text = " + ".join(i["PurchaseOrderItemText"] for i in own)
        row = (number, "NB", text, party["Supplier"], supplier, company, company, group, BUYERS[group], _on(db, -ago))
        row += (creator, party["PaymentTerms"], currency, IN_APPROVAL if waiting else state)
        orders.append((*row, steps[state]["Approver"] if waiting else "", steps, note))
        items += own
    db.fill("purchase_orders", _table(ORDER, orders), key="PurchaseOrder")
    db.fill("purchase_order_items", items, key="PurchaseOrderItemUniqueID")
    for number, *_ in ORDERS:
        _sync(db, number)

    requisitions = []
    for number, ago, who, what, pieces, price, day, supplier, center, account, state, note in REQUISITIONS:
        party = db.need("suppliers", supplier, "SupplierName") if supplier else {"PurchaseOrderCurrency": "USD"}
        order = state if state.isdigit() else ""
        approver = "" if order or state in ("Approved", REJECTED) else state
        status = "Follow-On Document Created" if order else IN_APPROVAL if approver else state
        costs = (pieces, price, party["PurchaseOrderCurrency"], center, account)
        rest = (_on(db, -ago), _on(db, day), who, supplier, status, approver, order, note)
        requisitions.append(_requisition(db, number, what, *costs, *rest))
    db.fill("purchase_requisitions", requisitions, key="PurchaseRequisition")

    invoices = []
    for number, reference, order, pieces, amount, ago, state, processor, note in INVOICES:
        o, issued = db.get("purchase_orders", order), _on(db, -ago)
        reason = "" if state in (FREE, CLEARED) else state
        row = (number, issued[:4], o["CompanyCode"], o["Supplier"], o["SupplierName"], reference, issued)
        row += (_on(db, 1 - ago), _plus(issued, int(o["PaymentTerms"][2:])), o["PaymentTerms"], o["DocumentCurrency"])
        row += (amount, BLOCKED if reason else state, "A" if reason == "Manual" else "R" if reason else "", reason)
        invoices.append((*row, order, "00010", pieces, processor, note))
    db.fill("supplier_invoices", _table(INVOICE, invoices), key="SupplierInvoice")

    documents = []
    for n, (day, item, by) in enumerate(sorted(receipts, key=lambda r: r[0])):
        documents.append(_document(5000000301 + n, _on(db, day), "101", item, item["GoodsReceiptQuantity"], by, ""))
    for n, (kind, code, pieces, ago, plant, by, text) in enumerate(MOVEMENTS):
        home = db.get("materials", code)
        storage = home["StorageLocation"] if plant == home["Plant"] else PLANTS[plant][1]
        item = {"Material": code, "Plant": plant, "StorageLocation": storage, "PurchaseOrderQuantityUnit": "PC"}
        documents.append(_document(4900000718 + n, _on(db, -ago), kind, item, pieces, by, text))
    db.fill("material_documents", documents, key="MaterialDocument")


def _seed_sales_and_stock(db: Db) -> None:
    offices = {"USD": "1710", "CAD": "1710", "GBP": "1110", "SGD": "2310"}
    texts = {m["Material"]: m["MaterialName"] for m in db.rows("materials")}
    orders = []
    reserved: Counter[tuple[str, str]] = Counter()
    for number, customer, reference, ago, day, block, status, delivery, note, lines in SALES:
        party = next(c for c in CUSTOMERS if c.name == customer)
        rows = (
            (f"{n * 10:06}", code, texts[code], pieces, gone, round(pieces * price, 2), plant)
            for n, (code, pieces, gone, price, plant) in enumerate(lines, 1)
        )
        names = "SalesOrderItem Material SalesOrderItemText RequestedQuantity DeliveredQuantity NetAmount Plant"
        items = _table(names, rows)
        for i in items:
            if not block:
                reserved[i["Material"], i["Plant"]] += i["RequestedQuantity"] - i["DeliveredQuantity"]
        pending = any(i["DeliveredQuantity"] < i["RequestedQuantity"] for i in items)
        started = any(i["DeliveredQuantity"] for i in items)
        row = (number, "FD" if block == "05" else "OR", offices.get(party.currency, "1010"), str(party.number))
        row += (customer, reference, _on(db, -ago), _on(db, day), party.currency)
        row += (round(sum(i["NetAmount"] for i in items), 2), party.owner, status, _delivery_status(started, pending))
        credit = ("B", "Credit block") if block == "01" else ("A", "Credit OK")
        orders.append((*row, block, BLOCKS.get(block, ""), *credit, delivery, note, items))
    db.fill("sales_orders", _table(SALES_ORDER, orders), key="SalesOrder")

    for order in db.rows("production_orders"):
        for part in order["Components"]:
            reserved[part["Material"], "1710"] += part["RequiredQuantity"]
    stock = []
    for m in db.rows("materials"):
        code = m["Material"]
        for plant, free in HELD.get(code, {"1710": 0}).items():
            plant_name, storage, storage_name = PLANTS[plant]
            if m["MaterialType"] == "ROH":
                storage, storage_name = "171C", "Components"
            row = (f"{code}/{plant}/{storage}", code, m["MaterialName"], plant, plant_name, storage, storage_name)
            needed = reserved[code, plant]
            stock.append((*row, free, IN_INSPECTION.get(code, 0), needed, free - needed))
    names = "Key Material MaterialName Plant PlantName StorageLocation StorageLocationName "
    db.fill("stock", _table(names + " ".join(STOCK_TYPES), stock), key="Key")


# ---- Helpers ---------------------------------------------------------------------------------------------------------

STOCK_TYPES = ("UnrestrictedStock", "QualityInspectionStock", "ReservedStock", "AvailableStock")
WHICH_ORDER = "Purchase order number such as 4500001262. The item text or the supplier works too if it fits only one."
WHICH_INVOICE = "Number of the supplier invoice, the supplier's own number such as LW-88213, or the supplier."
SHORT_ORDER = (
    "PurchaseOrder PurchaseOrderItemText SupplierName PurchaseOrderNetAmount DocumentCurrency "
    "ScheduleLineDeliveryDate PurchaseOrderStatus GoodsReceiptStatus NextApprover"
)
SHORT_INVOICE = (
    "SupplierInvoice SupplierInvoiceIDByInvcgParty SupplierName InvoiceGrossAmount DocumentCurrency NetDueDate "
    "PaymentStatus BlockingReason PurchaseOrder ProcessorName"
)
COMING = "PurchaseOrder SupplierName OpenQuantity ScheduleLineDeliveryDate PurchaseOrderStatus"
# What a document is called, its number, and how people name it when they don't know the number.
NAMED_BY = {
    "purchase_orders": ("purchase order", "PurchaseOrder", "PurchaseOrderItemText", "SupplierName"),
    "supplier_invoices": ("supplier invoice", "SupplierInvoice", "SupplierInvoiceIDByInvcgParty", "SupplierName"),
    "sales_orders": ("sales order", "SalesOrder", "SoldToPartyName", "PurchaseOrderByCustomer"),
}


def _plus(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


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


def _usd(amount: float, currency: str) -> float:
    return amount * IN_USD[currency]


def _limit(who: Colleague) -> int:
    """Up to how many US dollars a person can release an order alone."""
    return 250_000 if who.job == "Chief Financial Officer" else {7: 10**9, 6: 50_000, 5: 10_000}.get(who.level, 5_000)


def _owner(db: Db, item: Record) -> str:
    """Who answers for an item: the owner of the cost center, or whoever is responsible for the material."""
    if item["CostCenter"]:
        return db.get("cost_centers", item["CostCenter"])["CostCtrResponsiblePersonName"]
    return db.get("materials", item["Material"])["ResponsiblePersonName"]


def _steps(db: Db, usd: float, owner: str, creator: str) -> list[Record]:
    """Who has to release an order: purchasing from 5,000 dollars, the owner, and the CFO above the owner's limit."""
    names = ["Daniel Osei"] if usd > 5_000 and creator != "Daniel Osei" else []
    names += [owner, "Amira Haddad"] if usd > _limit(db.person(owner)) else [owner]
    return [{"Approver": name, "Decision": "Open"} for name in dict.fromkeys(names)]


def _delivery_status(started: bool, pending: bool) -> str:
    return "Not Delivered" if not started else "Partially Delivered" if pending else "Completely Delivered"


def _sync(db: Db, number: str, **fields: object) -> Record:
    """Changes a purchase order, and brings its header in line with its items."""
    items = db.rows("purchase_order_items", PurchaseOrder=number)
    pending = [i for i in items if not i["IsCompletelyDelivered"]]
    arrived = any(i["GoodsReceiptQuantity"] for i in items)
    status = fields.get("PurchaseOrderStatus") or db.get("purchase_orders", number)["PurchaseOrderStatus"]
    header = {
        "PurchaseOrderNetAmount": round(sum(i["NetAmount"] for i in items), 2),
        "ScheduleLineDeliveryDate": min(i["ScheduleLineDeliveryDate"] for i in pending or items),
        "GoodsReceiptStatus": _delivery_status(arrived, bool(pending)),
        "PurchaseOrderStatus": FOLLOW_ON if arrived and status in (SENT, NOT_SENT) else status,
    }
    return db.change("purchase_orders", number, **{**fields, **header})


def _requisition(
    db: Db, number: str, what: str, pieces: int, price: float, currency: str, center: str, account: str, *rest: str
) -> Record:
    m = db.get("materials", what) or {"Plant": center[:4]}
    row = (number, "00010", m.get("MaterialName", what), m.get("Material", ""), m["Plant"], pieces, "PC", price)
    row += (round(pieces * price, 2), currency, "K" if center else "", center, account, *rest)
    return _table(REQUISITION, [row])[0]


def _document(number: int, day: str, kind: str, item: Record, pieces: int, by: str, text: str) -> Record:
    """A material document. The item says what moved, and where."""
    row = (str(number), day[:4], day, kind, MOVEMENT_TYPES[kind], item["Material"], item["Plant"])
    row += (item["StorageLocation"], pieces, item["PurchaseOrderQuantityUnit"], item.get("PurchaseOrder", ""))
    return _table(DOCUMENT, [(*row, item.get("PurchaseOrderItem", ""), text, by)])[0]


def _date(db: Db, text: str) -> str:
    try:
        day = date.fromisoformat(text.strip())
    except ValueError:
        raise refuse(f"The delivery date has to look like {db.today.isoformat()}.") from None
    if day < db.today:
        raise refuse(f"The delivery date {day.isoformat()} is in the past.")
    return day.isoformat()


def _supplier(db: Db, what: str) -> str:
    return db.need("suppliers", what, "SupplierName", noun="supplier")["Supplier"] if what else ""


def _only(found: list[Record], what: str, noun: str, key: str, name: str) -> Record:
    """The one that was found. When there are several, asks which one is meant."""
    if len(found) == 1:
        return found[0]
    labels = [f"{r[key]} {r[name]}" for r in found[:8]]
    raise not_found(f"{len(found)} {noun}s match '{what}'. Say which one you mean.", labels)


def _material(db: Db, what: str) -> Record:
    """A material by number or words from its name. A product wins over the parts that are named after it."""
    name = f"contoso {what.strip()}".casefold().removesuffix("s")
    found = [m for m in db.rows("materials") if what.strip() and _has(what, m["Material"], m["MaterialName"])]
    found = [m for m in found if m["MaterialName"].casefold() == name] or found
    if not found:
        return db.need("materials", what, "MaterialName", noun="material")
    return _only(found, what, "material", "Material", "MaterialName")


def _one(db: Db, table: str, what: str, fits: Callable[[Record], object] = bool) -> Record:
    """The document that is meant, by number or by words. Among several, those that can take this step win."""
    noun, key, *fields = NAMED_BY[table]
    named = [r for r in db.rows(table) if what.strip() and _has(what, r[key], *(r[f] for f in fields))]
    found = [r for r in named if fits(r)] or named
    if not found:
        return db.need(table, what, *fields, noun=noun)
    return _only(found, what, noun, key, fields[0])


def _item(db: Db, order: Record, what: str) -> Record:
    """An item by number or text. Without either, the only one that is still open."""
    items = db.rows("purchase_order_items", PurchaseOrder=order["PurchaseOrder"])
    if what.strip().isdigit():
        found = [i for i in items if int(i["PurchaseOrderItem"]) == int(what)]
    elif what.strip():
        found = [i for i in items if _has(what, i["Material"], i["PurchaseOrderItemText"])]
    else:
        found = items if len(items) == 1 else [i for i in items if not i["IsCompletelyDelivered"]]
    if len(found) != 1:
        labels = [f"{i['PurchaseOrderItem']} {i['PurchaseOrderItemText']}" for i in items]
        raise not_found(f"Say which item of {order['PurchaseOrder']} you mean.", labels)
    return found[0]


def _is_open(order: Record) -> bool:
    """Released, and still waiting for goods."""
    released = order["PurchaseOrderStatus"] not in (IN_APPROVAL, REJECTED)
    return released and order["GoodsReceiptStatus"] != "Completely Delivered"


def _open(item: Record) -> int:
    return item["OrderQuantity"] - item["GoodsReceiptQuantity"]


def _late(db: Db, item: Record) -> int:
    """Days past the delivery date while something is still missing."""
    days = (db.today - date.fromisoformat(item["ScheduleLineDeliveryDate"])).days
    return 0 if item["IsCompletelyDelivered"] else max(0, days)


def _listed(db: Db, order: Record) -> Record:
    """A purchase order as a line in a list, with how late its goods are."""
    items = db.rows("purchase_order_items", PurchaseOrder=order["PurchaseOrder"])
    late = max(_late(db, i) for i in items) if _is_open(order) else 0
    return _short({**_short(order, SHORT_ORDER), "DaysOverdue": late or None})


def _coming(db: Db, material: str) -> list[Record]:
    """Order items that still bring this material, the next one first. Rejected orders bring nothing."""
    found = []
    for item in db.rows("purchase_order_items", Material=material, IsCompletelyDelivered=False):
        order = db.get("purchase_orders", item["PurchaseOrder"])
        if order["PurchaseOrderStatus"] != REJECTED:
            found.append({**item, **pick(order, "SupplierName", "PurchaseOrderStatus"), "OpenQuantity": _open(item)})
    return sorted(found, key=lambda i: i["ScheduleLineDeliveryDate"])


def _requested(db: Db, material: str) -> list[Record]:
    """Requisitions for a material that nobody has ordered or rejected yet."""
    found = db.rows("purchase_requisitions", Material=material, PurchaseOrder="")
    return [r for r in found if r["PurchaseRequisitionStatus"] != REJECTED]


def _stock(db: Db, item: Record) -> Record:
    """What a plant holds of an item. Each material has one storage location there."""
    return db.rows("stock", Material=item["Material"], Plant=item["Plant"])[0]


def _need(db: Db, material: str) -> Record | None:
    """How many of a part production needs, for which order and from when."""
    for order in db.rows("production_orders"):
        for part in order["Components"]:
            if part["Material"] == material:
                about = _short(order, "ManufacturingOrder ManufacturingOrderText ScheduledStartDate")
                return {**about, "Needed": part["RequiredQuantity"]}
    return None


def _coverage(db: Db, need: Record, held: int, supply: list[tuple[str, int, str]]) -> str:
    """Whether production gets enough of a part in time, in a few words. Supply is day, quantity and document."""
    left, then = need["Needed"] - held, ""
    for day, pieces, document in sorted(supply):
        if left > 0 and db.today.isoformat() <= day <= need["ScheduledStartDate"]:
            left, then = left - pieces, f"Complete on {day} with {document}"
    return f"{left:,} missing" if left > 0 else then or "In stock"


def _match(db: Db, invoice: Record) -> Record:
    """Order, goods receipt and invoice side by side."""
    item = db.get("purchase_order_items", invoice["PurchaseOrder"] + invoice["PurchaseOrderItem"])
    pieces, amount = invoice["QuantityInPurchaseOrderUnit"], invoice["InvoiceGrossAmount"]
    agreed = round(pieces * item["NetPriceAmount"], 2)
    return {
        **_short(item, "PurchaseOrder PurchaseOrderItem Material PurchaseOrderItemText OrderQuantity"),
        "GoodsReceiptQuantity": item["GoodsReceiptQuantity"],
        "InvoiceQuantity": pieces,
        "OrderPrice": item["NetPriceAmount"],
        "InvoicePrice": round(amount / pieces, 4),
        "PriceVarianceAmount": round(amount - agreed, 2),
        "PriceVarianceInPercent": round(100 * (amount / agreed - 1), 1),
    }


# ---- Tools that look things up ---------------------------------------------------------------------------------------


@system.read("My Inbox")
def get_my_inbox(db: Db) -> Record:
    """List what waits for the signed-in person's decision in My Inbox: purchase orders to release and blocked supplier
    invoices to clear, the most urgent first. Use this for "what do I have to approve?"."""
    tasks = []
    for order in db.rows("purchase_orders", NextApprover=db.me.name):
        items = db.rows("purchase_order_items", PurchaseOrder=order["PurchaseOrder"])
        start = min(_plus(i["ScheduleLineDeliveryDate"], -i["PlannedDeliveryDurationInDays"]) for i in items)
        task = {"TaskTitle": f"Release purchase order {order['PurchaseOrder']}", "CompletionDeadline": start}
        later = [s["Approver"] for s in order["ApprovalSteps"] if s["Decision"] == "Open"]
        tasks.append(_short({**task, **_short(order, f"{SHORT_ORDER} CreatedByUser Note"), "ThenReleasedBy": later}))
    for invoice in db.rows("supplier_invoices", ProcessorName=db.me.name, PaymentStatus=BLOCKED):
        title = f"Clear blocked invoice {invoice['SupplierInvoiceIDByInvcgParty']}"
        task = {"TaskTitle": title, "CompletionDeadline": invoice["NetDueDate"]}
        tasks.append({**task, **_short(invoice, f"{SHORT_INVOICE} Note")})
    tasks.sort(key=lambda t: t["CompletionDeadline"])
    return {"Processor": db.me.name, "ReleaseLimitInUSD": _limit(db.me), "OpenTasks": len(tasks), "Tasks": tasks}


@system.read("List purchase orders")
def list_purchase_orders(
    db: Db,
    supplier: Annotated[str, "Only orders to this supplier, by name or number."] = "",
    material: Annotated[str, "Only orders for this, by material number, name or part of the item text."] = "",
    status: Annotated[str, f"Only this status: {', '.join(STATUSES)}."] = "",
    overdue_only: Annotated[bool, "Only orders with goods that should have arrived already."] = False,
) -> Record:
    """Find purchase orders by supplier, material or status, or only those with an overdue delivery, newest first. Use
    get_purchase_order for the items, releases and history of one order."""
    wanted, found = _supplier(db, supplier), []
    for order in reversed(db.rows("purchase_orders")):
        items = db.rows("purchase_order_items", PurchaseOrder=order["PurchaseOrder"])
        line = _listed(db, order)
        if (
            wanted in ("", order["Supplier"])
            and _has(material, *(f"{i['Material']} {i['PurchaseOrderItemText']}" for i in items))
            and status.strip().casefold() in ("", order["PurchaseOrderStatus"].casefold())
            and ("DaysOverdue" in line or not overdue_only)
        ):
            found.append(line)
    return {"Total": len(found), "PurchaseOrders": found[:15]}


@system.read("Get purchase order")
def get_purchase_order(db: Db, purchase_order: Annotated[str, WHICH_ORDER]) -> Record:
    """Get one purchase order with its items, delivery dates, release steps, goods receipts and invoices. Use this to
    find out what was ordered at which price, what is still open and who has to release it."""
    order = _one(db, "purchase_orders", purchase_order)
    receipts = db.rows("material_documents", PurchaseOrder=order["PurchaseOrder"])
    invoices = db.rows("supplier_invoices", PurchaseOrder=order["PurchaseOrder"])
    items = []
    for i in db.rows("purchase_order_items", PurchaseOrder=order["PurchaseOrder"]):
        due, agreed = (date.fromisoformat(i[f]) for f in ("ScheduleLineDeliveryDate", "SchedLineStscDeliveryDate"))
        billed = [x for x in invoices if x["PurchaseOrderItem"] == i["PurchaseOrderItem"]]
        more = {"OpenQuantity": _open(i), "InvoicedQuantity": sum(x["QuantityInPurchaseOrderUnit"] for x in billed)}
        more |= {"DaysOverdue": _late(db, i), "DaysAfterAgreedDate": (due - agreed).days}
        items.append({**_short(without(i, "PurchaseOrderItemUniqueID", "PurchaseOrder")), **more})
    receipt = "PostingDate MaterialDocument PurchaseOrderItem QuantityInEntryUnit EntryUnit CreatedByUser"
    invoice = "PostingDate SupplierInvoice SupplierInvoiceIDByInvcgParty InvoiceGrossAmount PaymentStatus"
    return {
        **_short(order),
        "to_PurchaseOrderItem": items,
        "GoodsReceipts": [_short(d, receipt) for d in receipts],
        "SupplierInvoices": [_short(i, f"{invoice} BlockingReason") for i in invoices],
    }


@system.read("List purchase requisitions")
def list_purchase_requisitions(
    db: Db,
    requisitioner: Annotated[str, 'Only requisitions of this person. "me" means the signed-in person.'] = "",
    material: Annotated[str, "Only requisitions for this, by material number, name or part of the text."] = "",
    without_order: Annotated[bool, "Only requisitions that no purchase order covers yet."] = False,
) -> Record:
    """List purchase requisitions with their status, value, who asked for them and the purchase order that followed.
    Use this for "what happened to my request?" or to see what purchasing still has to order."""
    who = db.person(requisitioner).name if requisitioner else ""
    found = [
        _short(without(r, "PurchaseRequisitionItem", "AccountAssignmentCategory", "GLAccount"))
        for r in reversed(db.rows("purchase_requisitions"))
        if who in ("", r["RequisitionerName"])
        and _has(material, r["Material"], r["PurchaseRequisitionItemText"])
        and not (without_order and (r["PurchaseOrder"] or r["PurchaseRequisitionStatus"] == REJECTED))
    ]
    return {"Total": len(found), "PurchaseRequisitions": found[:15]}


@system.read("Get material stock")
def get_material_stock(
    db: Db,
    material: Annotated[
        str, "Material number, name or part of it. Room Bar 2 finds all its parts. Leave empty for what runs low."
    ] = "",
) -> Record:
    """Show the stock of materials by plant and storage location: unrestricted, in quality inspection and reserved, with
    what is on order and whether production gets enough in time. Use this for "how many do we have?" and to check all
    parts of a product."""
    found = []
    for m in db.rows("materials"):
        places = db.rows("stock", Material=m["Material"])
        totals = {kind: sum(s[kind] for s in places) for kind in STOCK_TYPES}
        entry = {**_short(m, "Material MaterialName"), **totals, "SafetyStockQuantity": m["SafetyStockQuantity"] or ""}
        low = m["SafetyStockQuantity"] > max(0, totals["AvailableStock"])
        coming, asked = _coming(db, m["Material"]), _requested(db, m["Material"])
        supply = [
            (r["DeliveryDate"], r["RequestedQuantity"], f"{r['PurchaseRequisition']}, not ordered") for r in asked
        ]
        for i in coming:
            document = i["PurchaseOrder"] + (", not released" if i["PurchaseOrderStatus"] == IN_APPROVAL else "")
            supply.append((i["ScheduleLineDeliveryDate"], i["OpenQuantity"], document))
        need = _need(db, m["Material"])
        if need:
            held = totals["UnrestrictedStock"] + totals["QualityInspectionStock"]
            entry |= {"Production": need, "Coverage": _coverage(db, need, held, supply)}
            low = low or "missing" in entry["Coverage"]
        entry["OnOrder"] = [_short(i, COMING) for i in coming]
        entry["Requested"] = [_short(r, "PurchaseRequisition RequestedQuantity DeliveryDate") for r in asked]
        if len(places) == 1:
            entry |= pick(places[0], "Plant", "PlantName", "StorageLocation", "StorageLocationName")
        else:
            entry["StorageLocations"] = [without(s, "Key", "Material", "MaterialName") for s in places]
        if _has(material, m["Material"], m["MaterialName"]) if material.strip() else low:
            found.append(_short(entry))
    if not found and material.strip():
        _material(db, material)
    if len(found) == 1:
        moves = sorted(db.rows("material_documents", Material=found[0]["Material"]), key=lambda d: d["PostingDate"])
        found[0]["LatestGoodsMovements"] = [_short(without(d, "Material")) for d in moves[:-6:-1]]
    return {"Total": len(found), "Materials": found[:15]}


@system.read("Stock/requirements list")
def get_stock_requirements_list(
    db: Db, material: Annotated[str, "Material number or name, for example CD-40 or Desk Dock."]
) -> Record:
    """Show step by step what comes in and what goes out for one material, and how much is left after each step: stock,
    purchase orders, requisitions, sales orders and production (MD04). Use this for "when can we ship again?" and "do we
    have enough?"."""
    found, today = _material(db, material), db.today.isoformat()
    number, lines = found["Material"], []
    for i in _coming(db, number):
        late, waits = _late(db, i), i["PurchaseOrderStatus"] == IN_APPROVAL
        note = f"{late} days overdue, not counted without a new date" if late else "Not released yet" if waits else ""
        element = f"{i['PurchaseOrder']}/{i['PurchaseOrderItem']}"
        row = (i["ScheduleLineDeliveryDate"], "POitem", element, i["Plant"], i["SupplierName"])
        lines.append((*row, i["OpenQuantity"], note))
    for r in _requested(db, number):
        note = f"Waits for {r['NextApprover']}" if r["NextApprover"] else ""
        row = (r["DeliveryDate"], "PurRqs", r["PurchaseRequisition"], r["Plant"], r["SupplierName"])
        lines.append((*row, r["RequestedQuantity"], note))
    for o in db.rows("sales_orders"):
        for i in o["to_Item"]:
            left = i["RequestedQuantity"] - i["DeliveredQuantity"]
            if i["Material"] == number and left:
                note = f"Delivery block: {o['DeliveryBlockReasonText']}" if o["DeliveryBlockReason"] else ""
                row = (o["RequestedDeliveryDate"], "CusOrd", f"{o['SalesOrder']}/{i['SalesOrderItem']}", i["Plant"])
                lines.append((*row, o["SoldToPartyName"], -left, note))
    for o in db.rows("production_orders"):
        about = (o["ManufacturingOrder"], "1710", o["ManufacturingOrderText"])
        if o["Material"] == number:
            lines.append((o["ScheduledEndDate"], "PrdOrd", *about, o["TotalQuantity"], ""))
        for part in o["Components"]:
            if part["Material"] == number:
                lines.append((o["ScheduledStartDate"], "OrdRes", *about, -part["RequiredQuantity"], ""))
    left = sum(s["UnrestrictedStock"] + s["QualityInspectionStock"] for s in db.rows("stock", Material=number))
    rows, since, covered, lowest = [(today, "Stock", "", "", "", None, "", left)], "", "", 0
    for line in sorted(lines, key=lambda x: (x[0], x[5] < 0)):
        left += 0 if "overdue" in line[6] else line[5]
        rows.append((*line, left))
        if left < 0:
            since, covered, lowest = since or max(today, line[0]), "", min(lowest, left)
        elif since:
            covered = covered or line[0]
    names = "MRPElementAvailyOrRqmtDate MRPElementCategoryName MRPElement MRPPlant MRPElementBusinessPartnerName "
    names += "MRPElementOpenQuantity ExceptionMessageText MRPAvailableQuantity"
    short = {"From": since, "LargestShortage": -lowest, "CoveredAgainOn": covered or "Nothing on order covers it"}
    return {
        **_short(found, "Material MaterialName PlannedDeliveryDurationInDays"),
        "Shortage": short if since else "None",
        "SupplyDemandItems": [_short(r) for r in _table(names, rows)],
    }


@system.read("List supplier invoices")
def list_supplier_invoices(
    db: Db,
    supplier: Annotated[str, "Only invoices from this supplier, by name or number."] = "",
    blocked_only: Annotated[bool, "Only invoices with a payment block."] = False,
    due_within_days: Annotated[int | None, "Only unpaid invoices due in so many days, overdue ones included."] = None,
) -> Record:
    """List supplier invoices with amount, due date, payment status and blocking reason, the next one due first and paid
    ones last. Use this for "what is blocked for payment?" or "what do we have to pay soon?"."""
    wanted = _supplier(db, supplier)
    until = _plus(db.today.isoformat(), due_within_days) if due_within_days is not None else ""
    found = [
        i
        for i in db.rows("supplier_invoices")
        if wanted in ("", i["InvoicingParty"])
        and (i["BlockingReason"] or not blocked_only)
        and (not until or (i["PaymentStatus"] != CLEARED and i["NetDueDate"] <= until))
    ]
    found.sort(key=lambda i: (i["PaymentStatus"] == CLEARED, i["NetDueDate"]))
    return {"Total": len(found), "SupplierInvoices": [_short(i, SHORT_INVOICE) for i in found[:15]]}


@system.read("Get supplier invoice")
def get_supplier_invoice(db: Db, supplier_invoice: Annotated[str, WHICH_INVOICE]) -> Record:
    """Get one supplier invoice and compare it with the purchase order and the goods receipt. Use this to explain why an
    invoice is blocked for payment, by how much it differs, and what would release it."""
    invoice = _one(db, "supplier_invoices", supplier_invoice, lambda i: i["BlockingReason"])
    ways = {
        "Price": "Somebody accepts the higher price and says why, or the supplier sends a credit memo.",
        "Quantity": "A goods receipt for what is missing, or a credit memo from the supplier.",
        "Quality": f"The quality inspection ends, and {invoice['ProcessorName']} accepts the goods.",
        "Manual": f"{invoice['ProcessorName']} set the block by hand and has to remove it.",
    }
    late = (db.today - date.fromisoformat(invoice["NetDueDate"])).days if invoice["PaymentStatus"] != CLEARED else 0
    more = {"DaysPastDue": late if late > 0 else None, "WhatReleasesIt": ways.get(invoice["BlockingReason"])}
    return _short({**invoice, **more, "to_SuplrInvcItemPurOrdRef": [_match(db, invoice)]})


@system.read("List sales orders")
def list_sales_orders(
    db: Db,
    customer: Annotated[str, "Only orders of this customer. A sales order number or reference works too."] = "",
    material: Annotated[str, "Only orders with this material, by number or name."] = "",
    blocked_only: Annotated[bool, "Only orders with a delivery block."] = False,
) -> Record:
    """List sales orders with requested date, value, delivery block, credit status and items, the oldest open date
    first. Blocked orders show the stock that could fill them and, if it is too little, the next delivery from a
    supplier. Use this for "which orders can't ship, and why?"."""
    number, found = _material(db, material)["Material"] if material else "", []
    for o in db.rows("sales_orders"):
        if (
            not _has(customer, o["SoldToPartyName"], o["SalesOrder"], o["PurchaseOrderByCustomer"])
            or (blocked_only and not o["DeliveryBlockReason"])
            or (number and all(i["Material"] != number for i in o["to_Item"]))
        ):
            continue
        items = []
        for i in o["to_Item"]:
            item = dict(i)
            if o["DeliveryBlockReason"]:
                item["AvailableStock"] = _stock(db, i)["AvailableStock"]
                coming = _coming(db, i["Material"])
                if item["AvailableStock"] < i["RequestedQuantity"] and coming:
                    item["NextReceipt"] = _short(coming[0], COMING)
            items.append(item)
        found.append({**_short(without(o, "SalesOrderType", "SalesOrganization", "SoldToParty")), "to_Item": items})
    found.sort(key=lambda o: (o["DeliveryStatus"] == "Completely Delivered", o["RequestedDeliveryDate"]))
    return {"Total": len(found), "SalesOrders": found[:10]}


@system.read("Cost center report")
def get_cost_center_report(
    db: Db, cost_center: Annotated[str, "Cost center by number or name. Leave empty for the person's own."] = ""
) -> Record:
    """Compare plan, actual costs and commitments of a cost center for the current fiscal year, by G/L account, with
    what is still available. Commitments are open orders and requisitions. Use this for "how much is left?"."""
    centers = [] if cost_center else db.rows("cost_centers", CostCtrResponsiblePersonName=db.me.name)
    reports = []
    for center in centers or [db.need("cost_centers", cost_center, "CostCenterName", noun="cost center")]:
        number, rate = center["CostCenter"], IN_USD[center["CompanyCodeCurrency"]]
        commitments = [
            (f"{i['PurchaseOrder']}/{i['PurchaseOrderItem']}", i["PurchaseOrderItemText"], i["GLAccount"])
            + (round(_usd(_open(i) * i["NetPriceAmount"], i["DocumentCurrency"]) / rate, 2),)
            for i in db.rows("purchase_order_items", CostCenter=number, IsCompletelyDelivered=False)
            if db.get("purchase_orders", i["PurchaseOrder"])["PurchaseOrderStatus"] != REJECTED
        ] + [
            (r["PurchaseRequisition"], r["PurchaseRequisitionItemText"], r["GLAccount"])
            + (round(_usd(r["ItemNetAmount"], r["PurReqnItemCurrency"]) / rate, 2),)
            for r in db.rows("purchase_requisitions", CostCenter=number, PurchaseOrder="")
            if r["PurchaseRequisitionStatus"] != REJECTED
        ]
        rows = (
            (line["GLAccount"], ACCOUNTS[line["GLAccount"]], line["PlanAmount"], line["ActualAmount"])
            + (round(sum(amount for _, _, account, amount in commitments if account == line["GLAccount"]), 2),)
            for line in db.rows("cost_lines", CostCenter=number)
        )
        names = "GLAccount GLAccountName PlanAmount ActualAmount CommitmentAmount"
        accounts = _table(names, rows)
        totals = {name: round(sum(a[name] for a in accounts), 2) for name in names.split()[2:]}
        for row in (totals, *accounts):
            left = row["PlanAmount"] - row["ActualAmount"] - row["CommitmentAmount"]
            row["AvailableAmount"] = round(left, 2)
        largest = _table("Document Text GLAccount Amount", sorted(commitments, key=lambda c: -c[3])[:8])
        reports.append({**center, **totals, "GLAccounts": accounts, "OpenCommitments": largest})
    return {"FiscalYear": str(db.today.year), "UpTo": db.today.isoformat(), "CostCenters": reports}


@system.read("Find suppliers")
def find_suppliers(
    db: Db, name: Annotated[str, "Name or number of a supplier, or what it delivers. Leave empty for all."] = ""
) -> Record:
    """Find suppliers by name or by what they deliver, with contact, payment terms and evaluation score. A single match
    also shows its open orders, late deliveries and blocked invoices. Use this before a talk with a supplier."""
    found = [s for s in db.rows("suppliers") if _has(name, s["Supplier"], s["SupplierName"], s["SupplierProfile"])]
    if not found:
        raise not_found(f"No supplier matches '{name}'.", [s["SupplierName"] for s in db.rows("suppliers")])
    if len(found) > 1:
        fields = "Supplier SupplierName SupplierProfile CityName PaymentTerms SupplierEvaluationScore"
        return {"Total": len(found), "Suppliers": [_short(s, fields) for s in found]}
    number = found[0]["Supplier"]
    orders = [
        without(_listed(db, o), "SupplierName")
        for o in db.rows("purchase_orders", Supplier=number)
        if o["PurchaseOrderStatus"] != REJECTED and o["GoodsReceiptStatus"] != "Completely Delivered"
    ]
    blocked = db.rows("supplier_invoices", InvoicingParty=number, PaymentStatus=BLOCKED)
    return {
        **found[0],
        "OpenPurchaseOrders": orders,
        "BlockedInvoices": [_short(without(i, "SupplierName"), SHORT_INVOICE) for i in blocked],
    }


# ---- Tools that change something -------------------------------------------------------------------------------------


@system.write("Create purchase requisition")
def create_purchase_requisition(
    db: Db,
    material: Annotated[str, "Material number or name, such as CD-40 or Desk Dock. Otherwise a short text."],
    quantity: Annotated[int, "How many pieces."],
    delivery_date: Annotated[str, "When it is needed, as YYYY-MM-DD."],
    price: Annotated[float, "Expected price for one. Only for something without a material number."] = 0,
    cost_center: Annotated[str, "Who pays, by number or name. Only for something without a material number."] = "",
    supplier: Annotated[str, "Desired supplier. Leave empty for the usual one."] = "",
    note: Annotated[str, "Why it is needed. Purchasing and the approver read it."] = "",
) -> Record:
    """Create a purchase requisition, which asks purchasing to order something. A material brings its price, supplier
    and plant along. Anything else needs a price and a cost center. Up to 5,000 dollars it is released at once, above
    that somebody has to approve it."""
    day, usual = _date(db, delivery_date), db.today.isoformat()
    if quantity < 1 or price < 0:
        raise refuse("The requisition needs a quantity of at least 1, and a price can't be negative.")
    party = db.need("suppliers", supplier, "SupplierName", noun="supplier") if supplier else None
    if price and cost_center:
        center = db.need("cost_centers", cost_center, "CostCenterName", noun="cost center")
        what, owner = material.strip()[:40], center["CostCtrResponsiblePersonName"]
        currency = party["PurchaseOrderCurrency"] if party else center["CompanyCodeCurrency"]
        costs = (price, currency, center["CostCenter"], "65500000")
    else:
        if not any(_has(material, m["Material"], m["MaterialName"]) for m in db.rows("materials")):
            raise refuse(f"'{material}' has no material number. Add a price and the cost center that pays for it.")
        m = _material(db, material)
        if m["MaterialType"] == "FERT":
            raise refuse(f"{m['Material']} is made in Louisville, not bought. Ask Lee Gu for a production order.")
        what, owner, usual = m["Material"], m["ResponsiblePersonName"], _plus(usual, m["PlannedDeliveryDurationInDays"])
        party = party or db.need("suppliers", m["SupplierName"], "SupplierName")
        costs = (price or m["StandardPrice"], "USD", "", "")
    small = _usd(quantity * costs[0], costs[1]) <= 5_000
    approver = "" if small else owner if owner != db.me.name else db.me.manager or "Amira Haddad"
    number = str(db.next_number("purchase_requisitions", 10001800))
    status = "Approved" if small else IN_APPROVAL
    rest = (db.today.isoformat(), day, db.me.name, party["SupplierName"] if party else "", status, approver, "")
    requisition = _requisition(db, number, what, quantity, *costs, *rest, note.strip())
    db.add("purchase_requisitions", number, requisition)
    then = f"{approver} has to approve it first." if approver else "It is released, so purchasing can order it."
    result = {
        "message": f"Created purchase requisition {number}. {then}",
        "PurchaseRequisition": _short(requisition),
        "AlreadyOnOrder": [_short(i, COMING) for i in _coming(db, what)],
        "Warning": f"With the usual delivery time, {usual} is more realistic." if day < usual else "",
    }
    return _short(result)


def _my_turn(db: Db, what: str) -> tuple[Record, list[Record], Record]:
    """An order that waits for the signed-in person, its release steps and theirs. Otherwise says who has decided."""
    order = _one(db, "purchase_orders", what, lambda o: o["NextApprover"] == db.me.name)
    number, steps = order["PurchaseOrder"], [dict(s) for s in order["ApprovalSteps"]]
    if order["PurchaseOrderStatus"] != IN_APPROVAL:
        last = [s for s in steps if s["Decision"] != "Open"][-1]
        done = f"{number} was already {last['Decision'].lower()} by {last['Approver']} on {last['DecisionDate']}."
        again = "Change the order to start a new approval." if last["Decision"] == REJECTED else "Once is enough."
        raise refuse(f"{done} {again}", ApprovalSteps=steps)
    if order["NextApprover"] != db.me.name:
        raise refuse(f"{number} waits for {order['NextApprover']}. Only they can decide now.", ApprovalSteps=steps)
    return order, steps, next(s for s in steps if s["Decision"] == "Waiting")


@system.write("Release purchase order")
def release_purchase_order(
    db: Db,
    purchase_order: Annotated[str, WHICH_ORDER],
    note: Annotated[str, "Decision note for the buyer. Optional."] = "",
) -> Record:
    """Release a purchase order that waits for the signed-in person. After the last release it goes to the supplier. An
    order above the person's release limit needs one more release afterwards."""
    order, steps, mine = _my_turn(db, purchase_order)
    mine |= _short({"Decision": "Released", "DecisionDate": db.today.isoformat(), "Note": note.strip()})
    following = next((s for s in steps if s["Decision"] == "Open"), None)
    if following:
        following["Decision"] = "Waiting"
        then = f"It is above your limit of {_limit(db.me):,} USD, so {following['Approver']} has to release it too."
        fields = {"NextApprover": following["Approver"]}
    else:
        then = f"It goes to {db.get('suppliers', order['Supplier'])['ContactPersonName']} at {order['SupplierName']}."
        fields = {"NextApprover": "", "PurchaseOrderStatus": SENT}
    changed = _sync(db, order["PurchaseOrder"], ApprovalSteps=steps, **fields)
    return {
        "message": f"Released {order['PurchaseOrder']}. {then}",
        "PurchaseOrder": _short(changed, f"{SHORT_ORDER} ApprovalSteps"),
    }


@system.write("Reject purchase order")
def reject_purchase_order(
    db: Db,
    purchase_order: Annotated[str, WHICH_ORDER],
    reason: Annotated[str, "Why it is rejected. The buyer who created the order reads it."],
) -> Record:
    """Reject a purchase order that waits for the signed-in person. It needs a reason, goes back to the buyer and never
    reaches the supplier. Changing the order later starts a new approval."""
    order, steps, mine = _my_turn(db, purchase_order)
    if len(reason.strip()) < 5:
        raise refuse(f"A rejection needs a reason that helps {order['CreatedByUser']} to change the order.")
    mine |= {"Decision": REJECTED, "DecisionDate": db.today.isoformat(), "Note": reason.strip()}
    fields = {"ApprovalSteps": steps, "NextApprover": "", "PurchaseOrderStatus": REJECTED}
    changed = _sync(db, order["PurchaseOrder"], **fields)
    return {
        "message": f"Rejected {order['PurchaseOrder']}. {order['CreatedByUser']} gets your reason.",
        "PurchaseOrder": _short(changed, f"{SHORT_ORDER} ApprovalSteps"),
    }


@system.write("Change order item", idempotent=True)
def change_purchase_order_item(
    db: Db,
    purchase_order: Annotated[str, WHICH_ORDER],
    item: Annotated[str, "Item number such as 00010, or its material. Only needed when several items are open."] = "",
    delivery_date: Annotated[str, "New delivery date, as YYYY-MM-DD."] = "",
    quantity: Annotated[int | None, "New order quantity of the item. Not the difference."] = None,
) -> Record:
    """Change the delivery date or the quantity of an item in a purchase order. An order in approval can't be edited,
    and a quantity can't go below what has arrived. An order that gets more than 10 percent more expensive, or that was
    rejected, needs a new release."""
    order = _one(db, "purchase_orders", purchase_order, _is_open)
    number, status = order["PurchaseOrder"], order["PurchaseOrderStatus"]
    if status == IN_APPROVAL:
        raise refuse(f"{number} is in approval. Nobody can edit it until {order['NextApprover']} has decided.")
    line = _item(db, order, item)
    if line["IsCompletelyDelivered"]:
        raise refuse(f"Item {line['PurchaseOrderItem']} of {number} has arrived. There is nothing left to change.")
    if not delivery_date and quantity is None:
        raise refuse("Name a new delivery date or a new quantity.")
    new: Record = {"ScheduleLineDeliveryDate": _date(db, delivery_date)} if delivery_date else {}
    if quantity is not None:
        arrived = line["GoodsReceiptQuantity"]
        if quantity < max(1, arrived):
            raise refuse(f"{arrived:,} have arrived already, so the quantity has to be at least {max(1, arrived):,}.")
        value = round(quantity * line["NetPriceAmount"], 2)
        new |= {"OrderQuantity": quantity, "NetAmount": value, "IsCompletelyDelivered": quantity == arrived}
    changed = db.change("purchase_order_items", line["PurchaseOrderItemUniqueID"], **new)
    before, order = order["PurchaseOrderNetAmount"], _sync(db, number)
    then = f"{order['PurchasingGroupName']} tells {order['SupplierName']}."
    if status == REJECTED or order["PurchaseOrderNetAmount"] > 1.1 * before:
        value = _usd(order["PurchaseOrderNetAmount"], order["DocumentCurrency"])
        steps = _steps(db, value, _owner(db, line), order["CreatedByUser"])
        steps[0]["Decision"] = "Waiting"
        fields = {"NextApprover": steps[0]["Approver"], "PurchaseOrderStatus": IN_APPROVAL}
        order = _sync(db, number, ApprovalSteps=steps, **fields)
        then = f"The order needs a new release now, first by {order['NextApprover']}."
    return {
        "message": f"Changed item {line['PurchaseOrderItem']} of {number}. {then}",
        "Before": pick(line, *new),
        "After": pick(changed, *new),
        "PurchaseOrder": _listed(db, order),
    }


@system.write("Post goods receipt")
def post_goods_receipt(
    db: Db,
    purchase_order: Annotated[str, WHICH_ORDER],
    quantity: Annotated[int | None, "How many arrived. Leave empty when everything that was open arrived."] = None,
    item: Annotated[str, "Item number such as 00010, or its material. Only needed when several items are open."] = "",
    delivery_note: Annotated[str, "Number on the supplier's delivery note. Optional."] = "",
) -> Record:
    """Post a goods receipt for a purchase order, with movement type 101. It creates a material document, raises the
    stock or charges the cost center, and names the sales orders and invoices that can move on. It never takes more than
    is open."""
    order = _one(db, "purchase_orders", purchase_order, _is_open)
    number, who = order["PurchaseOrder"], order["NextApprover"] or order["CreatedByUser"]
    if order["PurchaseOrderStatus"] in (IN_APPROVAL, REJECTED):
        raise refuse(f"{number} isn't released, so nothing can be received for it. It is with {who} now.")
    line = _item(db, order, item)
    pending, unit = _open(line), line["PurchaseOrderQuantityUnit"]
    arrived = pending if quantity is None else quantity
    if not pending:
        raise refuse(f"Item {line['PurchaseOrderItem']} of {number} has arrived completely already.")
    if arrived < 1:
        raise refuse("A goods receipt needs a quantity of at least 1.")
    if arrived > pending:
        over = f"PU ordered quantity exceeded by {arrived - pending:,} {unit} (M7 022)."
        raise refuse(f"{over} Post the {pending:,} that are open, or change the order quantity first.", Open=pending)
    received = line["GoodsReceiptQuantity"] + arrived
    fields = {"GoodsReceiptQuantity": received, "IsCompletelyDelivered": arrived == pending}
    db.change("purchase_order_items", line["PurchaseOrderItemUniqueID"], **fields)
    order = _sync(db, number)
    key = db.next_number("material_documents", 5000000301)
    document = _document(key, db.today.isoformat(), "101", line, arrived, db.me.name, delivery_note.strip())
    db.add("material_documents", key, document)
    message = f"Posted material document {key}: {arrived:,} {unit} {line['PurchaseOrderItemText']}."
    result: Record = {"MaterialDocument": _short(document), "PurchaseOrder": _listed(db, order)}
    if line["Material"]:
        stock, inspected = _stock(db, line), db.get("materials", line["Material"])["InspectionIsRequired"]
        kinds = ("QualityInspectionStock",) if inspected else ("UnrestrictedStock", "AvailableStock")
        stock = db.change("stock", stock["Key"], **{kind: stock[kind] + arrived for kind in kinds})
        message += " Rosalind Meyer inspects them before anyone can use them." if inspected else ""
        result["Stock"] = without(stock, "Key", "MaterialName", "StorageLocationName")
        result["BlockedSalesOrdersThatNeedIt"] = [
            f"{o['SalesOrder']} {o['SoldToPartyName']}, {i['RequestedQuantity']} {unit}"
            for o in db.rows("sales_orders", DeliveryBlockReason="03")
            for i in o["to_Item"]
            if i["Material"] == line["Material"]
        ]
    else:
        cost = db.get("cost_lines", f"{line['CostCenter']}/{line['GLAccount']}")
        currency = db.get("cost_centers", line["CostCenter"])["CompanyCodeCurrency"]
        value = round(_usd(arrived * line["NetPriceAmount"], line["DocumentCurrency"]) / IN_USD[currency], 2)
        db.change("cost_lines", cost["Key"], ActualAmount=round(cost["ActualAmount"] + value, 2))
        message += f" Cost center {line['CostCenter']} is charged {value:,.2f} {currency}."
    result["InvoicesToReleaseNow"] = [
        i["SupplierInvoiceIDByInvcgParty"]
        for i in db.rows("supplier_invoices", PurchaseOrder=number, BlockingReason="Quantity")
        if i["QuantityInPurchaseOrderUnit"] <= received
    ]
    return _short({"message": message, **result})


@system.write("Release blocked invoice")
def release_supplier_invoice(
    db: Db,
    supplier_invoice: Annotated[str, WHICH_INVOICE],
    explanation: Annotated[str, "Why the difference is accepted. Required for a price difference."] = "",
) -> Record:
    """Release a blocked supplier invoice, so that the next payment run pays it. A price difference needs an explanation
    and has to be within the person's limit. A quantity block needs the goods receipt first."""
    invoice = _one(db, "supplier_invoices", supplier_invoice, lambda i: i["BlockingReason"])
    name, reason, who = invoice["SupplierInvoiceIDByInvcgParty"], invoice["BlockingReason"], invoice["ProcessorName"]
    match, currency = _match(db, invoice), invoice["DocumentCurrency"]
    missing, variance = match["InvoiceQuantity"] - match["GoodsReceiptQuantity"], match["PriceVarianceAmount"]
    limit = 100_000 if db.me.job == "Chief Financial Officer" else 2_500 if db.me.level >= 6 else 500
    no = ""
    if not reason:
        no = f"{name} isn't blocked. Its payment status is {invoice['PaymentStatus']}."
    elif reason == "Manual" and who != db.me.name:
        no = f"{who} blocked {name} by hand and has to remove the block. The reason: {invoice['Note']}"
    elif reason == "Quality":
        no = f"The goods on {name} are still in quality inspection. {who} has to accept them first."
    elif reason == "Quantity" and missing > 0:
        no = f"{missing:,} pieces on {name} haven't arrived. Post their goods receipt first, or ask for a credit memo."
    elif reason == "Price" and _usd(variance, currency) > limit:
        no = f"The difference of {variance:,.2f} {currency} is above your limit of {limit:,} USD. Ask Amira Haddad."
    elif reason == "Price" and len(explanation.strip()) < 10:
        no = f"{name} charges {match['InvoicePrice']:.2f} instead of {match['OrderPrice']:.2f} for one, which makes "
        no += f"{variance:,.2f} {currency} more. Say why that is accepted."
    if no:
        raise refuse(no, Match=match)
    fields = dict.fromkeys(("PaymentBlockingReason", "BlockingReason", "ProcessorName"), "")
    note = f"Released by {db.me.name}. {explanation.strip()}".strip()
    changed = db.change("supplier_invoices", invoice["SupplierInvoice"], PaymentStatus=FREE, Note=note, **fields)
    run = _plus(db.today.isoformat(), (3 - db.today.weekday()) % 7)
    pays = f"The payment run on {run} pays {invoice['SupplierName']} {invoice['InvoiceGrossAmount']:,.2f} {currency}."
    return {"message": f"Released {name}. {pays}", "SupplierInvoice": _short(changed, f"{SHORT_INVOICE} Note")}


@system.write("Remove delivery block")
def remove_delivery_block(
    db: Db,
    sales_order: Annotated[str, "Sales order number such as 1002163, the customer's reference, or the customer."],
    reason: Annotated[str, "Why it can ship now. For missing export papers, the number of the declaration."] = "",
) -> Record:
    """Remove the delivery block from a sales order and reserve its stock, so that it can ship. Finance has to release a
    credit block first, and there has to be enough stock for everything on the order."""
    order = _one(db, "sales_orders", sales_order, lambda o: o["DeliveryBlockReason"])
    number, block = order["SalesOrder"], order["DeliveryBlockReason"]
    if not block:
        raise refuse(f"{number} has no delivery block. Its delivery status is {order['DeliveryStatus']}.")
    if order["TotalCreditCheckStatus"] == "B":
        raise refuse(f"{number} has a credit block, and only Finance can release that. {order['Note']}")
    if block == "04" and len(reason.strip()) < 5:
        raise refuse(f"{number} waits for export papers. Give the number of the export declaration as the reason.")
    after = {}
    for i in order["to_Item"]:
        stock, pieces = _stock(db, i), i["RequestedQuantity"]
        free = stock["AvailableStock"]
        if free < pieces:
            coming = [c for c in _coming(db, i["Material"]) if c["PurchaseOrderStatus"] != IN_APPROVAL]
            then = ""
            if coming:
                then = f" {coming[0]['OpenQuantity']:,} more come with {coming[0]['PurchaseOrder']}, due on "
                then += f"{coming[0]['ScheduleLineDeliveryDate']}. Post their goods receipt first."
            raise refuse(f"{number} needs {pieces} of {i['Material']}, and only {free} are available.{then}")
        after[stock["Key"]] = {"ReservedStock": stock["ReservedStock"] + pieces, "AvailableStock": free - pieces}
    for key, new in after.items():
        db.change("stock", key, **new)
    note = f"{db.me.name} removed the block for {BLOCKS[block].lower()}. {reason.strip()}".strip()
    changed = db.change("sales_orders", number, DeliveryBlockReason="", DeliveryBlockReasonText="", Note=note)
    return {
        "message": f"Removed the delivery block from {number}. The goods for {order['SoldToPartyName']} are reserved.",
        "SalesOrder": _short(without(changed, "SalesOrderType", "SalesOrganization", "SoldToParty")),
        "AvailableStockLeft": {key.split("/")[0]: new["AvailableStock"] for key, new in after.items()},
    }
