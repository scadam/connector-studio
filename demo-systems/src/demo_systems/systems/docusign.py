"""Docusign, as a demo: envelopes on their way from one signer to the next, and what signed agreements say."""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta
from typing import Annotated, Any

from .. import world
from ..kit import Answer, Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse
from ..world import NEW_HIRE, SEAT

CONFIDENTIAL = f"Confidentiality agreement: {world.CITY_POWER}"
LITWARE = "Supply agreement: Litware"
MOVERS = "Moving contract: London office, Consolidated Messenger"
OFFER = f"Offer letter: {NEW_HIRE}, {world.NEW_HIRE_JOB}"

system = System(
    id="docusign",
    product="Docusign",
    vendor="Docusign, Inc.",
    area="Documents and agreements",
    segment="both",
    about="Send agreements for signature, see who still has to sign, and look up what was agreed and what renews soon.",
    terms=(
        "An envelope holds documents and goes to its recipients in a routing order. Its status is created (a draft), "
        "sent, delivered (everybody has opened it), completed, declined or voided. Agreement Manager keeps the key "
        "terms of signed agreements. Signing always happens in Docusign itself and never through a tool, so say that "
        "when somebody asks you to sign."
    ),
    screens=(
        Screen(
            "Envelopes",
            "envelopes",
            (
                Column("Name", "emailSubject", under="to"),
                Column("Status", "status", "status"),
                Column("Waiting for", "waitingFor"),
                Column("Sender", "sender", "person"),
                Column("Last change", "lastModifiedDateTime", "date"),
                Column("Expires", "expireDateTime", "date"),
            ),
            sort="-lastModifiedDateTime",
        ),
        Screen(
            "Agreement Manager",
            "agreements",
            (
                Column("Agreement", "title", under="counterparty"),
                Column("Type", "type"),
                Column("Status", "status", "status"),
                Column("Effective", "effective_date", "date"),
                Column("Expires", "expiration_date", "date"),
                Column("Value", "value", "money", under="value_per"),
            ),
            sort="title",
        ),
        Screen(
            "Upcoming renewals",
            "agreements",
            (
                Column("Agreement", "title", under="counterparty"),
                Column("Notice by", "renewal_notice_date", "date"),
                Column("Renews on", "expiration_date", "date"),
                Column("Renewal owner", "renewal_owner", "person"),
                Column("Value", "value", "money", under="value_per"),
                Column("Latest note", "latest_note"),
            ),
            sort="renewal_notice_date",
            only={"renewal_type": "Auto-renew"},
        ),
        Screen(
            "Envelope history",
            "audit_events",
            (
                Column("Time", "logTime", "date"),
                Column("User", "userName"),
                Column("Action", "action"),
                Column("Activity", "message", under="emailSubject"),
                Column("Status", "status", "status"),
            ),
            sort="-logTime",
        ),
    ),
    asks=(
        Ask(
            "Which contracts renew or run out in the next 90 days, and by when do we have to decide?",
            "get_upcoming_renewals",
            {"days": 90},
        ),
        Ask("What is waiting for my signature?", "get_action_required"),
        Ask(
            "Has City Power & Light signed the confidentiality agreement?",
            "get_envelope",
            {"envelope": CONFIDENTIAL},
        ),
        Ask(
            "Remind Graham Holt. We can't send the penetration test before he signs.",
            "send_reminder",
            {
                "envelope": CONFIDENTIAL,
                "message": "Hello Graham, we can send you the penetration test as soon as this is signed.",
            },
        ),
        Ask(
            "Litware charged 5 percent more for speaker drivers. What does our contract say about price increases?",
            "get_agreement_details",
            {"agreement": LITWARE},
        ),
        Ask("Who has the movers' contract for London right now?", "get_envelope", {"envelope": MOVERS}),
        Ask(
            "Arjun Patel is on leave. Send the data processing agreement to Helena Ruiz instead.",
            "update_envelope_recipients",
            {
                "envelope": "Data processing agreement: Woodgrove Bank",
                "recipient": "Arjun Patel",
                "new_recipient": "Helena Ruiz",
            },
        ),
        Ask(
            "Prepare a confidentiality agreement for Greta Lindqvist at Fabrikam. Don't send it yet.",
            "create_envelope",
            {"template": "Confidentiality agreement", "recipients": {"Partner": "Greta Lindqvist"}},
        ),
        Ask("When did Maya Fischer sign her offer?", "list_audit_events", {"envelope": OFFER}),
        Ask(
            "Add a note to the Phone Company contract: we don't renew, and I tell them this week.",
            "add_agreement_note",
            {"agreement": "Mobile and internet", "note": "We don't renew. I tell Phyllis Harris this week."},
        ),
    ),
    skill=Skill(
        name="agreements-and-signatures",
        description=(
            "Use when the user asks about agreements or signatures in Docusign: what they have to sign, who still has "
            "to sign, what a contract says, what renews or runs out soon, or wants to send, correct, remind or void."
        ),
        body="""Help the person get agreements signed and know what was agreed.

## Find out

- "What do I have to sign?": call `get_action_required`. Start with what others have waited for the longest.
- "Is it signed yet?": call `get_envelope`. Say who has it now, since when, and who comes next.
- "Who did what, and when?": call `list_audit_events`.
- "What did we agree?": call `get_agreement_details`. Give the one term that answers the question first.
- "What renews soon?": call `get_upcoming_renewals`. Lead with the day by which they have to decide, not the end date.

An envelope is about signing. An agreement is about the terms of what was signed. Pick the one that fits.

## Change something

1. Look it up first, and call it by its subject.
2. Say what will change and who gets an email. Wait for the person to agree.
3. Call `create_envelope`, `send_envelope`, `send_reminder`, `update_envelope_recipients`, `void_envelope` or
   `add_agreement_note`.

A new envelope stays a draft until the person says to send it. Voiding is final and needs a reason that every recipient
will read, so ask for it. A completed envelope can't change. Offer a new one instead.

## Signing

Nobody can sign through you. If the person asks, say so, and ask them to open the envelope in Docusign.

## How to answer

- Lead with the answer, in one sentence. Then at most seven lines, each with a name and a date.
- Say "waiting for nine days" instead of only giving the date.
- Name the currency. Contracts here are in dollars, pounds, euros and more, so never add them up.""",
    ),
    tones={
        "created": "calm",
        "sent": "info",
        "delivered": "info",
        "completed": "ok",
        "declined": "stop",
        "voided": "stop",
        "Active": "ok",
        "Effective soon": "info",
        "Expiring soon": "warn",
        "Renewing soon": "warn",
        "Inactive": "calm",
    },
)

IN_PROCESS = ("sent", "delivered")
ON_TURN = ("sent", "delivered", "autoresponded")
SIGN_THERE = "Signing happens in Docusign and never through a tool. Open the envelope there to sign."
COMPANY_OF = {person: c.name for c in world.CUSTOMERS for person, _ in c.contacts} | {
    s.contact: s.name for s in world.SUPPLIERS
}

# Reminders go out every n days, and an envelope expires after n days. The last field of a role is who takes it when
# nobody says otherwise.
TEMPLATE_FIELDS = ("name", "description", "owner", "reminderFrequency", "expireAfter", "documents", "roles")
ROLE_FIELDS = ("routingOrder", "roleName", "recipientType", "default")
TEMPLATES = (
    ("Confidentiality agreement", "Mutual, for three years. Use it before you share anything that isn't public.",
     "Joni Sherman", 3, 120, (("Confidentiality agreement.pdf", 4),),
     ((1, "Partner", "signer", ""), (2, "Legal", "signer", "Joni Sherman"), (3, "Owner", "carbonCopy", "sender"))),
    ("Supply agreement", "Parts and materials from a supplier, with price list and quality terms.",
     "Daniel Osei", 5, 60,
     (("Supply agreement.pdf", 18), ("Price list.pdf", 3), ("Quality terms.pdf", 6)),
     ((1, "Supplier", "signer", ""), (2, "Procurement", "signer", "Daniel Osei"),
      (3, "Finance", "signer", "Amira Haddad"), (4, "Legal", "carbonCopy", "Joni Sherman"))),
    ("Order form", "What a customer orders, with prices and the terms for device care.",
     "Priya Raman", 7, 30, (("Order form.pdf", 5), ("Device care terms.pdf", 7)),
     ((1, "Customer", "signer", ""), (2, "Sales", "signer", "Priya Raman"),
      (3, "Accounting", "carbonCopy", "Pradeep Gupta"))),
    ("Statement of work", "One piece of work from a supplier: what, by when, for how much.",
     "Daniel Osei", 3, 90, (("Statement of work.pdf", 6),),
     ((1, "Contractor", "signer", ""), (2, "Budget owner", "signer", "sender"),
      (3, "Procurement", "carbonCopy", "Daniel Osei"))),
    ("Offer letter", "For a new colleague. The hiring manager signs first, the candidate last.",
     "Yusuf Demir", 2, 21, (("Offer letter.pdf", 3), ("Benefits overview.pdf", 5)),
     ((1, "Hiring manager", "signer", ""), (2, "Head of People", "signer", "Diego Siciliani"),
      (3, "Candidate", "signer", ""), (4, "HR partner", "carbonCopy", "Emma Clarke"))),
    ("Remote work agreement", "Days at home, working hours and the equipment that goes with it.",
     "Emma Clarke", 3, 60, (("Remote work agreement.pdf", 4), ("Equipment list.pdf", 1)),
     ((1, "Employee", "signer", ""), (2, "Manager", "signer", ""), (3, "HR partner", "carbonCopy", "Emma Clarke"))),
    ("Early access agreement", "A customer tries a product before it goes on sale.",
     "Lidia Holloway", 3, 90, (("Early access agreement.pdf", 5), ("Trial plan.pdf", 2)),
     ((1, "Product owner", "signer", SEAT), (2, "Customer", "signer", ""),
      (3, "Product manager", "carbonCopy", "Lidia Holloway"))),
    ("Data processing agreement", "Needed as soon as somebody handles personal data for us, or we for them.",
     "Felix Andersson", 3, 120, (("Data processing agreement.pdf", 14), ("Security measures.pdf", 9)),
     ((1, "Partner", "signer", ""), (2, "IT and Security", "signer", "Allan Deyoung"),
      (3, "Legal", "carbonCopy", "Joni Sherman"))),
    ("Policy for department heads", "Everybody gets it at the same time and confirms that they have read it.",
     "Amira Haddad", 7, 60, (("Travel and expense policy.pdf", 11),),
     ((1, "Product", "certifiedDelivery", SEAT), (1, "Operations", "certifiedDelivery", "Nestor Wilke"),
      (1, "Marketing and Sales", "certifiedDelivery", "Miriam Graham"),
      (1, "Manufacturing", "certifiedDelivery", "Lee Gu"))),
)  # fmt: skip

# Subject, template, sender, sent (days from today and time), message, then who takes each role of the template with
# the moments when they opened and signed it. Anything else that happened comes last. "draft" was never sent.
ENVELOPES = (
    (CONFIDENTIAL, "Confidentiality agreement", "Priya Raman", "-9 10:14",
     "Hello Graham, once this is signed, our security team can send you the penetration test.",
     (("Graham Holt", "-6 15:02"), ("Joni Sherman",), ("Priya Raman",)), ("-3 08:00", "Resent", "Graham Holt", "")),
    (MOVERS, "Statement of work", "Carla Mendes", "-5 09:30",
     "15,600 pounds for the whole weekend. They hold our date for two weeks.",
     (("Terry Adams", "-4 13:05", "-4 13:21"), ("Nestor Wilke",), ("Daniel Osei",))),
    ("Change order: express certification of Room Bar 2, Trey Research", "Statement of work", "Irvin Sayers",
     "-2 11:40", "Trey Research keeps the lab slot for us until Friday. It costs 6,850 pounds.",
     (("Fiona Reid", "-1 08:55", "-1 09:10"), (SEAT,), ("Daniel Osei",))),
    (f"Remote work agreement: {NEW_HIRE}", "Remote work agreement", "Emma Clarke", "-4 14:20",
     "Two days a week from home, as agreed. Please sign before her first day.",
     ((NEW_HIRE, "-3 17:45", "-3 17:52"), (SEAT, "-1 16:05"), ("Emma Clarke",))),
    ("Early access agreement: Bellows College", "Early access agreement", "Lidia Holloway", "-1 15:35",
     "Three classrooms try Room Bar 2 for six weeks before it goes on sale. Ruth gets it once you have signed.",
     ((SEAT,), ("Ruth Ellison",), ("Lidia Holloway",))),
    ("Travel and expense policy", "Policy for department heads", "Amira Haddad", "-6 08:00",
     "New limits for hotels, and receipts within 14 days. Please confirm that you have read it.",
     ((SEAT,), ("Nestor Wilke", "-5 10:11"), ("Miriam Graham", "-2 19:30"), ("Lee Gu",))),
    ("Statement of work: Room Bar 2 packaging, Graphic Design Institute", "Statement of work", SEAT, "-6 16:10",
     "Box, inlay and quick start card for 11,900 euros. First draft within three weeks.",
     (("Jana Winkler", "-5 09:12"), (SEAT,), ("Daniel Osei",))),
    ("Data processing agreement: Woodgrove Bank", "Data processing agreement", "Allan Deyoung", "-7 13:15",
     "We need this before the door displays can show who booked a room.",
     (("Arjun Patel",), ("Allan Deyoung",), ("Joni Sherman",)),
     ("-7 13:16", "AutoResponded", "Arjun Patel", "I'm on parental leave. Please write to Helena Ruiz.")),
    ("Order form: Tailspin Toys, device care for two years", "Order form", "Marcus Lee", "-27 10:05",
     "Same price as before if you sign within 30 days.",
     (("Lucia Alvarez",), ("Priya Raman",), ("Pradeep Gupta",)),
     ("-20 08:00", "Resent", "Lucia Alvarez", ""), ("-6 08:00", "Resent", "Lucia Alvarez", "")),
    ("Supply agreement: VanArsdel, metal housings", "Supply agreement", "Daniel Osei", "-13 09:00",
     "This is the new version with the volume prices we discussed.",
     (("Sean Alexander", "-12 14:30"), ("Daniel Osei",), ("Amira Haddad",), ("Joni Sherman",)),
     ("-11 10:48", "Declined", "Sean Alexander",
      "The liability cap in section 9 is too high for a company of our size. Please call me.")),
    ("Order form: Fourth Coffee, headsets for 22 shops", "Order form", "Marcus Lee", "-16 13:10",
     "Delivery in two parts, as you asked.",
     (("Yara Costa", "-16 18:22"), ("Priya Raman",), ("Pradeep Gupta",)),
     ("-15 09:05", "Voided", "Marcus Lee", "They need headsets for 26 shops, not 22. A new order form follows.")),
    ("Confidentiality agreement: Relecloud", "Confidentiality agreement", SEAT, "-1 17:30",
     "Hello Jonas, please sign this before we show you our plans for next year.",
     (("Jonas Berg",), ("Joni Sherman",), (SEAT,)), "draft"),
    (OFFER, "Offer letter", "Yusuf Demir", "-32 09:05", "Maya said yes on the phone. Now we need it in writing.",
     ((SEAT, "-32 10:20", "-32 10:24"), ("Diego Siciliani", "-31 08:40", "-31 08:43"),
      (NEW_HIRE, "-30 18:02", "-29 07:51"), ("Emma Clarke",))),
    (LITWARE, "Supply agreement", "Daniel Osei", "-19 14:00",
     "This is the final version. Section 6 on price increases is new.",
     (("Kim Abercrombie", "-18 16:12", "-17 15:40"), ("Daniel Osei", "-17 16:05", "-17 16:09"),
      ("Amira Haddad", "-16 11:30", "-15 09:18"), ("Joni Sherman",))),
    ("Order form: Woodgrove Bank, 120 rooms", "Order form", "Marcus Lee", "-55 09:45",
     "All five floors in one order, as we agreed in New York.",
     (("Helena Ruiz", "-54 13:20", "-52 15:08"), ("Priya Raman", "-52 16:30", "-51 09:02"), ("Pradeep Gupta",))),
    ("Statement of work: launch film, Southridge Video", "Statement of work", "Megan Bowen", "-23 15:50",
     "One film and four short cuts for the Room Bar 2 launch.",
     (("Maria Cameron", "-22 18:19", "-21 16:02"), ("Miriam Graham", "-21 17:25", "-20 08:36"), ("Daniel Osei",))),
    ("Statement of work: retail study, First Up Consultants", "Statement of work", SEAT, "-97 14:05",
     "40 interviews in shops, and a recommendation for our retail range.",
     (("Reed Koch", "-96 09:30", "-95 13:12"), (SEAT, "-95 15:40", "-95 15:44"), ("Daniel Osei",))),
)  # fmt: skip

# Dates are days from today. The last field holds terms that only this agreement has.
AGREEMENT_FIELDS = (
    *("title", "type", "counterparty", "renewal_owner", "effective_date", "expiration_date", "renewal_type"),
    *("renewal_notice_days", "value", "currency", "value_per", "governing_law", "summary", "notes", "other_terms"),
)
AGREEMENTS = (
    (OFFER, "Offer Letter", NEW_HIRE, "Yusuf Demir", world.NEW_HIRE_START, None, "None",
     90, None, "", "", "Germany",
     f"Full-time {world.NEW_HIRE_JOB} in {world.NEW_HIRE_CITY}, reporting to {SEAT}. Six months on probation with two "
     "weeks' notice, three months' notice after that.", (), {}),
    (LITWARE, "Supply / Distribution agreement", "Litware", "Daniel Osei", -15, 715, "Auto-renew",
     90, 925_000, "USD", "a year", "State of Washington",
     "Speaker drivers, amplifier boards and dock boards. It covers every order that was open on the day of signature.",
     ((-15, "Joni Sherman", "The 3 percent limit was the hard part. They asked for 8."),),
     {"price_cap_percent_increase": 3,
      "price_increase_terms": "Once a year, by 3 percent at most, and only with 60 days' written notice.",
      "late_delivery_terms": "Litware credits 1 percent of the delivery for each week that it is late.",
      "liability_cap_fixed_amount": 2_000_000}),
    ("Order form: Woodgrove Bank, 120 rooms", "Order Form", "Woodgrove Bank", "Marcus Lee", -51, 1044, "Auto-renew",
     60, 468_000, "USD", "in total", "State of New York",
     "120 rooms on five floors with Room Bars, speakers and door displays, and three years of device care.", (), {}),
    ("Order form: Alpine Ski House, 9 rooms", "Order Form", "Alpine Ski House", "Sofia Keller", -24, 706, "Auto-renew",
     30, 28_350, "EUR", "in total", "Austria",
     "Nine meeting rooms in two hotels, and two years of device care.", (), {}),
    ("Order form: Relecloud, 88 rooms", "Order Form", "Relecloud", "Priya Raman", -140, 955, "Auto-renew",
     60, 458_700, "SGD", "in total", "Singapore",
     "88 rooms in two buildings, and three years of device care.", (), {}),
    ("Confidentiality agreement: Woodgrove Bank", "Non-disclosure Agreement", "Woodgrove Bank", "Joni Sherman",
     -60, 1035, "None", None, None, "", "", "State of New York",
     "Mutual. Room Bar 2 stays secret until it goes on sale, and what they find out for three years.", (), {}),
    ("Statement of work: launch film, Southridge Video", "Statement of Work", "Southridge Video", "Megan Bowen",
     -20, 60, "None", None, 18_500, "USD", "in total", "State of Oregon",
     "Two days of shooting in San Diego, for a film of 90 seconds and four short cuts. Two rounds of changes are "
     "included, and each further one costs 900 dollars.", (), {}),
    ("Statement of work: retail study, First Up Consultants", "Statement of Work", "First Up Consultants", SEAT,
     -95, 26, "None", 14, 43_500, "USD", "in total", "State of Illinois",
     "40 interviews with store managers. We pay in three equal parts, the last one with the final report.",
     ((-8, "Lidia Holloway", "36 of 40 interviews are done. The report comes a week before the end."),), {}),
    ("Mobile and internet", "Services Agreement", "The Phone Company", "Samira Nasser", -977, 118, "Auto-renew",
     90, 35_400, "USD", "a year", "State of Washington",
     "38 mobile lines, and internet for Seattle, San Diego and Louisville.",
     ((-41, "Samira Nasser", "Eleven outages in Louisville in six months."),
      (-6, "Pradeep Gupta", "Two other offers are about 12 percent cheaper. We should decide before the notice date.")),
     {}),
    ("Freight and parcels", "Services Agreement", "Consolidated Messenger", "Oliver Brandt", -640, None, "Evergreen",
     90, 310_000, "USD", "a year", "State of Tennessee",
     "Road freight and parcels for all sites. It runs until one side gives notice.",
     ((-19, "Oliver Brandt", "Late on one delivery in nine last quarter. I asked for a plan."),), {}),
    ("Testing and certification", "Master Service Agreement", "Trey Research", "Rosalind Meyer", -420, 310,
     "Auto-renew", 60, 180_000, "GBP", "a year", "England and Wales",
     "Safety, radio and sound tests for all devices. An express slot costs 25 percent more.", (), {}),
    ("Metal housings", "Supply / Distribution agreement", "VanArsdel", "Daniel Osei", -1107, -12, "None",
     60, 540_000, "USD", "a year", "State of Michigan",
     "Housings for Room Bar, Room Speaker and Desk Dock.",
     ((-10, "Daniel Osei", "It ran out. They deliver on the old terms until we agree on the liability cap."),), {}),
    ("Packaging and print", "Services Agreement", "Graphic Design Institute", "Grady Archie", -669, 61, "None",
     None, 72_000, "EUR", "a year", "Germany",
     "Boxes, inlays and printed guides for all products.",
     ((-14, "Grady Archie", "Good work, always on time. I'd keep them for two more years."),), {}),
    ("Service desk software", "Subscription agreement", "Proseware", "Allan Deyoung", -290, 75, "Auto-renew",
     60, 28_800, "GBP", "a year", "England and Wales",
     "24 licenses for tickets and monitoring. The price can go up with each renewal.",
     ((-5, "Samira Nasser", "Only 9 of the 24 licenses were used last month."),), {"price_cap_percent_increase": 7}),
    ("Catering in Seattle", "Services Agreement", "Best For You Organics", "Debra Berger", -325, 40, "Auto-renew",
     30, 58_200, "USD", "a year", "State of Washington",
     "Lunch on three days a week in the Seattle office.",
     ((-12, "Debra Berger", "People like it. On Thursdays we order about eight meals too many."),), {}),
)  # fmt: skip


# ---- Helpers ---------------------------------------------------------------------------------------------------------

SAME = {"nda": "confidentiality", "contract": "agreement", "movers": "moving"}
SMALL = {"the", "a", "an", "with", "for", "of", "and", "to", "in", "our", "s"}


def _words(text: str) -> set[str]:
    return {SAME.get(w, w) for w in re.findall(r"\w+", text.casefold())} - SMALL


def _matches(search: str, *parts: object) -> bool:
    """Whether every word of the search begins a word of the text, in any order."""
    line = _words(" ".join(str(p) for p in parts))
    return all(any(word.startswith(s) for word in line) for s in _words(search))


def _find(db: Db, table: str, what: str, *fields: str, noun: str) -> Record:
    """Like `db.need`, but "Litware supply contract" also finds "Supply agreement: Litware"."""
    try:
        return db.need(table, what, *fields, noun=noun)
    except Answer:
        rows = db.rows(table)
        found = [r for r in rows if _words(what) and _matches(what, *(r[f] for f in fields))]
        if len(found) == 1:
            return found[0]
        if found:
            names = [r[fields[0]] for r in found[:8]]
            raise not_found(f"{len(found)} {noun}s match '{what}'. Say which one you mean.", names) from None
        close = [r[fields[0]] for r in rows if any(_matches(w, *(r[f] for f in fields)) for w in _words(what))]
        raise not_found(f"No {noun} matches '{what}'.", close[:8]) from None


def _filled(record: Record, *fields: str) -> Record:
    return {name: value for name, value in pick(record, *fields).items() if value not in (None, "", [])}


def _days_since(db: Db, moment: str) -> int:
    return (db.today - date.fromisoformat(moment[:10])).days


def _person(db: Db, who: str) -> Record:
    """A colleague, a contact at a customer or supplier, or anybody else as "Name <email>"."""
    text, part = who.strip(), who.strip().casefold()
    if written := re.fullmatch(r"(.+?)\s*<\s*(\S+@\S+?)\s*>", text):
        return {"name": written[1], "email": written[2], "company": ""}
    if part == NEW_HIRE.casefold():
        return {"name": NEW_HIRE, "email": "maya.fischer@mailbox.example", "company": ""}
    found = [(n, c) for n, c in COMPANY_OF.items() if len(part) > 2 and (part in n.casefold() or part in c.casefold())]
    if len(found) > 1:
        raise not_found(f"{len(found)} people match '{text}'. Say which one.", [f"{n}, {c}" for n, c in found[:8]])
    if found:
        name, company = found[0]
        return {"name": name, "email": world.email_at(company, name), "company": company}
    try:
        colleague = db.person(text)
    except Answer as answer:
        close = answer.body["closest_matches"]
        raise not_found(f"'{text}' isn't in the address book. Write it as Name <name@company.com>.", close) from None
    return {"name": colleague.name, "email": colleague.email, "company": world.COMPANY}


def _people(db: Db, envelope_id: str) -> list[Record]:
    return sorted(db.rows("recipients", envelopeId=envelope_id), key=lambda r: (r["routingOrder"], r["recipientId"]))


def _log(db: Db, envelope: Record, who: str, action: str, message: str, at: str) -> None:
    """A line in the audit trail, with the status that the envelope has after it."""
    number = db.next_number("audit_events")
    event = {"id": number, "logTime": at, "userName": who, "action": action, "message": message}
    db.add("audit_events", number, {**event, **pick(envelope, "envelopeId", "emailSubject", "status")})


def _update(db: Db, envelope_id: str, at: str, **changes: Any) -> Record:
    """Changes an envelope, and brings its status and whom it waits for in line with its recipients."""
    people = _people(db, envelope_id)
    status = changes.get("status") or db.get("envelopes", envelope_id)["status"]
    changes |= {"lastModifiedDateTime": at, "to": ", ".join(r["name"] for r in people), "waitingFor": ""}
    if status in IN_PROCESS:
        states = {r["status"] for r in people if r["recipientType"] != "carbonCopy"}
        if states == {"completed"}:
            changes |= {"status": "completed", "completedDateTime": at}
        else:
            changes["status"] = "delivered" if states <= {"completed", "delivered"} else "sent"
            changes["waitingFor"] = ", ".join(r["name"] for r in people if r["status"] in ON_TURN)
    if changes.get("status", status) not in IN_PROCESS:
        changes["expireDateTime"] = None
    return db.change("envelopes", envelope_id, **changes)


def _pass_on(db: Db, envelope: Record, at: str) -> Record:
    """Invites whoever is next in the routing order. Nobody gets an envelope before those ahead of them are done."""
    waiting = [r for r in _people(db, envelope["envelopeId"]) if r["status"] != "completed"]
    for r in waiting:
        if r["routingOrder"] == waiting[0]["routingOrder"] and r["status"] == "created":
            copy = r["recipientType"] == "carbonCopy"
            db.change("recipients", r["id"], status="completed" if copy else "sent", sentDateTime=at)
            what = f"{envelope['sender']} sent {'a copy' if copy else 'an invitation'} to {r['name']}"
            _log(db, envelope, envelope["sender"], "Sent Invitations", what, at)
    return _update(db, envelope["envelopeId"], at)


def _draft(db: Db, template: Record, subject: str, message: str, sender: str, people: list[Record], at: str) -> Record:
    """A new envelope from a template, with one person for each role. Nobody gets it yet."""
    envelope_id = _guid(f"{len(db.rows('envelopes'))} {subject}")
    first, *others = template["documents"]
    documents = [{**first, "name": re.sub("[:,]", "", subject) + ".pdf"}, *others]
    envelope = {
        "envelopeId": envelope_id,
        "emailSubject": subject,
        "status": "created",
        "sender": sender,
        "emailBlurb": message,
        "templateName": template["name"],
        "documents": [{"documentId": str(n), **d} for n, d in enumerate(documents, 1)],
        **pick(template, "reminderFrequency", "expireAfter"),
        "createdDateTime": at,
        **dict.fromkeys(("sentDateTime", "completedDateTime", "declinedDateTime", "voidedDateTime", "voidedReason")),
        "expireDateTime": None,
    }
    db.add("envelopes", envelope_id, envelope)
    for n, (role, person) in enumerate(zip(template["roles"], people, strict=True), 1):
        recipient = {
            "id": f"{envelope_id}/{n}",
            "envelopeId": envelope_id,
            "recipientId": str(n),
            **person,
            **pick(role, "routingOrder", "roleName", "recipientType"),
            "status": "created",
            **dict.fromkeys(("sentDateTime", "deliveredDateTime", "signedDateTime", "declinedDateTime")),
            **dict.fromkeys(("declinedReason", "autoRespondedReason")),
        }
        db.add("recipients", recipient["id"], recipient)
    db.change("templates", template["templateId"], lastUsedDateTime=max(at, template["lastUsedDateTime"] or ""))
    _log(db, envelope, sender, "Registered", f"{sender} created the envelope", at)
    return _update(db, envelope_id, at)


def _send(db: Db, envelope: Record, at: str) -> Record:
    expires = date.fromisoformat(at[:10]) + timedelta(days=envelope["expireAfter"])
    sent = {"status": "sent", "sentDateTime": at, "expireDateTime": expires.isoformat() + at[10:]}
    return _pass_on(db, _update(db, envelope["envelopeId"], at, **sent), at)


def _void(db: Db, envelope: Record, who: str, reason: str, at: str) -> Record:
    changed = _update(db, envelope["envelopeId"], at, status="voided", voidedDateTime=at, voidedReason=reason)
    _log(db, changed, who, "Voided", f"{who} voided the envelope: {reason}", at)
    return changed


def _envelopes(db: Db) -> list[Record]:
    """Every envelope as it is today. Docusign voids one by itself when nobody completes it in time."""
    rows = db.rows("envelopes")
    for e in rows:
        if e["status"] in IN_PROCESS and e["expireDateTime"] < db.now:
            reason = f"Envelope expired after {e['expireAfter']} days."
            e.update(status="voided", voidedDateTime=e["expireDateTime"], voidedReason=reason, waitingFor="")
    return rows


def _envelope(db: Db, what: str) -> Record:
    found = _find(db, "envelopes", what, "emailSubject", "to", noun="envelope")
    return next(e for e in _envelopes(db) if e["envelopeId"] == found["envelopeId"])


def _agreements(db: Db) -> list[Record]:
    """Every agreement with its dates and status as of today. One that renews by itself gets a new end each year."""
    today = db.today
    rows = db.rows("agreements")
    for a in rows:
        end = date.fromisoformat(a["expiration_date"]) if a["expiration_date"] else None
        renews = a["renewal_type"] == "Auto-renew"
        while renews and end < today:
            end += timedelta(days=365)
        left = (end - today).days if end else 999
        soon = "Renewing soon" if renews else "Expiring soon"
        a["status"] = "Inactive" if left < 0 else soon if left <= 30 else "Active"
        if a["effective_date"] > today.isoformat():
            a["status"] = "Effective soon"
        a["expiration_date"] = end.isoformat() if end else None
        if renews:
            a["renewal_notice_date"] = (end - timedelta(days=a["renewal_notice_days"])).isoformat()
    return rows


def _agreement(db: Db, what: str) -> Record:
    found = _find(db, "agreements", what, "title", "counterparty", noun="agreement")
    return next(a for a in _agreements(db) if a["id"] == found["id"])


def _guid(text: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, text))


# ---- Seed ------------------------------------------------------------------------------------------------------------

# What a recipient can do: the status they have afterwards, and the fields that keep when and why.
STEPS = {
    "Viewed": ("delivered", "deliveredDateTime", "", "viewed the documents"),
    "Signed": ("completed", "signedDateTime", "", "signed the documents"),
    "Declined": ("declined", "declinedDateTime", "declinedReason", "declined to sign: "),
    "AutoResponded": ("autoresponded", "", "autoRespondedReason", "sent an automatic reply: "),
}


@system.seed
def seed(db: Db) -> None:
    def at(when: str) -> str:
        day, clock = when.split()
        return db.moment(int(day), clock)

    templates = [
        {
            "templateId": _guid(f"template {row[0]}"),
            **dict(zip(TEMPLATE_FIELDS, row, strict=True)),
            "documents": [{"name": name, "pages": pages} for name, pages in row[5]],
            "roles": [dict(zip(ROLE_FIELDS, role, strict=True)) for role in row[6]],
            "lastUsedDateTime": None,
        }
        for row in TEMPLATES
    ]
    db.fill("templates", templates, key="templateId")
    for table in ("envelopes", "recipients", "audit_events"):
        db.fill(table, [], key="")
    for subject, template, sender, sent, message, people, *more in ENVELOPES:
        found = db.rows("templates", name=template)[0]
        envelope = _draft(db, found, subject, message, sender, [_person(db, name) for name, *_ in people], at(sent))
        if more != ["draft"]:
            _send(db, envelope, at(sent))
            steps = [(at(w), what, who, "") for who, *when in people for w, what in zip(when, STEPS, strict=False)]
            steps += [(at(when), what, who, words) for when, what, who, words in more]
            for step in sorted(steps):
                _replay(db, envelope["envelopeId"], *step)
    db.fill("agreements", [_signed(db, row) for row in AGREEMENTS], key="id")
    db.fill("agreements", _agreements(db), key="id")


def _replay(db: Db, envelope_id: str, at: str, what: str, who: str, words: str) -> None:
    """One thing that somebody did with an envelope before today."""
    envelope = db.get("envelopes", envelope_id) or {}
    if what == "Voided":
        _void(db, envelope, who, words, at)
    elif what == "Resent":
        changed = _update(db, envelope_id, at)
        _log(db, changed, envelope["sender"], what, f"{envelope['sender']} sent {who} a reminder", at)
    else:
        status, when, why, did = STEPS[what]
        r = next(r for r in _people(db, envelope_id) if r["name"] == who)
        if what == "Viewed" and r["recipientType"] == "certifiedDelivery":
            status = "completed"
        kept = {name: value for name, value in ((when, at), (why, words)) if name}
        db.change("recipients", r["id"], status=status, **kept)
        ended = {"status": "declined", "declinedDateTime": at} if what == "Declined" else {}
        changed = _update(db, envelope_id, at, **ended)
        _log(db, changed, who, what, f"{who} {did}{words}", at)
        if changed["status"] in IN_PROCESS or what == "Signed":
            _pass_on(db, changed, at)


def _signed(db: Db, row: tuple) -> Record:
    a = dict(zip(AGREEMENT_FIELDS, row, strict=True))
    envelope = next(iter(db.rows("envelopes", emailSubject=a["title"])), None)
    start, end = a["effective_date"], a["expiration_date"]
    return {
        "id": _guid(f"agreement {a['title']}"),
        **a,
        "status": "",
        "effective_date": db.day(start),
        "expiration_date": db.day(end) if end is not None else None,
        "execution_date": envelope["completedDateTime"][:10] if envelope else db.day(start - 6),
        "renewal_notice_date": None,
        "value_per": f"{a['currency']} {a['value_per']}".strip(),
        "payment_days": next((s.terms for s in world.SUPPLIERS if s.name == a["counterparty"]), None),
        "notes": [{"at": db.day(day), "by": by, "text": text} for day, by, text in a["notes"]],
        "latest_note": a["notes"][-1][2] if a["notes"] else "",
        "source_name": "Docusign eSign" if envelope else "Upload",
        "source_id": envelope["envelopeId"] if envelope else "",
    }


# ---- Tools that read -------------------------------------------------------------------------------------------------


def _shown(db: Db, envelope: Record) -> Record:
    """An envelope with its recipients, sorted into groups like in the eSignature API."""
    people = _people(db, envelope["envelopeId"])
    turn = [r for r in people if envelope["status"] in IN_PROCESS and r["status"] in ON_TURN]
    dates = ("createdDateTime", "sentDateTime", "completedDateTime", "voidedDateTime", "voidedReason", "expireDateTime")
    fields = ("routingOrder", "roleName", "name", "company", "email", "status", "sentDateTime", "deliveredDateTime")
    fields += ("signedDateTime", "declinedDateTime", "declinedReason", "autoRespondedReason")
    groups = {"signers": "signer", "certifiedDeliveries": "certifiedDelivery", "carbonCopies": "carbonCopy"}
    shown = {
        **_filled(
            envelope, "envelopeId", "emailSubject", "status", "sender", "emailBlurb", "templateName", "documents"
        ),
        **_filled(envelope, *dates),
        "waitingFor": [{"name": r["name"], "daysWaiting": _days_since(db, r["sentDateTime"])} for r in turn],
    }
    if envelope["status"] in ("created", *IN_PROCESS):
        reminders, expires = envelope["reminderFrequency"], envelope["expireAfter"]
        shown["notification"] = f"Reminders every {reminders} days. Expires {expires} days after it is sent."
    for group, kind in groups.items():
        shown[group] = [_filled(r, *fields) for r in people if r["recipientType"] == kind]
    return {name: value for name, value in shown.items() if value != []}


@system.read("Get action required")
def get_action_required(
    db: Db, person: Annotated[str, 'Whose envelopes to show. "me" means the signed-in person.'] = "me"
) -> Record:
    """List what waits for a person in Docusign: envelopes to sign or to read now, their own envelopes that others still
    have to sign, and their drafts. Use this for "what do I have to sign?" and "what am I waiting for?"."""
    who = db.person(person).name
    envelopes = {e["envelopeId"]: e for e in _envelopes(db)}
    needs: dict[str, list[Record]] = {"needsToSign": [], "needsToView": []}
    for r in sorted(db.rows("recipients", name=who), key=lambda r: r["sentDateTime"] or ""):
        envelope = envelopes[r["envelopeId"]]
        if envelope["status"] in IN_PROCESS and r["status"] in ON_TURN:
            later = [p["name"] for p in _people(db, r["envelopeId"]) if p["status"] == "created"]
            entry = {
                **pick(envelope, "envelopeId", "emailSubject", "sender", "emailBlurb", "expireDateTime"),
                "daysWaiting": _days_since(db, r["sentDateTime"]),
                "nextAfterYou": later,
            }
            needs["needsToSign" if r["recipientType"] == "signer" else "needsToView"].append(entry)
    fields = ("envelopeId", "emailSubject", "sentDateTime", "waitingFor", "expireDateTime")
    mine = [e for e in envelopes.values() if e["sender"] == who]
    out = [_filled(e, *fields) for e in mine if e["status"] in IN_PROCESS and e["waitingFor"] != who]
    drafts = [pick(e, "envelopeId", "emailSubject", "to", "createdDateTime") for e in mine if e["status"] == "created"]
    return {"user": who, **needs, "waitingForOthers": out, "drafts": drafts, "howToSign": SIGN_THERE}


@system.read("Find envelopes")
def get_envelopes(
    db: Db,
    search_text: Annotated[str, "Words from the subject, or a person or company. Empty for all."] = "",
    status: Annotated[
        str, 'created, sent, delivered, completed, declined or voided, or "in process" for all that are on the way.'
    ] = "",
    sender: Annotated[str, 'Only envelopes that this colleague sent. "me" means the signed-in person.'] = "",
    expiring_within_days: Annotated[int, "Only envelopes on the way that expire within so many days. 0 for all."] = 0,
    limit: Annotated[int, "How many envelopes to return at most."] = 15,
) -> Record:
    """Find envelopes by words, status or sender, latest change first, with who has each one now. Use this when the user
    asks about several envelopes or doesn't know the exact subject."""
    known = ("created", "sent", "delivered", "completed", "declined", "voided", "in process")
    wanted = {"draft": "created", "signed": "completed"}.get(status.strip().casefold(), status.strip().casefold())
    if wanted and wanted not in known:
        raise not_found(f"There is no envelope status '{status}'.", known)
    name = db.person(sender).name if sender else ""
    until = (db.today + timedelta(days=expiring_within_days)).isoformat()
    found = []
    for e in sorted(_envelopes(db), key=lambda e: e["lastModifiedDateTime"], reverse=True):
        on_the_way = e["status"] in IN_PROCESS
        companies = " ".join(r["company"] for r in _people(db, e["envelopeId"]))
        if (
            _matches(search_text, e["emailSubject"], e["to"], e["sender"], companies)
            and wanted in ("", e["status"], "in process" if on_the_way else "")
            and name in ("", e["sender"])
            and (not expiring_within_days or (on_the_way and e["expireDateTime"][:10] <= until))
        ):
            fields = ("envelopeId", "emailSubject", "status", "sender", "sentDateTime", "completedDateTime")
            found.append(_filled(e, *fields, "waitingFor", *(["expireDateTime"] if on_the_way else ["voidedReason"])))
    return {"totalSetSize": len(found), "envelopes": found[: max(1, limit)]}


@system.read("Get an envelope")
def get_envelope(
    db: Db, envelope: Annotated[str, 'Subject or ID of the envelope, or words from it, such as "London movers".']
) -> Record:
    """Get one envelope: its status, documents and message, and every recipient in routing order with status and times.
    Use this to find out whether something is signed, who has it now and who comes next."""
    return _shown(db, _envelope(db, envelope))


@system.read("Get audit trail")
def list_audit_events(db: Db, envelope: Annotated[str, "Subject or ID of the envelope, or words from it."]) -> Record:
    """List everything that happened to an envelope, oldest first: created, sent, viewed, signed, corrected, reminded,
    declined or voided, each with the person and the time. Use this for "who did what, and when?"."""
    found = _envelope(db, envelope)
    events = sorted(db.rows("audit_events", envelopeId=found["envelopeId"]), key=lambda e: (e["logTime"], e["id"]))
    return {
        **pick(found, "envelopeId", "emailSubject", "status"),
        "auditEvents": [
            {**pick(e, "logTime", "userName", "action", "message"), "envelopeStatus": e["status"]} for e in events
        ],
    }


@system.read("Get templates")
def get_templates(
    db: Db, name: Annotated[str, "Only templates with these words in the name or description. Empty for all."] = ""
) -> Record:
    """List the templates with their documents, their roles in routing order and who takes a role by default. Use this
    before you create an envelope, to see which template fits and for which roles you need a person."""
    found = [t for t in db.rows("templates") if _matches(name, t["name"], t["description"])]
    return {"envelopeTemplates": found}


@system.read("Find agreements")
def get_all_agreements(
    db: Db,
    search_text: Annotated[str, "Words from the title, type, company or summary. Empty for all."] = "",
    status: Annotated[str, "Only this status: Active, Effective soon, Expiring soon, Renewing soon or Inactive."] = "",
    limit: Annotated[int, "How many agreements to return at most."] = 20,
) -> Record:
    """Find agreements that are already signed, with company, dates, renewal and value. Use this to see which contracts
    there are with a customer or supplier. To read the terms of one, get its details."""
    known = ("Active", "Effective soon", "Expiring soon", "Renewing soon", "Inactive")
    wanted = status.strip().capitalize()
    if wanted and wanted not in known:
        raise not_found(f"There is no agreement status '{status}'.", known)
    fields = ("id", "title", "type", "counterparty", "status", "effective_date", "expiration_date", "renewal_type")
    found = [
        _filled(a, *fields, "value", "value_per", "renewal_owner")
        for a in _agreements(db)
        if wanted in ("", a["status"]) and _matches(search_text, a["title"], a["type"], a["counterparty"], a["summary"])
    ]
    return {"total": len(found), "agreements": found[: max(1, limit)]}


@system.read("Get agreement details")
def get_agreement_details(
    db: Db, agreement: Annotated[str, 'Title or ID of the agreement, or words from it, such as "Litware supply".']
) -> Record:
    """Get the key terms of one signed agreement: parties, start, end, renewal, notice period, value, payment terms,
    governing law, special terms and the notes that people wrote. Use this for "what did we agree with them?"."""
    a = _agreement(db, agreement)
    amount = "annual_agreement_value" if a["value_per"].endswith("a year") else "total_agreement_value"
    provisions = {
        **pick(a, "effective_date", "expiration_date", "execution_date", "renewal_type"),
        "renewal_notice_period": a["renewal_notice_days"] and f"{a['renewal_notice_days']} days",
        "renewal_notice_date": a["renewal_notice_date"],
        "auto_renewal_term_length": "1 year" if a["renewal_type"] == "Auto-renew" else None,
        amount: a["value"],
        f"{amount}_currency_code": a["currency"],
        "payment_terms_due_date": a["payment_days"] and f"{a['payment_days']} days",
        "governing_law": a["governing_law"],
        **a["other_terms"],
    }
    return {
        **pick(a, "id", "title", "type", "status", "summary"),
        "parties": [world.COMPANY, a["counterparty"]],
        "provisions": _filled(provisions, *provisions),
        **pick(a, "renewal_owner", "notes"),
        **_filled(a, "source_name", "source_id"),
    }


@system.read("Upcoming renewals")
def get_upcoming_renewals(
    db: Db, days: Annotated[int, "How many days to look ahead for the day of decision."] = 90
) -> Record:
    """List contracts that need a decision soon, earliest first: those that renew by themselves unless somebody gives
    notice in time, and those that simply run out. Use this for "what renews soon?" and "what do we have to cancel?"."""
    today = db.today.isoformat()
    found = []
    for a in _agreements(db):
        end, notice = a["expiration_date"], a["renewal_notice_date"]
        if not end or end < today:
            continue
        if notice and notice >= today:
            decide_by, what = notice, f"Renews for a year on {end}, unless we give notice in time."
        elif notice:
            decide_by, what = end, f"Renews for a year on {end}. The last day to give notice was {notice}."
        else:
            decide_by, what = end, f"Runs out on {end} and doesn't renew by itself."
        entry = {"decide_by": decide_by, "days_left": -_days_since(db, decide_by), "what_happens": what}
        if entry["days_left"] <= days:
            fields = ("value", "value_per", "renewal_owner", "latest_note")
            found.append({**pick(a, "title", "counterparty"), **entry, **_filled(a, *fields)})
    return {"today": today, "days": days, "renewals": sorted(found, key=lambda e: e["decide_by"])}


# ---- Tools that change something -------------------------------------------------------------------------------------


def _still_open(envelope: Record) -> Record:
    """Refuses to touch an envelope that has come to its end."""
    ends = {
        "completed": "is completed, so nobody can change it. Send a new envelope for anything that is different.",
        "declined": f"was declined on {(envelope['declinedDateTime'] or '')[:10]}. Create a new one to try again.",
        "voided": f"is void: {envelope['voidedReason']} Create a new one to try again.",
    }
    if envelope["status"] in ends:
        raise refuse(f"'{envelope['emailSubject']}' {ends[envelope['status']]}", status=envelope["status"])
    return envelope


@system.write("Create envelope")
def create_envelope(
    db: Db,
    template: Annotated[str, "Name or ID of the template, for example Confidentiality agreement."],
    recipients: Annotated[
        dict[str, str],
        'Who takes each role of the template, for example {"Partner": "Jana Winkler"}. A name, or "Name <email>" for '
        "somebody new. Leave out roles that have a default.",
    ],
    email_subject: Annotated[str, "Subject of the email. Empty for the template's name and the company."] = "",
    email_blurb: Annotated[str, "Message to the recipients, in the words of the sender."] = "",
) -> Record:
    """Create an envelope from a template, with a person for each role. It is a draft that nobody gets until it is sent,
    so the user can check it first. Look at the template to see its roles."""
    found = _find(db, "templates", template, "name", "description", noun="template")
    given = {role.strip().casefold(): who for role, who in recipients.items() if who.strip()}
    roles = [r["roleName"] for r in found["roles"]]
    if unknown := set(given) - {r.casefold() for r in roles}:
        raise not_found(f"{found['name']} has no role '{unknown.pop()}'.", roles)
    names = [
        given.get(r["roleName"].casefold()) or (db.me.name if r["default"] == "sender" else r["default"])
        for r in found["roles"]
    ]
    if missing := [role for role, name in zip(roles, names, strict=True) if not name]:
        raise refuse(f"Say who takes this role: {', '.join(missing)}.", missing_roles=missing)
    people = [_person(db, name) for name in names]
    outside = next((p["company"] or p["name"] for p in people if p["company"] != world.COMPANY), "")
    subject = email_subject.strip() or f"{found['name']}: {outside}".removesuffix(": ")
    if len(subject) > 100:
        raise refuse(f"A subject has 100 characters at most. This one has {len(subject)}.")
    if twin := db.rows("envelopes", emailSubject=subject):
        raise refuse(f"There is an envelope '{subject}' already, with status {twin[0]['status']}. Use another subject.")
    envelope = _draft(db, found, subject, email_blurb.strip(), db.me.name, people, db.now)
    return {"message": f"Created '{subject}' as a draft. Nobody has it yet.", "envelope": _shown(db, envelope)}


@system.write("Send envelope")
def send_envelope(db: Db, envelope: Annotated[str, "Subject or ID of the draft."]) -> Record:
    """Send a draft. The first in the routing order gets an email now, and everybody after them gets it when it is their
    turn. Use this only when the user has agreed to send it."""
    found = _still_open(_envelope(db, envelope))
    if found["status"] != "created":
        raise refuse(f"'{found['emailSubject']}' is already with {found['waitingFor']}. Send a reminder instead.")
    sent = _send(db, found, db.now)
    return {"message": f"Sent to {sent['waitingFor']}. The others get it in their turn.", "envelope": _shown(db, sent)}


@system.write("Send reminder")
def send_reminder(
    db: Db,
    envelope: Annotated[str, "Subject or ID of the envelope, or words from it."],
    message: Annotated[str, "A few words for the reminder. Empty for the standard text."] = "",
) -> Record:
    """Send a reminder to whoever has the envelope now and hasn't signed yet. People who come later in the routing order
    don't get one, because it isn't their turn."""
    found = _still_open(_envelope(db, envelope))
    if found["status"] == "created":
        raise refuse(f"'{found['emailSubject']}' is still a draft. Send it first.")
    names = [n for n in found["waitingFor"].split(", ") if n != db.me.name]
    if not names:
        raise refuse(f"'{found['emailSubject']}' waits for you. {SIGN_THERE}")
    changed = _update(db, found["envelopeId"], db.now)
    words = f": {message.strip()[:300]}" if message.strip() else ""
    for name in names:
        _log(db, changed, db.me.name, "Resent", f"{db.me.name} sent {name} a reminder{words}", db.now)
    return {"message": f"Reminded {' and '.join(names)}{words}", "envelope": _shown(db, changed)}


@system.write("Correct a recipient", idempotent=True)
def update_envelope_recipients(
    db: Db,
    envelope: Annotated[str, "Subject or ID of the envelope, or words from it."],
    recipient: Annotated[str, "Name or role of the recipient who is wrong."],
    new_recipient: Annotated[str, 'Who gets it instead. A name, or "Name <email>" for a new person or address.'],
) -> Record:
    """Correct an envelope that isn't completed: put another person in a recipient's place, or fix an email address. If
    it is their turn, the new person gets the email right away. Somebody who has signed can't be replaced."""
    found = _still_open(_envelope(db, envelope))
    people = _people(db, found["envelopeId"])
    matching = [r for r in people if recipient.strip() and _matches(recipient, r["name"], r["roleName"])]
    if len(matching) != 1:
        close = [f"{r['name']} ({r['roleName']})" for r in people]
        raise not_found(f"Say which recipient of '{found['emailSubject']}' you mean.", close)
    old, new = matching[0], _person(db, new_recipient)
    if old["status"] == "completed":
        raise refuse(f"{old['name']} has already finished, so only a new envelope can go to {new['name']}.")
    if new["email"] == old["email"]:
        raise refuse(f"{new['name']} <{new['email']}> already has this place in the envelope.")
    fresh = dict.fromkeys(("sentDateTime", "deliveredDateTime", "autoRespondedReason"))
    db.change("recipients", old["id"], **new, **fresh, status="created")
    changed = _update(db, found["envelopeId"], db.now)
    _log(db, changed, db.me.name, "Corrected", f"{db.me.name} changed {old['name']} to {new['name']}", db.now)
    if found["status"] in IN_PROCESS:
        changed = _pass_on(db, changed, db.now)
    turn = "has the envelope now" if new["name"] in changed["waitingFor"] else "gets it when it is their turn"
    return {"message": f"Changed {old['name']} to {new['name']}, who {turn}.", "envelope": _shown(db, changed)}


@system.write("Void envelope", destructive=True)
def void_envelope(
    db: Db,
    envelope: Annotated[str, "Subject or ID of the envelope, or words from it."],
    reason: Annotated[str, "Why it is void. Every recipient who got the envelope reads this."],
) -> Record:
    """Void an envelope that is on its way, so nobody can sign it any more. This can't be undone, and it needs a reason.
    Use it only when the user asks for it. A completed envelope can't be voided."""
    found = _still_open(_envelope(db, envelope))
    if found["status"] == "created":
        raise refuse(f"'{found['emailSubject']}' is a draft that nobody has, so there is nothing to void.")
    if not reason.strip():
        raise refuse("Voiding needs a reason. Everybody who got the envelope will read it.")
    told = [r["name"] for r in _people(db, found["envelopeId"]) if r["sentDateTime"] and r["name"] != db.me.name]
    changed = _void(db, found, db.me.name, reason.strip()[:200], db.now)
    message = f"'{found['emailSubject']}' is void."
    if told:
        message += f" An email with the reason goes to {' and '.join(told)}."
    return {"message": message, "envelope": _shown(db, changed)}


@system.write("Add agreement note")
def add_agreement_note(
    db: Db,
    agreement: Annotated[str, "Title or ID of the agreement, or words from it."],
    note: Annotated[str, "The note, for example what was decided about the renewal."],
) -> Record:
    """Add a note to a signed agreement, for example a decision about its renewal. Everybody who opens it sees the note.
    The signed document itself doesn't change."""
    found = _agreement(db, agreement)
    text = note.strip()[:1000]
    if not text:
        raise refuse("The note is empty.")
    notes = [*found["notes"], {"at": db.today.isoformat(), "by": db.me.name, "text": text}]
    db.change("agreements", found["id"], notes=notes, latest_note=text)
    return {"message": f"Added a note to '{found['title']}'.", **pick(found, "title", "counterparty"), "notes": notes}
