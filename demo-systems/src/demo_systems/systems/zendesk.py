"""Zendesk, as a demo: tickets with their conversations, views, macros, satisfaction ratings and a help center."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import CITY_POWER, COMPANY, CUSTOMERS, SEAT

UNSOLVED = ("New", "Open", "Pending", "On-hold")
STATUSES = (*UNSOLVED, "Solved", "Closed")
PRIORITIES = ("Urgent", "High", "Normal", "Low")
TYPES = ("Question", "Incident", "Problem", "Task")
PUBLIC, INTERNAL = "Public reply", "Internal note"
PRODUCTS = (*(p.name.removeprefix("Contoso ") for p in world.PRODUCTS), "Room Bar 2")

SCREENS = (
    Screen("Tickets", "tickets", (
        Column("Subject", "subject", under="id"), Column("Requester", "requester", "person", "organization"),
        Column("Priority", "priority", "status"), Column("Assignee", "assignee", "person", "group"),
        Column("Updated", "updated_at", "date"), Column("Next SLA breach", "sla_breach_at", "date")),
        group="status", order=STATUSES, sort="-updated_at"),
    Screen("Desk Dock deliveries", "tickets", (
        Column("Subject", "subject", under="id"), Column("Requester", "requester", "person", "organization"),
        Column("Status", "status", "status"), Column("Assignee", "assignee", "person", "group"),
        Column("Requested", "created_at", "date")), sort="created_at", only={"product": "Desk Dock"}),
    Screen("Conversations", "comments", (
        Column("Comment", "body", under="ticket_id"), Column("Kind", "kind", "status"),
        Column("Author", "author", "person"), Column("When", "created_at", "date")), sort="-created_at"),
    Screen("Help Center", "articles", (
        Column("Article", "title", under="section"), Column("Author", "author", "person"),
        Column("Helpful", "upvote_count", "number"), Column("Not helpful", "downvote_count", "number"),
        Column("Edited", "edited_at", "date")), group="section"),
    Screen("Satisfaction", "ratings", (
        Column("Comment", "comment", under="subject"), Column("Score", "score", "status"), Column("Reason", "reason"),
        Column("Requester", "requester", "person"), Column("Assignee", "assignee", "person"),
        Column("When", "created_at", "date")), sort="-created_at"),
)  # fmt: skip

ASKS = (
    Ask("How many customers are waiting for a Desk Dock, and what have we told them?", "list_ticket_problems",
        {"text": "Desk Dock"}),
    Ask("Which of my tickets do I have to answer first?", "execute_view", {"view": "Your unsolved tickets"}),
    Ask("What does City Power & Light need from us?", "list_organization_tickets", {"organization": CITY_POWER}),
    Ask("Which ports does a Room Bar need?", "search_articles", {"query": "ports for a Room Bar"}),
    Ask("Tell Graham Holt which ports the Room Bar needs.", "add_public_reply", {
        "ticket": "Which ports does the Room Bar need?",
        "body": "Hi Graham, the Room Bar only opens connections to the outside: TCP 443 for Room Cloud and updates, "
                "UDP 3478 for calls and UDP 123 for the clock. It works behind a proxy, except for calls. Is that "
                "enough for your network team?",
        "status": "Pending"}),
    Ask("Which customers have waited too long for an answer?", "execute_view", {"view": "SLA missed or due today"}),
    Ask("Give Greta Lindqvist the new delivery date with our macro.", "apply_macro",
        {"ticket": "40 Desk Docks for Chicago", "macro": "Desk Dock::Delivery date"}),
    Ask("Ben Tran wrote twice about his docks. Merge the new ticket into the first one.", "merge_tickets",
        {"ticket": "Docks again", "into": "Where are our 12 Desk Docks?"}),
    Ask("Make the ticket about the hot chargers urgent.", "update_ticket",
        {"ticket": "Two chargers get too hot", "priority": "Urgent"}),
    Ask("What are customers unhappy about?", "list_satisfaction_ratings", {"score": "Bad"}),
)  # fmt: skip

system = System(
    id="zendesk",
    product="Zendesk",
    vendor="Zendesk, Inc.",
    area="Service and support",
    segment="both",
    about="Answer the questions of customers, keep tickets moving, and see who has waited too long.",
    terms=(
        "A ticket has a requester, who is the customer, and an assignee in a group. Requesters see public replies, but "
        "never internal notes. Pending waits for the requester, On-hold for somebody else. Solved tickets close after "
        "four days, and Closed is final. A problem ticket is the cause of its incident tickets."
    ),
    screens=SCREENS,
    asks=ASKS,
    skill=Skill(
        name="customer-support",
        description=(
            "Use when the user asks about customer tickets in Zendesk, who waits for an answer, missed SLAs, late "
            "deliveries, complaints or ratings, or wants to reply, add a note, assign, solve, merge or create a ticket."
        ),
        body="""Help the person give customers good answers in Zendesk, in time.

## Find out

- "What do I have to answer?": call `execute_view` with "Your unsolved tickets". Start with the missed replies.
- Before you explain or answer a ticket, call `show_ticket` and read the whole conversation, notes included.
- One customer: call `list_organization_tickets`. Look at all of their tickets, because one often explains another.
- Many people with the same trouble: call `list_ticket_problems`. It shows the cause and everybody who waits.
- A question about a product: call `search_articles` and answer from the article. Don't make up facts or dates.

## Answer

1. Look for a macro with `list_macros`. Show what it would do with `show_ticket_after_changes`.
2. Otherwise write a draft: the first name, the answer in the first sentence, then one next step. Keep it short.
3. Show the exact text and the status that follows. Wait for the person to agree, because the customer gets it at once.
4. Call `add_public_reply` or `apply_macro`. Use Pending when the customer has to answer, Solved when nothing is left.

## Change something

- Say what will change and wait for the person to agree. This goes for every tool that writes.
- Names, prices and problems of other customers, and anything internal, belong in `add_internal_note`, never in a reply.
- `merge_tickets` can't be undone. Show both tickets first.
- To solve a problem ticket solves all of its incidents and writes to every customer. Say how many there are.

## How to answer the person

- Lead with who waits longest. Give each ticket with its number, customer, status and next step.
- Say "missed by two days" instead of only a date.""",
    ),
    tones={
        **dict.fromkeys(("Solved", "Good"), "ok"),
        **dict.fromkeys(("New", "High", INTERNAL), "warn"),
        **dict.fromkeys(("Open", "Urgent", "Bad"), "stop"),
        **dict.fromkeys(("Pending", "Normal", PUBLIC), "info"),
        **dict.fromkeys(("On-hold", "Closed", "Low"), "calm"),
    },
)

SAMIRA, LYNNE, CHRISTIE, OLIVER = "Samira Nasser", "Lynne Robbins", "Christie Cline", "Oliver Brandt"
LENA, FELIX, HENRIETTA, LIDIA = "Lena Hoffmann", "Felix Andersson", "Henrietta Mueller", "Lidia Holloway"
ROSALIND = "Rosalind Meyer"
GROUPS = (
    ("Support", [SAMIRA, CHRISTIE], "First answers, how-to questions and warranty."),
    ("Orders", [LYNNE, OLIVER], "Stock, deliveries and returns."),
    ("Product experts", [SEAT, LIDIA, HENRIETTA, ROSALIND], "Faults and questions that need the product team."),
    ("Security", [FELIX], "Security questionnaires and reports."),
    ("Billing", [LENA, "Pradeep Gupta"], "Invoices and payments."),
)
# Hours until a customer has the first reply, and any later one.
TARGETS = {"Urgent": (1, 2), "High": (4, 8), "Normal": (24, 24), "Low": (48, 72)}

# Days ago, time, requester, status, priority, type, group, assignee, product, tags, subject, first comment. Then what
# followed: days ago, time, author, text, and INTERNAL for a note that the requester doesn't see.
TICKETS = (
    (46, "09:05", "Imran Shah", "Closed", "Normal", "Question", "Support", SAMIRA, "Door Display", "wifi",
     "Door Displays lose the network at night",
     "Four of our 51 Door Displays are offline every morning. They come back at about nine.",
     (46, "16:40", SAMIRA, "Your access points save power at night. Please turn that off in Room Cloud under Network."),
     (44, "08:20", "Imran Shah", "That was it. All 51 were online this morning.")),
    (39, "06:10", "Wei Ling Tan", "Closed", "High", "Incident", "Product experts", HENRIETTA, "Room Bar", "firmware",
     "One Room Bar is stuck at 43 percent of the update",
     "It has shown 43 percent since yesterday. The other 87 rooms are fine.",
     (39, "09:15", HENRIETTA, "Please hold the power button for 15 seconds. The bar then starts the update again."),
     (38, "02:30", "Wei Ling Tan", "It took two tries, but it works. Thank you.")),
    (33, "13:50", "Anouk Visser", "Closed", "Normal", "Question", "Billing", LENA, "", "invoice",
     "Invoice shows our old address", "We moved last year. Our auditor wants the new address on every invoice.",
     (32, "08:30", LENA, "The corrected invoice is attached, and your account has the new address now.")),
    (30, "15:20", "Colette Dubois", "Closed", "Normal", "Incident", "Support", SAMIRA, "Presence Sensor", "setup",
     "Sensor says that an empty room is full", "Room 4.12 is empty, but the sensor counts one person all day.",
     (24, "17:10", SAMIRA, "Sorry for the long wait. Is there a fan in the room? Please choose Ignore moving air."),
     (24, "18:30", "Colette Dubois", "There is a fan. It counts correctly now.")),
    (26, "16:05", "Lucia Alvarez", "Closed", "Normal", "Incident", "Support", CHRISTIE, "Wireless Headset", "warranty",
     "Headset is silent on the left side", "It is four months old, and the left side went silent yesterday.",
     (26, "21:30", CHRISTIE, "The warranty covers that. A new one is on its way, and you can keep the old one.")),
    (20, "17:25", "Theo Marsh", "Closed", "Low", "Question", "Support", SAMIRA, "Webcam", "setup",
     "Webcam picture is upside down", "It hangs below my screen, so everyone sees me standing on my head.",
     (20, "18:00", SAMIRA, "Open Room Cloud, choose the webcam and turn the picture by 180 degrees. That is all.")),
    (17, "10:40", "Pieter Bakker", "Closed", "Normal", "Incident", "Orders", OLIVER, "USB-C Cable 2 m", "wrong_item",
     "Chargers instead of cables", "We ordered 60 cables of two meters and got 60 chargers.",
     (16, "09:00", OLIVER, "I am sorry. The cables leave today by express. A driver picks up the chargers tomorrow.")),
    (16, "17:00", SEAT, "Open", "High", "Problem", "Product experts", SEAT, "Room Bar", "echo",
     "Room Bar: echo in rooms longer than eight meters",
     "People who join from outside hear themselves. Short rooms are fine. Please link every ticket about it here.",
     (12, "10:15", HENRIETTA, "I can hear it in our own long room. The filter stops too early. Firmware 2.1 fixes it.",
      INTERNAL),
     (2, "16:50", HENRIETTA, "The echo is gone in the new build. The release candidate comes on {candidate}. Our "
      "own rooms get it first, and customers two weeks later.", INTERNAL)),
    (15, "14:10", "Helena Ruiz", "Open", "High", "Incident", "Product experts", SEAT, "Room Bar", "echo",
     "Echo in our boardroom",
     "Everyone who joins from outside hears an echo. The room is 11 meters long. Smaller rooms are fine.",
     (15, "17:30", SEAT, "Thank you, the length is the hint we needed. Please set the room to Large in Room Cloud."),
     (13, "16:05", "Helena Ruiz", "Better, but not gone."),
     (13, "19:20", SEAT, "We can hear it here now and are working on it. I write again when we have a date."),
     (1, "15:05", "Helena Ruiz", "Our board meets in two weeks. Will there be a fix by then?")),
    (13, "12:15", "Noemi Frei", "Closed", "Normal", "Question", "Product experts", SEAT, "Room Bar", "room_cloud",
     "How do we remove a former colleague from Room Cloud?", "He was our only administrator, and he has left.",
     (13, "17:05", SEAT, "I have made you an administrator. You can remove him under People. His rooms stay.")),
    (12, "16:30", LYNNE, "On-hold", "High", "Problem", "Orders", LYNNE, "Desk Dock", "backorder",
     "Desk Dock orders are late: almost none left in stock",
     "Almost no docks are left, and we owe customers more than 100. Please link every ticket about a late dock here.",
     (7, "15:20", OLIVER, "Litware moved its delivery by a week. 600 docks reach our warehouse on {docks}.", INTERNAL),
     (7, "17:45", LYNNE, "Then we ship in the order in which people bought. Please don't promise an earlier date.",
      INTERNAL)),
    (11, "14:20", "Greta Lindqvist", "Open", "High", "Incident", "Orders", LYNNE, "Desk Dock", "backorder",
     "40 Desk Docks for Chicago: when do they ship?",
     "We ordered 40 docks for our new floor. The confirmation said two weeks, and that was three weeks ago.",
     (10, "17:30", LYNNE, "The dock is nearly sold out, and I am sorry about that. I write as soon as I have a date."),
     (2, "15:10", "Greta Lindqvist", "That was a week ago. People move in soon and need them. Which day will it be?")),
    (10, "15:00", "Ruth Ellison", "On-hold", "Low", "Question", "Orders", LYNNE, "Air Monitor", "out_of_stock",
     "When can we buy the Air Monitor again?", "We want one for each of our 42 classrooms.",
     (10, "18:10", LYNNE, "It is sold out, and the plant has no date yet. You are the first on my list.")),
    (10, "14:30", "Greta Lindqvist", "Closed", "Normal", "Question", "Support", SAMIRA, "Room Speaker", "setup",
     "Room Speaker does not pair with the Room Bar", "The light blinks blue, but the bar does not find it.",
     (10, "16:20", SAMIRA, "Please update the bar first. Versions before 2.0 don't know the new speaker."),
     (9, "15:00", "Greta Lindqvist", "Yes, that helped.")),
    (9, "15:45", "Ben Tran", "On-hold", "Normal", "Incident", "Orders", LYNNE, "Desk Dock", "backorder",
     "Where are our 12 Desk Docks?", "The desks are ready, but the docks are missing. Did our order get lost?",
     (6, "18:20", LYNNE, "It is not lost. New docks reach our warehouse on {docks}. Yours leave right after that.")),
    (9, "09:40", "Matthias Gruber", "Pending", "Normal", "Incident", "Support", SAMIRA, "Room Bar", "echo",
     "Guests hear themselves in our largest room", "It used to be the dining hall. Wooden ceiling, very long table.",
     (9, "17:00", SAMIRA, "Please set the room to Large and the speaker to 60 percent in Room Cloud. Does it help?")),
    (8, "10:20", "Graham Holt", "On-hold", "High", "Question", "Security", FELIX, "Room Bar", "security_review",
     "Security questions before 28 Room Bars go on our network",
     "Our security team asks where call data is stored, who can reach the devices from outside, and how updates are "
     "signed. They also want the report of your last penetration test.",
     (7, "11:00", FELIX, "Calls never pass through our servers. The devices only open connections to the outside, and "
      "they take only updates with our signature. The report needs an approval on our side first."),
     (5, "09:45", "Graham Holt", "Three of four are fine, thank you. Our team insists on the report."),
     (4, "09:20", "Priya Raman", "This holds back the whole order: 28 rooms, about 86,000 pounds. I have asked IT to "
      "release the report.", INTERNAL),
     (4, "11:10", FELIX, "The report is ready. I send it to you as soon as the release is approved.")),
    (8, "20:05", "Yara Costa", "Pending", "Low", "Incident", "Orders", LYNNE, "Desk Dock", "backorder",
     "Three Desk Docks: should we wait or cancel?", "Our new office in Vancouver opens soon. Is it worth waiting?",
     (6, "18:35", LYNNE, "New docks come on {docks}. Shall I keep your order, or would you like the money back?")),
    (7, "19:10", "Yara Costa", "Solved", "Normal", "Incident", "Support", CHRISTIE, "Display 27", "damaged",
     "Display 27 arrived with a scratch", "The scratch goes right through the middle. Photo attached.",
     (6, "17:30", CHRISTIE, "That must not happen. A new one leaves today. Please keep the first until it arrives."),
     (2, "16:00", CHRISTIE, "The new display was delivered yesterday, so I mark this as solved.")),
    (7, "09:30", "Margie Doyle", "On-hold", "Normal", "Incident", "Orders", OLIVER, "Desk Dock", "backorder",
     "Tracking has said 'preparing' for two weeks", "I ordered two docks. The page never changes.",
     (6, "10:10", OLIVER, "The page is right, I am afraid. We are waiting for new docks ourselves, until {docks}.")),
    (6, "08:50", "Noemi Frei", "Open", "Normal", "Incident", "Orders", LYNNE, "Desk Dock", "backorder",
     "Can you send a part of our 15 docks now?", "Five would be enough to start with.",
     (4, "17:20", LYNNE, "We could take five of the last 38. Adele Vance has to agree.", INTERNAL)),
    (6, "11:05", "Imran Shah", "On-hold", "Low", "Question", "Product experts", SEAT, "Presence Sensor", "api",
     "Show free rooms on our intranet", "Can our own website read the sensors and show which rooms are free?",
     (5, "16:45", SEAT, "There is no public interface yet. I have asked our developers what they can open for you."),
     (3, "09:20", HENRIETTA, "We can open a part that only reads, but not before the launch of Room Bar 2.", INTERNAL)),
    (5, "11:20", "Margie Doyle", "Solved", "Low", "Question", "Support", SAMIRA, "Charger 65 W", "setup",
     "Can I charge my phone with the 65 W charger?", "I don't want to break it.",
     (5, "17:15", SAMIRA, "Yes. The charger gives every device only as much as it asks for.")),
    (5, "13:40", "Anouk Visser", "On-hold", "Normal", "Incident", "Billing", LENA, "Desk Dock", "backorder invoice",
     "Invoice for 24 docks, but no docks", "We pay when the goods are here.",
     (4, "09:15", LENA, "That is fair. The invoice is now due 30 days after the delivery. New docks come on {docks}.")),
    (5, "15:30", "Colette Dubois", "Open", "High", "Incident", "Product experts", ROSALIND, "Charger 65 W", "safety",
     "Two chargers get too hot to touch", "We have unplugged both. One has a brown mark on the plug.",
     (5, "18:10", ROSALIND, "Please don't use them any more. Can you send me both serial numbers and a photo?"),
     (3, "14:15", "Colette Dubois", "CU65-77120 and CU65-77121, photo attached. What about the other 28 that we have?"),
     (3, "18:40", ROSALIND, "Both are from the same batch. I check five more of it in the lab this week.", INTERNAL)),
    (4, "13:25", "Arjun Patel", "Pending", "Normal", "Question", "Product experts", SEAT, "Room Bar", "setup",
     "Two displays of different size on one Room Bar?", "The lobby has one of 75 inches and one of 55.",
     (4, "17:50", SEAT, "That works if both run at 60 Hz. Which two models do you have?")),
    (4, "16:55", "Theo Marsh", "Pending", "Normal", "Incident", "Support", SAMIRA, "Desk Dock", "backorder",
     "What can we use until the Desk Dock arrives?", "Six people share two docks right now.",
     (4, "19:30", SAMIRA, "The 65 W charger and a USB-C display work without a dock. Do your displays have USB-C?")),
    (3, "03:30", "Wei Ling Tan", "On-hold", "Normal", "Incident", "Product experts", LIDIA, "Room Bar", "echo",
     "Echo on the 12th floor since we moved the tables", "We turned them around, so people sit further from the bar.",
     (3, "17:10", LIDIA, "Please set the room to Large for now. A fix is nearly ready. I tell you when it is out.")),
    (3, "12:30", "Pieter Bakker", "Pending", "Normal", "Question", "Orders", OLIVER, "Curved Display 34", "return",
     "Return two of ten Curved Displays", "We need only eight. Two are still in their boxes.",
     (3, "15:10", OLIVER, "That works within 30 days. The label is attached. When can our driver come?")),
    (3, "18:15", "Ruth Ellison", "New", "Normal", "Question", "Orders", "", "Desk Dock", "",
     "Ten docks for the teachers' room", "Classes start again soon. Do we get the docks before that?"),
    (2, "10:30", "Imran Shah", "On-hold", "Normal", "Incident", "Orders", OLIVER, "Desk Dock", "backorder",
     "Only 8 of 20 docks arrived", "Where are the other twelve?",
     (2, "14:45", OLIVER, "They come with the next delivery. We ship them right after {docks}.")),
    (2, "14:20", "Graham Holt", "Open", "High", "Question", "Product experts", SEAT, "Room Bar", "security_review",
     "Which ports does the Room Bar need?",
     "Our network team opens the firewall room by room. Which ports do you need? Does the bar work behind a proxy?"),
    (2, "16:25", "Dana Whitfield", "Open", "Low", "Question", "Billing", "Pradeep Gupta", "", "invoice",
     "One invoice for all of our sites?", "Six warehouses, six invoices every month.",
     (2, "20:00", "Pradeep Gupta", "We can do that from next month. Which address should be on it?"),
     (1, "10:50", "Dana Whitfield", "Leeds, please.")),
    (1, "09:10", "Jonas Berg", "New", "Normal", "Question", "Product experts", "", "Room Bar 2", "preorder",
     "Can we reserve 20 of the new Room Bar?", "We hear that a second one is coming. Our next 20 rooms could wait."),
    (1, "16:10", "Ben Tran", "New", "Normal", "Question", "Orders", "", "Desk Dock", "",
     "Docks again, please answer", "I asked about our 12 docks last week. Finance wants to know if they still come."),
    (1, "18:40", "Lucia Alvarez", "New", "Normal", "Incident", "Support", "", "Wireless Headset", "warranty",
     "The new headset is silent on the left, too", "This is the one that you sent me as a replacement."),
    (0, "00:20", "Wei Ling Tan", "New", "Urgent", "Incident", "Support", "", "Door Display", "outage",
     "All Door Displays on two floors are blank", "They went dark this morning. Nobody knows which room is free."),
)  # fmt: skip

# Words of the subject, days ago, score, comment, reason.
RATINGS = (
    ("Door Displays lose", 43, "Good", "The tip about the night setting was right at once.", ""),
    ("One Room Bar is stuck", 37, "Good", "", ""),
    ("Invoice shows", 31, "Good", "Fast and correct.", ""),
    ("Sensor says", 23, "Bad", "Six days for a setting that takes one minute.", "The issue took too long to resolve"),
    ("Headset is silent", 24, "Good", "No forms, no discussion. That is how it should be.", ""),
    ("Webcam picture", 19, "Good", "Solved in half an hour. My team misses me on my head.", ""),
    ("Chargers instead", 12, "Bad", "The driver never came for the chargers.", "Some other reason"),
    ("How do we remove", 12, "Good", "Clear steps, done in two minutes.", ""),
    ("Display 27 arrived", 1, "Bad", "The new one has a scratch, too.", "The issue was not resolved"),
    ("Can I charge", 4, "Good", "Short and clear.", ""),
)

# Title, what it changes, public reply.
MACROS = (
    ("Take it!", {"assignee": "current_user"}, ""),
    ("Requester not responding", {"status": "Pending"},
     "Hi {{ticket.requester.first_name}}, we have not heard back from you. Is this still a problem? If so, just reply. "
     "Otherwise we solve the ticket in three days."),
    ("Downgrade and inform", {"priority": "Low"},
     "Hi {{ticket.requester.first_name}}, we get more questions than usual, so this one takes a few days longer. We "
     "have not forgotten it."),
    ("Solved, with thanks", {"status": "Solved"},
     "Hi {{ticket.requester.first_name}}, I am glad that this works now. If it comes back, reply here, and the ticket "
     "opens again."),
    ("Desk Dock::Delivery date", {"status": "On-hold", "type": "Incident", "tags": ["date_given"]},
     "Hi {{ticket.requester.first_name}}, thank you for waiting. New Desk Docks reach our warehouse on {docks}. We "
     "ship them in the order in which people bought, and you get a tracking number as soon as yours leave."),
    ("Desk Dock::Wait or cancel", {"status": "Pending", "type": "Incident"},
     "Hi {{ticket.requester.first_name}}, new Desk Docks reach our warehouse on {docks}. Would you like to wait, or "
     "shall we cancel the order and send your money back?"),
    ("Room Bar::Echo in long rooms", {"status": "Pending", "type": "Incident", "tags": ["echo"]},
     "Hi {{ticket.requester.first_name}}, please open Room Cloud, choose the room and set its size to Large. Then turn "
     "the speaker down to 60 percent. That removes most of the echo until the next firmware. Does it help?"),
    ("Warranty::Serial number and receipt", {"status": "Pending", "tags": ["warranty"]},
     "Hi {{ticket.requester.first_name}}, we can replace this for you. Please send us the serial number from the back "
     "of the device and a copy of the receipt."),
)  # fmt: skip

# Title, section, author, edited days ago, helpful, not helpful, text.
ARTICLES = (
    ("Network ports for Room Bar and Door Display", "Network and security", HENRIETTA, 34, 61, 4,
     "The devices only open connections to the outside. They need TCP 443 for Room Cloud and updates, UDP 3478 for "
     "calls, and UDP 123 for the clock. They work behind a proxy, except for calls."),
    ("How our devices protect your data", "Network and security", FELIX, 71, 38, 2,
     "Calls go from room to room and never pass through our servers. The devices accept no connection from outside and "
     "take only updates with our signature. Your contact in sales can ask for the latest penetration test."),
    ("Echo in long meeting rooms", "Meeting rooms", HENRIETTA, 11, 19, 7,
     "In rooms longer than eight meters, people who join from outside can hear themselves. In Room Cloud, set the size "
     "of the room to Large and the speaker to 60 percent. Firmware 2.1 will remove the echo for good."),
    ("A Door Display is blank", "Meeting rooms", SAMIRA, 96, 44, 9,
     "The display gets its power through the network cable. Unplug the cable, wait ten seconds and plug it in again. "
     "If several displays are blank, check the switch that they share. It may have no power left for them."),
    ("When will my Desk Dock arrive?", "Orders and returns", LYNNE, 7, 88, 35,
     "The Desk Dock is sold out for now. New ones reach our warehouse on {docks}. We ship in the order in which people "
     "bought. Until your dock has left, you can cancel at no cost."),
    ("Return a product within 30 days", "Orders and returns", OLIVER, 120, 72, 6,
     "You can send back anything that is complete and undamaged within 30 days. Reply to the order mail to get a "
     "label. The money is back on your account within ten days after the parcel has arrived."),
    ("What the warranty covers", "Orders and returns", CHRISTIE, 154, 57, 11,
     "Two years for every device, one year for cables and batteries. We need the serial number from the back and a "
     "copy of the receipt. We send the new device first, and you return the old one only if we ask for it."),
    ("Add or remove administrators in Room Cloud", "Room Cloud", LIDIA, 48, 33, 3,
     "Open People, choose the person and change the role. When the only administrator has left, write to us from your "
     "company address, and we appoint a new one on the same day. Rooms and settings stay as they are."),
)  # fmt: skip


def _long(day: str) -> str:
    """A date the way people write it in a text: January 17."""
    return f"{date.fromisoformat(day):%B} {int(day[8:10])}"


def _later(moment: str, hours: float) -> str:
    return (datetime.fromisoformat(moment) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _tag(product: str) -> list[str]:
    return [product.casefold().replace(" ", "_")] if product else []


def _sla(ticket: Record, comments: list[Record]) -> Record:
    """The reply that the requester waits for. The clock starts at the oldest comment that nobody has answered yet."""
    public = [c for c in comments if c["kind"] == PUBLIC]
    answered = max((c["created_at"] for c in public if c["author"] != ticket["requester"]), default="")
    waiting = [c["created_at"] for c in public if c["author"] == ticket["requester"] and c["created_at"] > answered]
    if not waiting or ticket["status"] not in UNSOLVED or ticket["organization"] == COMPANY:
        return {"sla_metric": "", "sla_breach_at": ""}
    first, later = TARGETS[ticket["priority"]]
    metric, hours = ("Next reply time", later) if answered else ("First reply time", first)
    return {"sla_metric": metric, "sla_breach_at": _later(min(waiting), hours)}


@system.seed
def seed(db: Db) -> None:
    days = {"{docks}": _long(db.workday(world.DOCK_DELIVERY)), "{candidate}": _long(db.workday(6))}
    companies = {name: c.name for c in CUSTOMERS for name, _ in c.contacts}

    def dated(text: str) -> str:
        for name, day in days.items():
            text = text.replace(name, day)
        return text

    fields = ("ago", "clock", "requester", "status", "priority", "type", "group", "assignee", "product")
    fields = (*fields, "tags", "subject")
    tickets, comments = [], []
    for n, row in enumerate(sorted(TICKETS, key=lambda t: (-t[0], t[1]))):
        t = {"id": str(20811 + n * 3 + n % 2), **dict(zip(fields, row, strict=False))}
        opened = db.moment(-t.pop("ago"), t.pop("clock"))
        talk = [(opened, t["requester"], row[11], PUBLIC)]
        talk += [(db.moment(-ago, clock), who, text, *(kind or [PUBLIC])) for ago, clock, who, text, *kind in row[12:]]
        own = []
        for at, who, text, kind in talk:
            entry = {"id": str(7340118 + 7 * len(comments + own)), "ticket_id": t["id"], "kind": kind}
            own.append({**entry, "author": who, "body": dated(text), "created_at": at})
        comments += own
        t |= {"organization": companies.get(t["requester"], COMPANY), "tags": [*_tag(t["product"]), *t["tags"].split()]}
        t |= {"created_at": opened, "updated_at": talk[-1][0], "problem_id": "", **_sla(t, own)}
        tickets.append(t)
    problems = [t for t in tickets if t["type"] == "Problem"]
    for t in tickets:
        if t["type"] == "Incident":
            t["problem_id"] = next((p["id"] for p in problems if p["tags"][-1] in t["tags"]), "")

    def about(part: str) -> Record:
        return next(t for t in tickets if t["subject"].startswith(part))

    about("The new headset")["via_followup_source_id"] = about("Headset is silent")["id"]
    ratings = []
    for n, (part, ago, score, comment, reason) in enumerate(RATINGS):
        rated = {"id": str(51207 + n * 11), "ticket_id": about(part)["id"], "score": score, "comment": comment}
        rated |= {"reason": reason, "created_at": db.moment(-ago, "09:15")}
        ratings.append({**rated, **pick(about(part), "subject", "requester", "organization", "assignee")})
    macros = [
        {"id": str(114077 + n * 9), "title": title, "actions": actions, "comment": dated(text)}
        for n, (title, actions, text) in enumerate(MACROS)
    ]
    fields = ("title", "section", "author", "edited_at", "upvote_count", "downvote_count", "body")
    articles = [{"id": str(360021 + n * 13), **dict(zip(fields, a, strict=True))} for n, a in enumerate(ARTICLES)]
    for a in articles:
        a |= {"edited_at": db.day(-a["edited_at"]), "body": dated(a["body"])}

    db.fill("tickets", tickets, key="id")
    db.fill("comments", comments, key="id")
    db.fill("ratings", ratings, key="id")
    db.fill("macros", macros, key="id")
    db.fill("articles", articles, key="id")
    db.fill("groups", ({"name": name, "members": who, "description": what} for name, who, what in GROUPS), key="name")


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _filled(record: Record) -> Record:
    return {name: value for name, value in record.items() if value not in (None, "", [], {})}


def _choice(said: str, labels: Iterable[str], what: str) -> str:
    """One of the labels, whole or in part: "on hold", "hold" and "On-hold" are the same."""
    keys = {"".join(c for c in label.casefold() if c.isalnum()): label for label in labels}
    text = "".join(c for c in said.casefold() if c.isalnum())
    found = [label for key, label in keys.items() if text and text in key]
    if not found:
        raise not_found(f"There is no {what} called '{said}'.", keys.values())
    return keys.get(text, found[0])


def _ticket(db: Db, what: str) -> Record:
    return db.need("tickets", what.strip().lstrip("#"), "subject", "requester", noun="ticket")


def _requester(who: str) -> tuple[str, str]:
    """A customer by the name of a person or a company, as person and company."""
    text = who.strip().casefold()
    people = [(name, c.name) for c in CUSTOMERS for name, _ in c.contacts]
    found = [p for p in people if text and text in p[0].casefold()] or [p for p in people if text in p[1].casefold()]
    if not text or len({company for _, company in found}) != 1:
        close = [f"{name}, {company}" for name, company in found or people]
        raise not_found(f"{len(found) if text else 'No'} customers match '{who}'. Say which one you mean.", close)
    return found[0]


def _name(ticket: Record) -> str:
    return f"#{ticket['id']} '{ticket['subject']}'"


def _conversation(db: Db, ticket: Record) -> list[Record]:
    rows = sorted(db.rows("comments", ticket_id=ticket["id"]), key=lambda c: c["created_at"])
    return [pick(c, "created_at", "author", "kind", "body") for c in rows]


def _wait(db: Db, ticket: Record) -> str:
    """How long the requester still has to wait, or by how much the answer is late."""
    if not ticket["sla_breach_at"]:
        return ""
    due, now = datetime.fromisoformat(ticket["sla_breach_at"]), datetime.fromisoformat(db.now)
    hours = abs((due - now).total_seconds()) / 3600
    span = (
        f"{hours / 24:.0f} days" if hours >= 48 else f"{hours:.0f} hours" if hours >= 2 else f"{hours * 60:.0f} minutes"
    )
    return f"{ticket['sla_metric']}: {f'missed by {span}' if due < now else f'{span} left'}"


def _line(db: Db, ticket: Record) -> Record:
    fields = ("id", "subject", "status", "priority", "requester", "organization", "assignee", "group", "updated_at")
    return _filled({**pick(ticket, *fields), "sla": _wait(db, ticket)})


def _checked(db: Db, ticket: Record, **wanted: str) -> Record:
    """The changes that Zendesk allows for this ticket. Says no to anything else."""
    if ticket["status"] == "Closed":
        raise refuse(
            f"{_name(ticket)} is closed, and a closed ticket can't be changed. Create a follow-up ticket instead."
        )
    fields: Record = {}
    if wanted.get("priority"):
        fields["priority"] = _choice(wanted["priority"], PRIORITIES, "priority")
    if wanted.get("type"):
        fields["type"] = _choice(wanted["type"], TYPES, "ticket type")
    if wanted.get("group"):
        group = db.need("groups", wanted["group"], "description", "name", noun="group")
        fields["group"] = group["name"]
        fields["assignee"] = ticket["assignee"] if ticket["assignee"] in group["members"] else ""
    if wanted.get("assignee"):
        name = db.person(wanted["assignee"]).name
        groups = [g["name"] for g in db.rows("groups") if name in g["members"]]
        group = fields.get("group") or (ticket["group"] if ticket["group"] in groups or not groups else groups[0])
        if group not in groups:
            where = f"is an agent in {groups[0]}, not in {group}" if groups else "is not an agent in any group"
            raise refuse(f"{name} {where}, so this ticket can't be assigned that way.")
        fields |= {"assignee": name, "group": group}
    status = _choice(wanted["status"], STATUSES, "status") if wanted.get("status") else ""
    if status == "New" and ticket["status"] != "New":
        raise refuse("A ticket that somebody has worked on can't go back to New. Open is the closest status.")
    if status == "Closed":
        raise refuse("Nobody closes a ticket by hand. Set it to Solved, and it closes by itself after four days.")
    if status == "Solved" and not fields.get("assignee", ticket["assignee"]):
        raise refuse(
            f"{_name(ticket)} has no assignee, and solving needs one. Assign it first, for example to yourself."
        )
    if ticket["status"] == "New" and fields.get("assignee"):
        status = status or "Open"
    return {**fields, "status": status} if status else fields


def _save(db: Db, ticket: Record, message: str, said: tuple[str, str, str] | None = None, **fields: Any) -> Record:
    """Keeps a comment and new values, and starts or stops the clock for the next reply. When a problem is solved, its
    incidents are solved with the same comment."""
    if said:
        key = db.next_number("comments")
        entry = dict(zip(("kind", "author", "body"), said, strict=True))
        db.add("comments", key, {"id": str(key), "ticket_id": ticket["id"], **entry, "created_at": db.now})
    after, comments = {**ticket, **fields}, db.rows("comments", ticket_id=ticket["id"])
    changed = db.change("tickets", ticket["id"], **fields, **_sla(after, comments), updated_at=db.now)
    solved = after["type"] == "Problem" and fields.get("status") == "Solved"
    linked = [t for t in db.rows("tickets", problem_id=ticket["id"]) if solved and t["status"] in UNSOLVED]
    for t in linked:
        _save(db, t, "", said, status="Solved", assignee=t["assignee"] or db.me.name)
    if linked:
        message += f" That solved {len(linked)} linked incidents as well."
    return {"message": message, "ticket": _line(db, changed)}


def _effect(db: Db, ticket: Record, macro: Record) -> tuple[Record, tuple[str, str, str] | None]:
    """What a macro does to a ticket: the new values and the public reply."""
    wanted = without(macro["actions"], "tags")
    if wanted.get("assignee") == "current_user":
        wanted["assignee"] = db.me.name
    fields = _checked(db, ticket, **wanted)
    if new := [tag for tag in macro["actions"].get("tags", []) if tag not in ticket["tags"]]:
        fields["tags"] = [*ticket["tags"], *new]
    text = macro["comment"].replace("{{ticket.requester.first_name}}", ticket["requester"].split()[0])
    return fields, (PUBLIC, db.me.name, text) if text else None


def _views(db: Db) -> dict[str, list[Record]]:
    """Every view with its tickets. Those with the most urgent answer come first."""
    me, soon = db.me.name, _later(db.now, 24)
    groups = [g["name"] for g in db.rows("groups") if me in g["members"]]
    rows = sorted(db.rows("tickets"), key=lambda t: (t["sla_breach_at"] or "9999", PRIORITIES.index(t["priority"])))
    unsolved = [t for t in rows if t["status"] in UNSOLVED]
    return {
        "Your unsolved tickets": [t for t in unsolved if t["assignee"] == me],
        "Unassigned tickets": [t for t in unsolved if not t["assignee"]],
        "All unsolved tickets": unsolved,
        "New tickets in your groups": [t for t in unsolved if t["status"] == "New" and t["group"] in groups],
        "Unsolved tickets in your groups": [t for t in unsolved if t["group"] in groups],
        "Pending tickets": [t for t in unsolved if t["status"] == "Pending"],
        "Recently solved tickets": [t for t in rows if t["status"] == "Solved"],
        "SLA missed or due today": [t for t in unsolved if "" < t["sla_breach_at"] < soon],
        "Desk Dock deliveries": [t for t in unsolved if t["product"] == "Desk Dock"],
    }


def _last(db: Db, ticket: Record, ours: bool = False) -> str:
    """The latest comment with its author. With `ours`, the latest answer that the requester got."""
    talk = [
        c for c in _conversation(db, ticket) if not ours or c["kind"] == PUBLIC and c["author"] != ticket["requester"]
    ]
    return f"{talk[-1]['author']}: {talk[-1]['body']}" if talk else "Nobody has answered yet."


# ---- Tools that read -------------------------------------------------------------------------------------------------


@system.read("List active views")
def list_active_views(db: Db) -> Record:
    """List the views, which are ready-made lists of tickets, and how many tickets each one holds right now. Use this to
    see where work piles up, or to get the exact name of a view."""
    return {"agent": db.me.name, "views": {title: len(rows) for title, rows in _views(db).items()}}


@system.read("Open a view")
def execute_view(
    db: Db, view: Annotated[str, 'Title of the view, for example "Unassigned tickets".'] = "Your unsolved tickets"
) -> Record:
    """Get the tickets in a view with their last comment, those first whose answer is most urgent or late. Use this for
    "what do I have to answer?", "what is new?" and "who has waited too long?"."""
    views = _views(db)
    title = _choice(view, views, "view")
    rows = [{**_line(db, t), "last_comment": _last(db, t)} for t in views[title][:25]]
    return {"view": title, "total": len(views[title]), "tickets": rows}


@system.read("Search tickets")
def search_tickets(
    db: Db,
    query: Annotated[str, "Words from the subject, the conversation, the tags, or a name of a person or company."] = "",
    status: Annotated[str, "Unsolved, or one status: New, Open, Pending, On-hold, Solved, Closed."] = "",
    priority: Annotated[str, "Only this priority: Urgent, High, Normal or Low."] = "",
    assignee: Annotated[str, 'Only tickets of this agent. "me" means the signed-in person.'] = "",
) -> Record:
    """Search all tickets, old ones included, the latest first. Use this when the user remembers what a ticket was
    about, or asks whether something came up before."""
    rows, words = db.rows("tickets"), query.casefold().split()
    if words:
        texts = {t["id"]: f"{list(t.values())} {_conversation(db, t)}".casefold() for t in rows}
        rows = [t for t in rows if all(w in texts[t["id"]] for w in words)]
    if status:
        label = _choice(status, ("Unsolved", *STATUSES), "status")
        rows = [t for t in rows if t["status"] in (UNSOLVED if label == "Unsolved" else (label,))]
    if priority:
        rows = [t for t in rows if t["priority"] == _choice(priority, PRIORITIES, "priority")]
    if assignee:
        name = db.person(assignee).name
        rows = [t for t in rows if t["assignee"] == name]
    rows.sort(key=lambda t: t["updated_at"], reverse=True)
    return {"total": len(rows), "tickets": [_line(db, t) for t in rows[:20]]}


@system.read("Look up ticket")
def show_ticket(db: Db, ticket: Annotated[str, "Number, subject or requester of the ticket."]) -> Record:
    """Get one ticket with its whole conversation, public replies and internal notes, oldest first, and with its SLA,
    its rating and the tickets it belongs to. Use this before you explain, answer or change a ticket."""
    found = _ticket(db, ticket)
    cause = db.get("tickets", found["problem_id"])
    rating = [pick(r, "score", "comment", "reason") for r in db.rows("ratings", ticket_id=found["id"])]
    incidents = [f"{_name(t)}, {t['organization']}, {t['status']}" for t in db.rows("tickets", problem_id=found["id"])]
    more = {"sla": _wait(db, found), "problem": _name(cause) if cause else "", "incidents": incidents}
    details = without(found, "sla_metric", "sla_breach_at", "problem_id")
    rated = {"satisfaction_rating": _filled(rating[0]) if rating else {}}
    shown = _filled({**_line(db, found), **details, **more, **rated})
    return {"ticket": shown, "comments": _conversation(db, found)}


@system.read("List problem tickets")
def list_ticket_problems(
    db: Db, text: Annotated[str, "Words of the problem or the product. Leave empty for all problems."] = ""
) -> Record:
    """List problem tickets, each with the incident tickets that it causes: which customers wait, and what they were
    told last. Use this for "how many customers have this?" and for news that many people wait for."""
    shown = []
    for p in db.rows("tickets", type="Problem"):
        if text.casefold() in f"{p['subject']} {p['product']} {p['tags']}".casefold():
            linked = db.rows("tickets", problem_id=p["id"])
            fields = ("id", "subject", "requester", "organization", "status")
            told = [
                {**pick(t, *fields), "last_reply": _last(db, t, ours=True)} for t in linked if t["status"] in UNSOLVED
            ]
            notes = [c["body"] for c in _conversation(db, p) if c["kind"] == INTERNAL]
            shown.append({**_line(db, p), "internal_notes": notes, "customers_waiting": len(told), "incidents": told})
    if not shown:
        raise not_found(f"No problem ticket is about '{text}'.", [_name(p) for p in db.rows("tickets", type="Problem")])
    return {"problems": shown}


@system.read("List organization tickets")
def list_organization_tickets(
    db: Db, organization: Annotated[str, "Name of the customer, or of a person who works there."]
) -> Record:
    """Get everything about one customer: the contacts, the account manager, all unsolved tickets with their last
    comment, and the solved ones. Use this before a call, or for "what does this customer need from us?"."""
    name = _requester(organization)[1]
    rows = db.rows("tickets", organization=name)
    unsolved = [{**_line(db, t), "last_comment": _last(db, t)} for t in rows if t["status"] in UNSOLVED]
    solved = [
        pick(t, "id", "subject", "status", "requester", "updated_at") for t in rows if t["status"] not in UNSOLVED
    ]
    c = next(c for c in CUSTOMERS if c.name == name)
    about = {"name": c.name, "industry": c.industry, "city": c.city, "account_manager": db.called(c.owner)}
    contacts = [f"{person}, {job}" for person, job in c.contacts]
    return {"organization": {**about, "contacts": contacts}, "unsolved": unsolved, "solved": solved}


@system.read("List macros")
def list_macros(
    db: Db, text: Annotated[str, "Words of the title or the text, such as Desk Dock. Leave empty for all."] = ""
) -> Record:
    """List macros, the prepared answers: the text that the customer gets, and the status, priority or tags that change
    with it. Use this before you write a reply yourself."""
    macros = [m for m in db.rows("macros") if text.casefold() in f"{m['title']} {m['comment']}".casefold()]
    return {"total": len(macros), "macros": [_filled(m) for m in macros]}


@system.read("Show ticket after changes")
def show_ticket_after_changes(
    db: Db,
    ticket: Annotated[str, "Number, subject or requester of the ticket."],
    macro: Annotated[str, "Title of the macro."],
) -> Record:
    """Preview what a macro would do to a ticket: the exact reply that the customer would get, and what would change.
    Nothing is saved or sent. Use this before apply_macro, so the user can agree to the real text."""
    found = _ticket(db, ticket)
    fields, said = _effect(db, found, db.need("macros", macro, "title", noun="macro"))
    changes = {name: {"from": found[name], "to": value} for name, value in fields.items() if found[name] != value}
    return {"ticket": _line(db, found), "changes": changes, "public_reply": said[2] if said else ""}


@system.read("Search help center")
def search_articles(db: Db, query: Annotated[str, "The question or the topic, in a few words."]) -> Record:
    """Search the public help center and get the best articles with their full text. Use this to find facts for an
    answer, and to point a customer to an article."""
    words = {w for w in "".join(c if c.isalnum() else " " for c in query.casefold()).split() if len(w) > 2}
    words -= {"the", "and", "for", "how", "what", "which", "with", "does", "not", "can", "are", "our", "you", "need"}

    def score(article: Record) -> int:
        title, body = article["title"].casefold(), article["body"].casefold()
        return sum(3 * (w in title) + (w in body) for w in words)

    ranked = sorted(db.rows("articles"), key=score, reverse=True)
    if not score(ranked[0]):
        raise not_found(f"No article is about '{query}'.", [a["title"] for a in ranked])
    return {"articles": [a for a in ranked[:3] if score(a) * 2 >= score(ranked[0])]}


@system.read("List satisfaction ratings")
def list_satisfaction_ratings(
    db: Db,
    score: Annotated[str, "Good or Bad. Leave empty for both."] = "",
    days: Annotated[int, "How many days to look back."] = 90,
) -> Record:
    """List how customers rated solved tickets, with their comments and reasons, and the share of good ratings. Use this
    for "are customers happy?" and "what went wrong?"."""
    since = (db.today - timedelta(days=max(1, days))).isoformat()
    rows = sorted(db.rows("ratings"), key=lambda r: r["created_at"], reverse=True)
    rows = [r for r in rows if r["created_at"] >= since]
    percent = round(100 * sum(r["score"] == "Good" for r in rows) / max(1, len(rows)))
    label = _choice(score, ("Good", "Bad"), "score") if score else ""
    shown = [_filled(without(r, "id")) for r in rows if label in ("", r["score"])]
    return {"since": since, "total": len(rows), "good_percent": percent, "ratings": shown}


@system.read("List group memberships")
def list_group_memberships(
    db: Db, group: Annotated[str, "Only this group, or the group of this agent. Leave empty for all."] = ""
) -> Record:
    """List the groups with their agents and how many unsolved tickets each agent has. Use this to find the right person
    for a ticket, or to see who has too much to do."""
    shown = []
    for g in db.rows("groups"):
        if group.casefold() in f"{g['name']} {g['members']}".casefold():
            rows = [t for t in db.rows("tickets", group=g["name"]) if t["status"] in UNSOLVED]
            agents = {name: sum(t["assignee"] == name for t in rows) for name in g["members"]}
            unassigned = sum(not t["assignee"] for t in rows)
            shown.append({**pick(g, "name", "description"), "unsolved_by_agent": agents, "unassigned": unassigned})
    if not shown:
        raise not_found(f"No group or agent is called '{group}'.", [g["name"] for g in db.rows("groups")])
    return {"groups": shown}


# ---- Tools that change something -------------------------------------------------------------------------------------


@system.write("Reply to the customer")
def add_public_reply(
    db: Db,
    ticket: Annotated[str, "Number or subject of the ticket."],
    body: Annotated[str, "The reply, word for word as the customer gets it."],
    status: Annotated[str, "Status that follows: Pending, On-hold, Open or Solved. Leave empty to keep it."] = "",
) -> Record:
    """Send a public reply to the requester in the name of the signed-in person. The customer gets it at once, so the
    user has to agree to the exact text first. Use Pending when the customer has to answer."""
    found = _ticket(db, ticket)
    fields = _checked(db, found, status=status or ("Open" if found["status"] == "New" else ""))
    if not body.strip():
        raise refuse("The reply is empty.")
    message = f"Sent to {found['requester']} at {found['organization']}."
    return _save(db, found, message, (PUBLIC, db.me.name, body.strip()[:4000]), **fields)


@system.write("Add internal note")
def add_internal_note(
    db: Db,
    ticket: Annotated[str, "Number or subject of the ticket."],
    body: Annotated[str, "The note. Only colleagues see it."],
) -> Record:
    """Add an internal note to a ticket in the name of the signed-in person. Use this for facts, questions and decisions
    that colleagues need and the customer must not see."""
    found = _ticket(db, ticket)
    _checked(db, found)
    if not body.strip():
        raise refuse("The note is empty.")
    return _save(db, found, f"Added a note to {_name(found)}.", (INTERNAL, db.me.name, body.strip()[:4000]))


@system.write("Add requester's reply")
def add_requester_reply(
    db: Db,
    ticket: Annotated[str, "Number or subject of the ticket."],
    body: Annotated[str, "What the customer said, in their own words."],
) -> Record:
    """Write down what the requester said outside of the ticket, for example on the phone, as their own comment. As with
    any answer from a customer, a ticket that was Pending, On-hold or Solved opens again."""
    found = _ticket(db, ticket)
    _checked(db, found)
    if not body.strip():
        raise refuse("Say what the customer told you.")
    fields = {"status": "Open"} if found["status"] in ("Pending", "On-hold", "Solved") else {}
    then = f" The ticket was {found['status']} and is Open again." if fields else ""
    message = f"Added in the name of {found['requester']}.{then}"
    return _save(db, found, message, (PUBLIC, found["requester"], body.strip()[:4000]), **fields)


@system.write("Update ticket", idempotent=True)
def update_ticket(
    db: Db,
    ticket: Annotated[str, "Number or subject of the ticket."],
    status: Annotated[str, "New status: Open, Pending, On-hold or Solved."] = "",
    priority: Annotated[str, "New priority: Urgent, High, Normal or Low."] = "",
    type: Annotated[str, "New type: Question, Incident, Problem or Task."] = "",
    group: Annotated[str, "Group that takes over."] = "",
    assignee: Annotated[str, 'Agent who takes over. "me" means the signed-in person.'] = "",
    problem: Annotated[str, "Number or subject of the problem ticket that causes this one. Makes it an incident."] = "",
) -> Record:
    """Change the status, priority, type, group or assignee of a ticket, or link it to a problem. The customer gets no
    message. Solving a problem ticket solves all of its incidents."""
    found = _ticket(db, ticket)
    fields = _checked(db, found, status=status, priority=priority, type=type, group=group, assignee=assignee)
    if problem.strip():
        cause = _ticket(db, problem)
        if cause["type"] != "Problem":
            raise refuse(f"{_name(cause)} is not a problem ticket.")
        fields |= {"type": "Incident", "problem_id": cause["id"]}
    changes = []
    for name, to in fields.items():
        if found[name] != to:
            was = f"from {found[name]} " if found[name] else ""
            changes.append(f"{name.removesuffix('_id')} {was}to {to or 'nobody'}")
    if not changes:
        raise refuse(f"Nothing would change. {_name(found)} is like that already.", ticket=_line(db, found))
    return _save(db, found, f"Changed {_name(found)}: {', '.join(changes)}.", **fields)


@system.write("Apply macro")
def apply_macro(
    db: Db,
    ticket: Annotated[str, "Number, subject or requester of the ticket."],
    macro: Annotated[str, "Title of the macro."],
) -> Record:
    """Apply a macro to a ticket. If it has a text, the customer gets it at once as a public reply. Show it first with
    show_ticket_after_changes and wait for an OK."""
    found, chosen = _ticket(db, ticket), db.need("macros", macro, "title", noun="macro")
    fields, said = _effect(db, found, chosen)
    sent = f" {found['requester']} got the reply." if said else ""
    done = _save(db, found, f"Applied '{chosen['title']}'.{sent}", said, **fields)
    return {**done, "public_reply": said[2]} if said else done


@system.write("Create ticket")
def create_ticket(
    db: Db,
    subject: Annotated[str, "Subject, as short as a mail subject."],
    comment: Annotated[str, "First comment: what the customer needs. The requester can read it."],
    requester: Annotated[str, "The customer: a person or a company. Not needed for a follow-up."] = "",
    priority: Annotated[str, "Urgent, High, Normal or Low."] = "Normal",
    type: Annotated[str, "Question, Incident, Problem or Task."] = "Question",
    product: Annotated[str, "Product that it is about, for example Desk Dock."] = "",
    group: Annotated[str, "Group that should answer. Without group and assignee, Support gets it."] = "",
    assignee: Annotated[str, 'Agent who should answer. "me" means the signed-in person.'] = "",
    follow_up_to: Annotated[str, "Number of a closed ticket that this one continues."] = "",
) -> Record:
    """Create a ticket for a customer, for example after a call, or a follow-up to a closed ticket. A closed ticket
    can't be changed, so a follow-up is the way to continue it."""
    source = _ticket(db, follow_up_to) if follow_up_to.strip() else {}
    if source and source["status"] != "Closed":
        raise refuse(f"{_name(source)} is {source['status']}, not closed. Reply to it instead of creating a follow-up.")
    if not subject.strip() or not comment.strip():
        raise refuse("A ticket needs a subject and a first comment.")
    if not source and not requester.strip():
        raise refuse("Say which customer the ticket is for, by the name of a person or a company.")
    name, organization = _requester(requester or source["requester"])
    number, about = db.next_number("tickets"), _choice(product, PRODUCTS, "product") if product.strip() else ""
    blank = {"id": str(number), "subject": subject.strip()[:150], "status": "New", "assignee": "", "group": "Support"}
    blank |= {"requester": name, "organization": organization, "product": about or source.get("product", "")}
    blank |= {"priority": priority, "type": type, "tags": source.get("tags", _tag(about)), "problem_id": ""}
    blank |= {"via_followup_source_id": source.get("id", ""), "created_at": db.now, "updated_at": db.now}
    fields = _checked(db, blank, priority=priority, type=type, group=group, assignee=assignee)
    db.add("tickets", number, {**blank, **fields, "sla_metric": "", "sla_breach_at": ""})
    made = f"Created #{number} for {name} at {organization}."
    return _save(db, {**blank, **fields}, made, (PUBLIC, db.me.name, comment.strip()[:4000]))


@system.write("Merge tickets", destructive=True)
def merge_tickets(
    db: Db,
    ticket: Annotated[str, "Number or subject of the duplicate. It gets closed."],
    into: Annotated[str, "Number or subject of the ticket that stays."],
) -> Record:
    """Merge a duplicate into another ticket of the same customer. The duplicate is closed for good, and its last
    comment moves to the other ticket as an internal note. This can't be undone."""
    source, target = _ticket(db, ticket), _ticket(db, into)
    if source["id"] == target["id"]:
        raise refuse("A ticket can't be merged into itself.")
    if source["status"] not in UNSOLVED:
        raise refuse(f"{_name(source)} is {source['status']}. Only an unsolved ticket can be merged into another.")
    _checked(db, target)
    if source["organization"] != target["organization"]:
        raise refuse(f"{_name(source)} is from {source['organization']}, but {_name(target)} is from another customer.")
    moved = f"{_name(source)} was merged into this ticket and closed. Its last comment: {_last(db, source)}"
    copied = {"ccs": [source["requester"]]} if source["requester"] != target["requester"] else {}
    kept = _save(db, target, f"Merged {_name(source)} into {_name(target)}.", (INTERNAL, db.me.name, moved), **copied)
    closed = {"status": "Closed", "tags": [*source["tags"], "closed_by_merge"]}
    _save(db, source, "", (INTERNAL, db.me.name, f"Closed and merged into {_name(target)}."), **closed)
    return kept
