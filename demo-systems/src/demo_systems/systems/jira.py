"""Jira, as a demo: projects with issues that follow a workflow, sprints with a burndown, releases, and JQL."""

from __future__ import annotations

import operator
import re
from collections.abc import Callable, Iterable
from datetime import date, timedelta
from itertools import pairwise
from typing import Annotated, Any

from .. import world
from ..kit import Ask, Column, Db, Record, Screen, Skill, System, not_found, pick, refuse, without
from ..world import SEAT

CITY = world.CITY_POWER
MAYA = world.NEW_HIRE

STATUSES = ("To Do", "In Progress", "In Review", "Done")
# Where an issue can go from each status, and what that step is called
WORKFLOW = {
    "To Do": {"In Progress": "Start progress"},
    "In Progress": {"In Review": "Ask for review", "To Do": "Stop progress"},
    "In Review": {"Done": "Approve", "In Progress": "Request changes"},
    "Done": {"To Do": "Reopen"},
}
TYPES = ("Epic", "Story", "Task", "Bug")
PRIORITIES = ("Highest", "High", "Medium", "Low", "Lowest")
RESOLUTIONS = ("Done", "Won't Do", "Duplicate", "Cannot Reproduce")
LINKS = {
    "Blocks": ("blocks", "is blocked by"),
    "Relates": ("relates to", "relates to"),
    "Duplicate": ("duplicates", "is duplicated by"),
}
TONES = {
    "To Do": "calm", "In Progress": "info", "In Review": "warn", "Done": "ok", "Highest": "stop", "High": "warn",
    "Medium": "info", "Low": "calm", "Lowest": "calm", "Bug": "stop", "Story": "ok", "Task": "info", "Epic": "calm",
    "Released": "ok", "Unreleased": "calm",
}  # fmt: skip
TYPE = Column("Type", "issuetype", "status")
PRIORITY = Column("Priority", "priority", "status")
ASSIGNEE = Column("Assignee", "assignee", "person")
POINTS = Column("Points", "storyPoints", "number")
BLOCKED = Column("Blocked by", "blockedBy")
# A card on a board shows its title, its assignee, and what comes first of the rest.
CARD = (Column("Issue", "summary"), Column("Key", "key"), TYPE, PRIORITY, ASSIGNEE)

system = System(
    id="jira",
    product="Jira",
    vendor="Atlassian",
    area="Projects and teamwork",
    segment="both",
    about="Plan and track software work: issues, sprints and releases, from the first bug report to the final build.",
    terms=(
        "Work is tracked as issues (newer Jira sites say work items) in projects (spaces). An issue has a key such as "
        "RB-142, a type (Epic, Story, Task, Bug) and a status that only moves along the workflow. Its epic is its "
        "parent. A sprint has a goal and story points, a release is a version, and JQL is the search language. "
        "RB is the firmware of Room Bar 2, APP the companion app, SEC the security team."
    ),
    screens=(
        Screen(
            "RB Sprint 14",
            "issues",
            (*CARD, POINTS, BLOCKED),
            group="status",
            order=STATUSES,
            board=True,
            only={"sprint": "RB Sprint 14"},
        ),
        Screen(
            "RB backlog",
            "issues",
            (
                Column("Issue", "summary", under="key"),
                TYPE,
                Column("Status", "status", "status"),
                PRIORITY,
                ASSIGNEE,
                POINTS,
                BLOCKED,
            ),
            group="sprint",
            order=("RB Sprint 14", "RB Sprint 15", "Backlog"),
            only={"project": "RB", "hierarchyLevel": 0, "resolution": None},
        ),
        Screen(
            "Releases",
            "versions",
            (
                Column("Version", "name", under="description"),
                Column("Status", "status", "status"),
                Column("Progress", "percentDone", "percent"),
                Column("Start date", "startDate", "date"),
                Column("Release date", "releaseDate", "date"),
            ),
            group="project",
            order=("RB", "APP"),
        ),
        Screen(
            "SEC board",
            "issues",
            (*CARD, Column("Due date", "duedate", "date"), BLOCKED),
            group="status",
            order=STATUSES,
            board=True,
            only={"project": "SEC", "hierarchyLevel": 0},
        ),
        Screen(
            "Comments",
            "comments",
            (Column("Text", "body", under="issue"), Column("By", "author", "person"), Column("On", "created", "date")),
            sort="-created",
        ),
    ),
    asks=(
        Ask("What still blocks the Room Bar 2 release candidate?", "get_jira_issue", {"issue": "RB-150"}),
        Ask("Will the firmware team finish this sprint?", "get_jira_board_sprint_data", {"project": "RB"}),
        Ask(
            "What is on my plate in Jira?",
            "search_jira_issues_using_jql",
            {"jql": "assignee = currentUser() AND resolution = Unresolved ORDER BY due ASC"},
        ),
        Ask(f"Why is {CITY} still waiting for the penetration test?", "get_jira_issue", {"issue": "SEC-47"}),
        Ask("How far is firmware 2.1, and what is left in it?", "get_jira_project_versions", {"version": "2.1"}),
        Ask("Which firmware bugs are open?", "search_jira_issues", {"project": "RB", "issue_type": "Bug"}),
        Ask("What happened with RB-142 since it was reported?", "list_jira_issue_changelogs", {"issue": "RB-142"}),
        Ask(
            "The fix for the two silent seconds is approved. Set RB-147 to done.",
            "transition_jira_issue",
            {"issue": "RB-147", "status": "Done", "resolution": "Done"},
        ),
        Ask(
            "Nobody works on the update that starts again from zero. Give it to Kenji and put it into this sprint.",
            "edit_jira_issue",
            {"issue": "Update starts again from zero", "fields": {"assignee": "Kenji Mori", "sprint": "active"}},
        ),
        Ask(
            "Report a firmware bug: the clock is an hour off after wake-up. High priority, for Henrietta.",
            "create_jira_issue",
            {
                "project": "RB",
                "issue_type": "Bug",
                "summary": "Clock is an hour off after wake-up",
                "description": "In the morning the bar shows the time from an hour ago. A restart puts it right.",
                "fields": {"priority": "High", "assignee": "Henrietta Mueller", "parent": "RB-88"},
            },
        ),
    ),
    skill=Skill(
        name="issues-and-sprints",
        description=(
            "Use when the user asks about Jira: an issue or bug by key or topic, what is assigned to them, what blocks "
            "a release, whether a sprint will be finished, what happened to an issue, or when they want to create, "
            "assign, move, link, edit or comment on one."
        ),
        body="""Help the person follow software work in Jira and move it along.

## Find out

- One issue, or "why does this wait?": call `get_jira_issue`. The links and the comments usually have the reason.
- "My issues": call `search_jira_issues_using_jql` with `assignee = currentUser() AND resolution = Unresolved`.
- Other lists: `search_jira_issues` takes plain filters and shows the JQL that it used.
- "Will we finish the sprint?": call `get_jira_board_sprint_data`. Compare the points that remain with the guideline and
  the days that are left. Then name the issues that the goal depends on.
- "Can we release?": call `get_jira_project_versions` with the version. "What happened?": `list_jira_issue_changelogs`.

## Change something

1. Look the issue up first, so you change the right one. Before you create one, search for a duplicate.
2. Say what will change, with the key, and wait for the person to agree.
3. An issue moves one step at a time. `list_jira_issue_transitions` says where it can go, `transition_jira_issue` moves
   it. Done needs a resolution, so ask for it when the person didn't say.
4. `edit_jira_issue` assigns an issue, puts it into a sprint and changes its other fields. For the rest there are
   `create_jira_issue_link` and `add_comment_to_jira_issue`.
5. When a rule says no, explain it in one sentence and offer the way that Jira suggests. Don't work around it.

## How to answer

- Lead with the answer. Then list at most seven issues, each with key, summary, status and assignee.
- Say what blocks what, in that order: "RB-142 blocks RB-150".
- Say "four days left" instead of only giving the date.""",
    ),
    tones=TONES,
)

# Key, name, lead, kind of board, components, what it is for
PROJECTS = (
    ("RB", "Room Bar 2 Firmware", "Lidia Holloway", "Scrum",
     ["Audio", "Camera", "Power", "Release", "Setup", "Updates"], "The software inside the second Room Bar."),
    ("APP", "Companion App", "Grady Archie", "Scrum",
     ["Booking", "Devices", "Map", "Setup", "Sign-in"], "The phone app that books rooms and sets up their devices."),
    ("SEC", "IT Security", "Felix Andersson", "Kanban",
     ["Access", "Customers", "Network", "Products"], "Findings, access, and what customers ask about security."),
)  # fmt: skip

# Number, name, project, state, first and last day, story points at the start (only for closed ones), goal
SPRINTS = (
    ("204", "RB Sprint 13", "RB", "closed", -22, -8, 37, "Sound holds up in rooms with glass walls."),
    ("211", "RB Sprint 14", "RB", "active", -8, 6, None, "A release candidate that wakes up every single time."),
    ("218", "RB Sprint 15", "RB", "future", 6, 20, None, "The release candidate is with Trey Research, fully checked."),
    ("206", "APP Sprint 27", "APP", "closed", -17, -3, 21, "5.3 is in the stores, with a map of every floor."),
    ("213", "APP Sprint 28", "APP", "active", -3, 11, None, "A new Room Bar 2 is set up in under five minutes."),
    ("220", "APP Sprint 29", "APP", "future", 11, 25, None, "Ten rooms in one go."),
)

# Number, name, project, status, first day, release day, what is in it
VERSIONS = (
    ("10030", "2.1", "RB", "Unreleased", -22, world.LAUNCH - 14, "On every Room Bar 2 that leaves the plant"),
    ("10036", "2.2", "RB", "Unreleased", world.LAUNCH - 14, world.LAUNCH + 44, "First update after the launch"),
    ("10041", "5.3", "APP", "Released", -45, -4, "Free rooms on a map"),
    ("10047", "5.3.1", "APP", "Unreleased", -3, -1, "Repairs the sign-in on older phones"),
    ("10044", "5.4", "APP", "Unreleased", -3, world.LAUNCH - 7, "Sets up a Room Bar 2 from the phone"),
)

# By project, sprint and version: number, type, summary, its epic (or a component, when it has none), status, priority,
# assignee, story points, day it was created, and day of its last step in the workflow
ISSUES = {
    ("RB", None, "2.1"): (
        (88, "Epic", "Standby and wake-up", "Power", "In Progress", "High", "Henrietta", None, -96, -52),
        (91, "Epic", "Clear sound in long rooms", "Audio", "Done", "High", "Johanna", None, -94, -3),
        (96, "Epic", "Updates without a visit", "Updates", "In Progress", "High", "Kenji", None, -89, -43),
        (104, "Epic", "From release candidate to first bar", "Release", "In Progress", "High", "Irvin", None, -74, -26),
        (117, "Epic", "Ready five minutes after unboxing", "Setup", "In Progress", "Medium", "Grady", None, -54, -25),
        (141, "Bug", "Update starts again from zero when the network drops", 96, "To Do", "High", None, 3, -19, None),
    ),
    ("RB", None, "2.2"): (
        (127, "Epic", "After the launch", "Release", "To Do", "Low", "Lidia", None, -43, None),
        (129, "Story", "Count people in the room without pictures", 127, "To Do", "Medium", "Lidia", 8, -40, None),
        (133, "Story", "Two bars as one in a long room", 127, "To Do", "Medium", None, 13, -27, None),
        (139, "Bug", "Speakers hum with a charger next to the bar", 127, "To Do", "Low", None, 2, -22, None),
    ),
    ("RB", 13, "2.1"): (
        (118, "Story", "Touch wakes the bar in under a second", 88, "Done", "High", "Henrietta", 5, -52, -12),
        (121, "Bug", "Sound drops when two calls start at once", "Audio", "Done", "Highest", "Henrietta", 8, -50, -15),
        (124, "Story", "Look for new firmware every night at three", 96, "Done", "Medium", "Kenji", 3, -47, -14),
        (126, "Task", "Tune the microphones for glass walls", 91, "Done", "High", "Johanna", 8, -44, -10),
        (130, "Bug", "Volume is back at 40 percent after a restart", "Audio", "Done", "Low", "Henrietta", 2, -38, -13),
        (134, "Task", "Sort the beta feedback from Woodgrove Bank", 104, "Done", "Medium", "Lidia", 3, -26, -9),
        (136, "Story", "First start in five languages", 117, "Done", "Medium", "Grady", 5, -25, -11),
    ),
    ("RB", 14, "2.1"): (
        (131, "Bug", "Echo in rooms longer than eight meters", 91, "Done", "High", "Johanna", 8, -37, -3),
        (135, "Story", "Show the room name on the first start", 117, "Done", "Low", "Grady", 3, -26, -5),
        (138, "Story", "Wake up when someone walks in", 88, "Done", "High", "Henrietta", 5, -24, -5),
        (140, "Story", "Go back to the old version when an update fails", 96, "In Review", "High", "Kenji", 3, -21, -2),
        (142, "Bug", "Bar stays dark after a night in standby", 88, "In Progress", "Highest", "Henrietta", 5, -17, -6),
        (143, "Task", "Measure power use in standby for the data sheet", 88, "Done", "Medium", "Johanna", 2, -16, -1),
        (144, "Task", "Sign firmware images with the new key", 96, "Done", "High", "Kenji", 3, -15, -4),
        (145, "Task", "Release notes for 2.1", 104, "In Review", "Medium", SEAT, 1, -14, -1),
        (147, "Bug", "First two seconds are silent after wake-up", 88, "In Review", "High", "Johanna", 3, -12, -1),
        (149, "Task", "Night run: twelve bars, five nights", 88, "In Progress", "High", "Rosalind", 2, -10, -5),
        (150, "Task", "Build and tag release candidate 2.1", 104, "To Do", "Highest", "Henrietta", 2, -9, None),
        (151, "Bug", "Light blinks red when the camera is covered", "Camera", "To Do", "Medium", "Grady", 1, -6, None),
        (153, "Task", "Decide what ships if the standby fix is late", 104, "To Do", "High", SEAT, 1, -2, None),
    ),
    ("RB", 15, "2.1"): (
        (146, "Story", "Update all beta bars in one night", 96, "To Do", "Medium", "Kenji", 5, -13, None),
        (148, "Bug", "Camera zooms in on the glass door", "Camera", "To Do", "Medium", "Henrietta", 3, -11, None),
        (154, "Task", "Full regression run on the release candidate", 104, "To Do", "High", "Rosalind", 8, -2, None),
        (155, "Task", "Hand the release candidate to Trey Research", 104, "To Do", "Highest", "Irvin", 2, -2, None),
        (157, "Task", "Set the plant line to firmware 2.1", 104, "To Do", "High", "Walt", 3, -1, None),
    ),
    ("RB", None, None): (
        (152, "Bug", "Bar needs the plug pulled every morning", 88, "Done", "High", "Henrietta", None, -5, -4),
        (156, "Task", f"Pick starter issues for {MAYA}", None, "To Do", "Medium", "Henrietta", 1, -2, None),
    ),
    ("APP", None, "5.3"): (
        (180, "Epic", "Free rooms on a map", "Map", "Done", "High", "Grady", None, -56, -5),
    ),
    ("APP", None, "5.4"): (
        (201, "Epic", "Set up a Room Bar 2 from the phone", "Setup", "In Progress", "High", "Grady", None, -26, -18),
        (214, "Task", "Choose two more languages for 5.4", 201, "To Do", "High", SEAT, 1, -3, None),
    ),
    ("APP", None, None): (
        (172, "Story", "Dark mode", "Booking", "To Do", "Low", None, 3, -71, None),
        (198, "Bug", "Air Monitor shows yesterday's values", "Devices", "To Do", "Medium", None, 3, -28, None),
    ),
    ("APP", 27, "5.3"): (
        (183, "Story", "Show free rooms on a map of the floor", 180, "Done", "High", "Grady", 8, -49, -9),
        (186, "Story", "Book the room you stand in", 180, "Done", "Medium", "Grady", 5, -45, -6),
        (190, "Bug", "Booking disappears after midnight", "Booking", "Done", "High", "Kenji", 3, -36, -12),
        (194, "Task", "Texts for the map in five languages", 180, "Done", "Medium", "Nina", 2, -31, -7),
    ),
    ("APP", 28, "5.3.1"): (
        (213, "Bug", "Sign-in goes in circles on older phones", "Sign-in", "In Review", "Highest", "Kenji", 3, -3, -1),
    ),
    ("APP", 28, "5.4"): (
        (203, "Story", "Add a new bar with the code on its label", 201, "In Progress", "High", "Grady", 5, -23, -2),
        (205, "Story", "Show when a bar is asleep", 201, "Done", "Medium", "Henrietta", 3, -20, -1),
        (206, "Story", "Start a firmware update from the app", 201, "To Do", "High", "Kenji", 5, -20, None),
        (209, "Task", "Screenshots for the installer guide", 201, "To Do", "Medium", "Nina", 2, -9, None),
        (211, "Bug", "German text is cut off on the start button", "Setup", "To Do", "Low", "Grady", 1, -5, None),
    ),
    ("APP", 29, "5.4"): (
        (207, "Story", "Set up ten rooms in one go", 201, "To Do", "High", None, 8, -16, None),
        (212, "Task", "Help page for the status light", "Devices", "To Do", "Low", "Nina", 2, -4, None),
    ),
    ("SEC", None, None): (
        (40, "Epic", f"Security evidence for {CITY}", "Customers", "In Progress", "Highest", "Felix", None, -35, -34),
        (41, "Task", "Penetration test of Room Bar and Room Cloud", 40, "Done", "Highest", "Felix", None, -34, -9),
        (43, "Bug", "Old page on the bar opens without a password", 40, "Done", "Highest", "Henrietta", None, -12, -6),
        (44, "Bug", "All beta bars share one admin password", 40, "Done", "High", "Kenji", None, -12, -7),
        (45, "Bug", "Room Cloud tells its version to anyone", 40, "In Progress", "Medium", "Kenji", None, -12, -3),
        (46, "Task", "Customer version of the penetration test", 40, "In Review", "Highest", "Allan", None, -8, -3),
        (47, "Task", f"Send the penetration test to {CITY}", 40, "To Do", "Highest", "Felix", None, -8, None),
        (48, "Task", f"Answer the security questions from {CITY}", 40, "In Progress", "High", "Felix", None, -7, -5),
        (49, "Task", "Firewall rules for the London office", "Network", "In Progress", "High", "Kenji", None, -6, -4),
        (51, "Task", "Register the London badge readers", "Access", "To Do", "High", "Felix", None, -5, None),
        (52, "Task", "Security rules for meeting room devices", "Products", "In Review", "Medium", SEAT, None, -5, -2),
        (54, "Task", f"Code and signing rights for {MAYA}", "Access", "To Do", "Medium", "Kenji", None, -4, None),
    ),
}  # fmt: skip

# Who reports most issues of a type. In the security project it is Felix.
REPORTERS = {"Epic": SEAT, "Story": "Lidia", "Task": "Irvin", "Bug": "Rosalind"}

# What else there is to know: key, due day, reporter, labels, description
DETAILS = (
    ("RB-88", None, None, "", "The bar sleeps while the room is empty and is ready before people sit down."),
    ("RB-129", None, None, "", "A number is enough: four of eight seats are taken. No picture leaves the bar."),
    ("RB-140", None, None, "", "If the bar fails to start twice after an update, it loads the version before."),
    ("RB-141", None, "Samira", "beta", "After a lost connection, the whole download starts over."),
    ("RB-142", None, None, "standby beta",
     "After eight hours in standby, one bar in twenty ignores touch, sensor and calls. Only pulling the plug helps. "
     "Seen on pilot units 7 and 12 in Louisville and on one bar at Woodgrove Bank."),
    ("RB-143", None, "Lidia", "standby", "Result: 0.9 watts in standby, 9.6 watts with standby switched off."),
    ("RB-145", 4, "Nina", "", "One page for installers and customers: what is new, and what is still open."),
    ("RB-147", None, None, "standby", "The bar lights up at once, but people say hello and nobody hears it."),
    ("RB-149", 1, None, "standby", "They go to sleep at 18:00 and get a call at 07:30. All twelve have to answer."),
    ("RB-150", 6, None, "", "Goes to Trey Research and to the beta bars. Needs both standby bugs fixed."),
    ("RB-151", None, "Samira", "beta", "A covered camera is no fault. Three people at Woodgrove Bank called about it."),
    ("RB-152", None, "Samira", "beta", "Woodgrove Bank restarts the bar on floor 3 by hand before the first meeting."),
    ("RB-153", 3, None, "standby", "Ship 2.1 with standby switched off, or move the release candidate by a week?"),
    ("RB-154", 12, None, "", "214 checks. Takes two people about four days."),
    ("RB-155", 13, None, "", "They need it for the sound part of the certification."),
    ("RB-156", 13, SEAT, "", "Three small ones for her first two weeks. Nothing that the release depends on."),
    ("RB-157", 20, "Lee", "", "Firmware goes in at station 4. From this day on, every bar leaves with 2.1."),
    ("APP-203", None, None, "", "The installer scans the label and picks the room. The bar does the rest."),
    ("APP-207", None, None, "", "Woodgrove Bank has 120 rooms. Nobody wants to do that one by one."),
    ("APP-209", 8, "Lidia", "", "Eleven pictures, English only. The first draft of the guide needs them."),
    ("APP-213", -1, "Samira", "", "After the sign-in, the app asks for the sign-in again. It never ends."),
    ("APP-214", 7, "Lidia", "", "Sales asks for Dutch, Japanese and Polish. There is time for two of them."),
    ("SEC-41", None, "Allan", "", "An outside team spent eight days on it. The report has 52 pages."),
    ("SEC-45", 9, None, "", "Medium finding. The number tells an attacker which door to try first."),
    ("SEC-46", -1, None, "", "The full report names servers and people. The customer gets it without them."),
    ("SEC-47", 1, "Priya", "", "Their security team reads it before any room goes on the network."),
    ("SEC-48", 4, "Priya", "", "84 questions about encryption, updates and where data is stored."),
    ("SEC-49", 10, "Carla", "", "Meeting rooms, guests and door readers each get a network of their own."),
    ("SEC-51", 8, "Carla", "", "Can start as soon as the right model is here."),
    ("SEC-52", 5, "Allan", "", "Four pages that every product team signs. Room Bar 2 is the first."),
    ("SEC-54", 11, SEAT, "", "Mail comes from the service desk, code from us. Signing rights follow the training."),
)  # fmt: skip

# First issue, kind of link, second issue
LINKED = (
    ("RB-142", "Blocks", "RB-150"), ("RB-147", "Blocks", "RB-150"), ("RB-150", "Blocks", "RB-154"),
    ("RB-150", "Blocks", "RB-155"), ("RB-154", "Blocks", "RB-157"), ("RB-140", "Blocks", "APP-206"),
    ("SEC-46", "Blocks", "SEC-47"), ("RB-152", "Duplicate", "RB-142"), ("RB-149", "Relates", "RB-142"),
    ("RB-153", "Relates", "RB-142"), ("RB-143", "Relates", "RB-153"), ("RB-141", "Relates", "RB-140"),
    ("APP-205", "Relates", "RB-138"), ("SEC-43", "Relates", "SEC-41"), ("SEC-44", "Relates", "SEC-41"),
    ("SEC-45", "Relates", "SEC-41"), ("SEC-48", "Relates", "SEC-47"),
)  # fmt: skip

# What changed besides the status: issue, days ago, by, field, old value, new value
HISTORY = (
    ("RB-129", 12, "Lidia", "fixVersions", "2.1", "2.2"),
    ("RB-140", 8, "Irvin", "sprint", "RB Sprint 13", "RB Sprint 14"),
    ("RB-141", 5, "Samira", "priority", "Medium", "High"),
    ("RB-142", 16, "Rosalind", "priority", "High", "Highest"),
    ("RB-142", 8, "Irvin", "sprint", "RB Sprint 13", "RB Sprint 14"),
    ("RB-145", 1, "Nina", "assignee", "Nina Okafor", SEAT),
    ("RB-151", 5, "Irvin", "sprint", "Backlog", "RB Sprint 14"),
    ("RB-153", 2, "Irvin", "sprint", "Backlog", "RB Sprint 14"),
    ("APP-205", 3, "Grady", "sprint", "APP Sprint 27", "APP Sprint 28"),
    ("APP-213", 2, "Grady", "sprint", "Backlog", "APP Sprint 28"),
    ("SEC-46", 3, "Felix", "assignee", "Felix Andersson", "Allan Deyoung"),
    ("SEC-52", 2, "Allan", "assignee", "Allan Deyoung", SEAT),
)

# Issue, days ago, time, by, text
COMMENTS = (
    ("RB-131", 3, "15:50", "Johanna", "Gone in the eleven-meter room here and in the long room in Munich. Closing it."),
    ("RB-140", 2, "09:20", "Kenji", "Works 48 times out of 50. My network caused the two misses, not the bar."),
    ("RB-141", 5, "10:30", "Samira", "Not rare: two bars at Woodgrove Bank needed three nights for one update."),
    ("RB-142", 6, "16:10", "Henrietta", "After eight hours the power chip sleeps deeper. Our wake signal is too weak."),
    ("RB-142", 2, "07:55", "Rosalind", "Night three with your new build: eleven of twelve woke up. Not unit 7."),
    ("RB-142", 1, "17:30", "Henrietta", "Tonight's build signals longer. If all twelve answer, this goes to review."),
    ("RB-145", 1, "13:20", "Nina", f"One page, nine points. {SEAT}, please read it before the build goes out."),
    ("RB-147", 3, "13:05", "Johanna", "The amplifier needs 1.8 seconds to start. It now starts with the sensor."),
    ("RB-147", 1, "15:40", "Johanna", "Ready. Henrietta Mueller, it touches the wake-up code that you are changing."),
    ("RB-149", 1, "08:05", "Rosalind", "Eleven of twelve again last night. Unit 7 is the one that stays dark."),
    ("RB-150", 1, "09:15", "Irvin", "If this moves, the sound measurements at Trey Research move too."),
    ("RB-151", 1, "16:45", "Grady", "I'd use a steady white light. Red should mean that something is broken."),
    ("RB-152", 4, "11:10", "Henrietta", "Same fault as RB-142. The log from Woodgrove Bank is over there now."),
    ("RB-153", 2, "10:05", "Irvin", f"No standby: nine watts all night. Waiting: one week. {SEAT}, it's your call."),
    ("RB-153", 1, "18:15", "Lidia", "I'd rather wait the week. Low power in standby is printed on the box."),
    ("APP-206", 2, "09:40", "Kenji", "Waits for RB-140. I don't want an update button without a way back."),
    ("APP-213", 2, "08:50", "Samira", "Fourteen calls since 5.3 went out, all from phones older than four years."),
    ("APP-213", 1, "09:40", "Kenji", "The app trusted the clock of the phone. Once this is reviewed, 5.3.1 can go."),
    ("SEC-41", 9, "17:20", "Felix", "No critical findings, one high, two medium, five low. The high one is SEC-43."),
    ("SEC-43", 6, "12:15", "Henrietta", "Left over from the first Room Bar. Gone in the current build, and confirmed."),
    ("SEC-46", 3, "15:35", "Felix", "52 pages are now 14. Allan Deyoung, can you check it before it leaves the house?"),
    ("SEC-47", 1, "12:55", "Priya", "Graham Holt asked again today. 28 rooms wait for this one document."),
    ("SEC-47", 1, "14:30", "Felix", "It goes out on the day that Allan Deyoung says yes."),
    ("SEC-48", 2, "10:50", "Felix", "61 of 84 are answered. The rest is about where room data is stored."),
    ("SEC-51", 1, "09:55", "Carla", "Not before next week. The first delivery was the wrong model, so it went back."),
)

NAMES = {None: None, SEAT: SEAT, **{p.first_name: p.name for p in world.PEOPLE}}
EMPTY = ("description", "resolution", "assignee", "parent", "storyPoints", "duedate", "resolutiondate", "blockedBy")


def _new(project: str, number: int, kind: str, **known: Any) -> Record:
    """An issue with every field, so that an empty one is empty and not missing."""
    return {
        "key": f"{project}-{number}",
        "project": project,
        "issuetype": kind,
        "hierarchyLevel": int(kind == "Epic"),
        "status": "To Do",
        "priority": "Medium",
        # Epics and the security team have no backlog.
        "sprint": None if kind == "Epic" or project == "SEC" else "Backlog",
        **dict.fromkeys(EMPTY),
        **{name: [] for name in ("fixVersions", "components", "labels", "changelog")},
        **known,
    }


def _past(db: Db, offset: int, clock: str = "09:00") -> str:
    """A moment on a working day. A weekend moves back to Friday, so that nothing happens in the future."""
    day = db.start + timedelta(days=offset)
    return f"{day - timedelta(days=max(0, day.weekday() - 4))}T{clock}:00Z"


def _planned(db: Db, offset: int) -> str:
    return _past(db, offset)[:10] if offset < 0 else db.workday(offset)


def _line(at: str, by: str, field: str, old: Any, new: Any) -> Record:
    """One change in the history of an issue."""
    old, new = (", ".join(v) if isinstance(v, list) else v for v in (old, new))
    return {"created": at, "author": by, "field": field, "from": old, "to": new}


def _log(db: Db, key: str, status: str, created: int, moved: int, worker: str, reporter: str) -> list[Record]:
    """The history of an issue: what HISTORY says, and its way to the status that it has, in even steps."""
    known = [(ago, by, *change) for k, ago, by, *change in HISTORY if k == key]
    lines = [_line(_past(db, -ago, "08:50"), NAMES[by], *change) for ago, by, *change in known]
    worker = next((old for _, _, field, old, _ in known if field == "assignee"), worker)
    way = STATUSES[: STATUSES.index(status) + 1]
    for n, (old, new) in enumerate(pairwise(way), 1):
        at = _past(db, created + round((moved - created) * n / (len(way) - 1)), f"{8 + 3 * n}:{-moved * 7 % 60:02}")
        lines.append(_line(at, reporter if new == "Done" else worker, "status", old, new))
    if status == "Done":
        twin = any(link[:2] == (key, "Duplicate") for link in LINKED)
        lines.append(_line(at, reporter, "resolution", None, "Duplicate" if twin else "Done"))
    return sorted(lines, key=lambda line: line["created"])


@system.seed
def seed(db: Db) -> None:
    def fill(table: str, names: str, rows: Iterable[tuple], key: str = "id") -> None:
        db.fill(table, [dict(zip(names.split(), row, strict=True)) for row in rows], key=key)

    fill("projects", "key name lead board components description", PROJECTS, key="key")
    sprints = [(*who, db.workday(first), db.workday(last), points, goal) for *who, first, last, points, goal in SPRINTS]
    fill("sprints", "id name project state startDate endDate committed goal", sprints)
    versions = [(*who, _planned(db, first), _planned(db, last), about) for *who, first, last, about in VERSIONS]
    fill("versions", "id name project status startDate releaseDate description", versions)
    fill("links", "id from type to", [(str(20311 + n * 4), *row) for n, row in enumerate(LINKED)])
    comments = [
        (str(31407 + n * 13), key, NAMES[by], _past(db, -ago, clock), body)
        for n, (key, ago, clock, by, body) in enumerate(COMMENTS)
    ]
    fill("comments", "id issue author created body", comments)
    details = {key: rest for key, *rest in DETAILS}
    parts = {f"{at[0]}-{row[0]}": row[3] for at, rows in ISSUES.items() for row in rows if row[1] == "Epic"}
    issues = []
    for (project, sprint, version), rows in ISSUES.items():
        for number, kind, summary, under, status, priority, assignee, points, created, moved in rows:
            key = f"{project}-{number}"
            parent = f"{project}-{under}" if isinstance(under, int) else None
            due, reporter, labels, about = details.get(key, (None, None, "", None))
            reporter = NAMES[reporter or ("Felix" if project == "SEC" else REPORTERS[kind])]
            log = _log(db, key, status, created, moved, NAMES[assignee], reporter)
            opened = _past(db, created, f"08:{number % 45:02}")
            told = [c["created"] for c in db.rows("comments", issue=key)]
            issue = _new(
                project,
                number,
                kind,
                summary=summary,
                description=about,
                status=status,
                priority=priority,
                assignee=NAMES[assignee],
                reporter=reporter,
                parent=parent,
                storyPoints=points,
                fixVersions=[version] if version else [],
                components=[part] if (part := parts.get(parent, under)) else [],
                labels=labels.split(),
                duedate=None if due is None else _planned(db, due),
                created=opened,
                updated=max([opened, *told, *(line["created"] for line in log)]),
                changelog=log[::-1],
            )
            if sprint:
                issue["sprint"] = f"{project} Sprint {sprint}"
            if status == "Done":
                issue |= {"resolution": log[-1]["to"], "resolutiondate": log[-1]["created"]}
            issues.append(issue)
    db.fill("issues", sorted(issues, key=lambda i: _order(i["key"])), key="key")
    _recount(db)


# ---- Helpers ---------------------------------------------------------------------------------------------------------


def _issue(db: Db, issue: str) -> Record:
    return db.need("issues", issue, "summary", noun="issue")


def _linked(db: Db, key: str) -> list[tuple[str, Record]]:
    """The issues that this one is linked to, each with the words that Jira shows for the link."""
    found = []
    for link in db.rows("links"):
        outward, inward = LINKS[link["type"]]
        if link["from"] == key:
            found.append((outward, db.get("issues", link["to"])))
        elif link["to"] == key:
            found.append((inward, db.get("issues", link["from"])))
    return found


def _blockers(db: Db, key: str) -> list[Record]:
    """The issues that have to be done before this one and aren't yet."""
    return [other for words, other in _linked(db, key) if words == "is blocked by" and other["status"] != "Done"]


def _recount(db: Db) -> None:
    """Brings along what depends on other issues: what blocks an issue, and how far each version is."""
    issues = db.rows("issues")
    for issue in issues:
        db.change("issues", issue["key"], blockedBy=", ".join(b["key"] for b in _blockers(db, issue["key"])) or None)
    for version in db.rows("versions"):
        inside = [i for i in issues if version["name"] in i["fixVersions"] and i["issuetype"] != "Epic"]
        done = sum(i["status"] == "Done" for i in inside)
        share = round(100 * done / max(1, len(inside)))
        db.change("versions", version["id"], issuesCount=len(inside), issuesDone=done, percentDone=share)


def _save(db: Db, issue: Record, **fields: Any) -> Record:
    """Changes an issue as Jira does it: every field gets a line in the history, with the newest on top."""
    changed = [name for name, value in fields.items() if issue[name] != value and name != "resolutiondate"]
    log = [_line(db.now, db.me.name, name, issue[name], fields[name]) for name in reversed(changed)]
    db.change("issues", issue["key"], **fields, changelog=[*log, *issue["changelog"]], updated=db.now)
    _recount(db)
    return _brief(db, db.get("issues", issue["key"]))


def _sprint(db: Db, project: str, sprint: str) -> Record:
    """A sprint by its name, or the one that runs now or comes next in a project."""
    sprints = db.rows("sprints", project=project)
    if not sprints:
        raise refuse(f"{project} has a Kanban board, so it works without sprints.")
    state = {"active": "active", "current": "active", "next": "future"}.get(sprint.strip().casefold())
    return next((s for s in sprints if s["state"] == state), None) or db.need("sprints", sprint, "name", noun="sprint")


def _points(issues: Iterable[Record]) -> int:
    return sum(i["storyPoints"] or 0 for i in issues)


def _filled(record: Record) -> Record:
    return {name: value for name, value in record.items() if value not in (None, "", [])}


def _brief(db: Db, issue: Record) -> Record:
    """An issue as a row in a list."""
    fields = ("key", "summary", "issuetype", "status", "resolution", "priority", "storyPoints", "sprint", "duedate")
    row = {**pick(issue, *fields), "assignee": issue["assignee"] or "Unassigned", "blockedBy": issue["blockedBy"]}
    if issue["duedate"] and issue["status"] != "Done" and issue["duedate"] < db.today.isoformat():
        row["daysOverdue"] = (db.today - date.fromisoformat(issue["duedate"])).days
    return _filled(row)


# ---- JQL -------------------------------------------------------------------------------------------------------------

# How people and JQL write a field, in small letters and without spaces, and what the records call it
FIELDS = {
    "project": "project", "space": "project", "type": "issuetype", "issuetype": "issuetype", "status": "status",
    "statuscategory": "statusCategory", "priority": "priority", "resolution": "resolution", "assignee": "assignee",
    "reporter": "reporter", "sprint": "sprint", "parent": "parent", "epiclink": "parent", "epic": "parent",
    "fixversion": "fixVersions", "fixversions": "fixVersions", "component": "components", "components": "components",
    "labels": "labels", "key": "key", "issue": "key", "issuekey": "key", "summary": "summary", "text": "text",
    "description": "description", "comment": "comment", "storypoints": "storyPoints", "points": "storyPoints",
    "due": "duedate", "duedate": "duedate", "created": "created", "updated": "updated", "resolved": "resolutiondate",
    "resolutiondate": "resolutiondate", "issuelinktype": "issueLinkType",
}  # fmt: skip
CHOICES = {
    "issuetype": TYPES,
    "status": STATUSES,
    "statusCategory": ("To Do", "In Progress", "Done"),
    "priority": PRIORITIES,
    "resolution": (*RESOLUTIONS, "Unresolved"),
    "components": sorted({part for project in PROJECTS for part in project[4]}),
    "issueLinkType": sorted({words for pair in LINKS.values() for words in pair}),
}
DATES = ("duedate", "created", "updated", "resolutiondate")
COMPARE = {">": operator.gt, ">=": operator.ge, "<": operator.lt, "<=": operator.le}
WORD = r"\"[^\"]*\"|'[^']*'|[^\s,()]+(?:\(\))?"
SIGN = r"!=|!~|[<>]=?|=|~|not\s+in\b|in\b|is\s+not\b|is\b"
CLAUSE = re.compile(rf"\s*(\"[^\"]+\"|\w+)\s*({SIGN})\s*(\((?:[^()]|\(\))*\)|{WORD})", re.IGNORECASE)
JOINT = re.compile(r"\s*(and\b|or\b|\)|$)", re.IGNORECASE)
EXAMPLE = 'project = RB AND status IN ("In Progress", "In Review") AND assignee = currentUser() ORDER BY priority DESC'

Check = Callable[[Record], bool]


def _field(name: str, known: Iterable[str] = FIELDS.values()) -> str:
    field = FIELDS.get(re.sub(r"[\s_\"]", "", name.casefold()))
    if field not in known:
        raise not_found(f"'{name.strip()}' is not a field that can be used here.", dict.fromkeys(known))
    return field


def _known(db: Db, field: str, value: Any) -> Any:
    """A value as Jira stores it, however it was written. When nothing fits, it says what there is."""
    text = str(value).strip()
    if field in ("assignee", "reporter"):
        return db.person(text).name
    if field in ("key", "parent"):
        return _issue(db, text)["key"]
    if field == "project":
        return db.need("projects", text, "name", noun="project")["key"]
    if field in ("sprint", "fixVersions"):
        return db.need("sprints" if field == "sprint" else "versions", text, "name", noun=field)["name"]
    if field == "storyPoints" and not re.fullmatch(r"\d{1,3}(\.0)?", text):
        raise refuse(f"Story points are a whole number such as 3, not '{text}'.")
    if field in DATES:
        if far := re.fullmatch(r"([+-]?\d{1,4})([dw])", text):
            return (db.today + timedelta(days=int(far[1]) * (7 if far[2] == "w" else 1))).isoformat()
        try:
            return date.fromisoformat(text.replace("/", "-")[:10]).isoformat()
        except ValueError:
            raise refuse(f"'{text}' is not a date. Write it like {db.today.isoformat()} or -7d.") from None
    if field in CHOICES:
        found = next((c for c in CHOICES[field] if c.casefold() == text.casefold()), None)
        if not found:
            raise not_found(f"{field} has no value '{text}'.", CHOICES[field])
        return found
    return int(float(text)) if field == "storyPoints" else text


def _values(db: Db, issue: Record, field: str) -> list[Any]:
    """What an issue has in a field, always as a list. It is empty when the field is."""
    if field == "statusCategory":
        return ["In Progress" if issue["status"] == "In Review" else issue["status"]]
    if field == "issueLinkType":
        return [words for words, _ in _linked(db, issue["key"])]
    if field in ("text", "comment"):
        said = [c["body"] for c in db.rows("comments", issue=issue["key"])]
        return said if field == "comment" else [issue["summary"], issue["description"] or "", *said]
    value = issue[field]
    if value in (None, [], "Backlog"):
        return []
    if field in DATES:
        return [value[:10]]
    return value if isinstance(value, list) else [value]


def _order(value: Any) -> list[tuple[int, str]]:
    """What a value is compared by. Priorities and statuses have an order of their own, and RB-88 is before RB-142."""
    for known in (PRIORITIES[::-1], STATUSES):
        if value in known:
            return [(known.index(value), "")]
    return [(int(part), "") if part.isdecimal() else (-1, part) for part in str(value).split("-")]


def _function(db: Db, name: str) -> list[str]:
    """The values that a JQL function stands for."""
    monday = db.today - timedelta(days=db.today.weekday())
    known = {
        "currentUser()": [db.me.name],
        "openSprints()": [s["name"] for s in db.rows("sprints", state="active")],
        "futureSprints()": [s["name"] for s in db.rows("sprints", state="future")],
        "closedSprints()": [s["name"] for s in db.rows("sprints", state="closed")],
        "unreleasedVersions()": [v["name"] for v in db.rows("versions", status="Unreleased")],
        "now()": [db.today.isoformat()],
        "startOfWeek()": [monday.isoformat()],
        "endOfWeek()": [(monday + timedelta(days=6)).isoformat()],
    }
    found = next((values for title, values in known.items() if title.casefold() == name.casefold()), None)
    if found is None:
        raise not_found(f"This Jira doesn't know {name}.", known)
    return found


def _clause(db: Db, name: str, sign: str, value: str) -> Check:
    """One condition, such as status = Done, as a check for an issue."""
    field, sign = _field(name), " ".join(sign.upper().split())
    words = [word.strip("\"'") for word in re.findall(WORD, value)]
    if sign in ("IS", "IS NOT"):
        return lambda issue: bool(_values(db, issue, field)) == (sign == "IS NOT")
    if sign in ("~", "!~"):
        parts = " ".join(words).casefold().replace("*", "").split()
        return lambda i: all(p in " ".join(map(str, _values(db, i, field))).casefold() for p in parts) == (sign == "~")
    wanted = []
    for word in words:
        wanted += _function(db, word) if word.endswith("()") else [_known(db, field, word)]
    if wanted == ["Unresolved"]:
        return lambda issue: (issue["resolution"] is None) == (sign in ("=", "IN"))
    if sign in COMPARE:
        if field not in (*DATES, "priority", "storyPoints"):
            raise refuse(f"{sign} doesn't work with {field}, only with dates, priority and story points.")
        return lambda i: any(COMPARE[sign](_order(v), _order(w)) for v in _values(db, i, field) for w in wanted[:1])
    # As in Jira, an empty field matches neither = nor !=.
    return lambda i: bool(have := _values(db, i, field)) and any(v in wanted for v in have) == (sign in ("=", "IN"))


def _unreadable(rest: str) -> Exception:
    where = f"near '{rest.strip()}'" if rest.strip() else "because it stops in the middle"
    return refuse(f"Jira can't read this JQL {where}.", example=EXAMPLE)


def _conditions(db: Db, query: str, at: int = 0) -> tuple[Check, int]:
    """Reads the conditions from a place in a query up to a closing bracket or the end. AND binds closer than OR."""
    groups: list[list[Check]] = [[]]
    while True:
        if query[at:].lstrip().startswith("("):
            check, at = _conditions(db, query, query.index("(", at) + 1)
        elif clause := CLAUSE.match(query, at):
            check, at = _clause(db, *clause.groups()), clause.end()
        else:
            raise _unreadable(query[at:])
        groups[-1].append(check)
        joint = JOINT.match(query, at)
        if not joint:
            raise _unreadable(query[at:])
        at = joint.end()
        if joint[1] in (")", ""):
            return (lambda issue: any(all(check(issue) for check in group) for group in groups)), at
        if joint[1].upper() == "OR":
            groups.append([])


def _quoted(value: str) -> str:
    """A value as JQL wants it: more than one word needs quotation marks."""
    return value if value.isalnum() else '"' + value.replace('"', "") + '"'


def _search(db: Db, jql: str, limit: int) -> Record:
    query, *order = re.split(r"\border\s+by\b", jql, maxsplit=1, flags=re.IGNORECASE)
    found = db.rows("issues")
    if query.strip():
        check, _ = _conditions(db, query)
        found = [i for i in found if check(i)]
    for part in reversed(order[0].split(",") if order else []):
        name, _, direction = part.strip().rpartition(" ")
        field = _field(name if direction.upper() in ("ASC", "DESC") else part)
        filled = [i for i in found if i.get(field)]
        filled.sort(key=lambda i: _order(i[field]), reverse=direction.upper() == "DESC")
        found = filled + [i for i in found if not i.get(field)]
    return {"jql": jql.strip(), "total": len(found), "issues": [_brief(db, i) for i in found[: max(1, limit)]]}


# ---- Tools -----------------------------------------------------------------------------------------------------------

Issue = Annotated[str, "Key such as RB-142, or words from the summary."]
Limit = Annotated[int, "How many issues to return at most."]
Fields = dict[str, str | float | list[str] | None]


@system.read("Search with JQL")
def search_jira_issues_using_jql(
    db: Db, jql: Annotated[str, f"The query, for example: {EXAMPLE}"], max_results: Limit = 20
) -> Record:
    """Find issues with a JQL query. It knows the usual fields, AND, OR, brackets, IN, IS EMPTY, ~ for text, dates such
    as -7d, ORDER BY, and functions such as currentUser(), openSprints(), unreleasedVersions() and endOfWeek(). Use it
    for "my issues", and when plain filters can't say it."""
    return _search(db, jql, max_results)


@system.read("Search issues")
def search_jira_issues(
    db: Db,
    text: Annotated[str, "Words from the summary, the description or a comment."] = "",
    project: Annotated[str, "Key or name of the project: RB, APP or SEC. Leave empty for all."] = "",
    issue_type: Annotated[str, "Epic, Story, Task or Bug."] = "",
    status: Annotated[str, "To Do, In Progress, In Review or Done."] = "",
    assignee: Annotated[str, 'A name, "me", or "unassigned".'] = "",
    sprint: Annotated[str, 'Name of the sprint, "active", or "backlog".'] = "",
    include_done: Annotated[bool, "Also show issues that are done."] = False,
    max_results: Limit = 20,
) -> Record:
    """Find issues with plain filters, the most urgent first. Shows open issues only, unless you ask for done ones. The
    answer has the JQL for the same search. Use it for lists such as "open bugs in the firmware"."""
    special = {
        ("assignee", "me"): "assignee = currentUser()",
        ("assignee", "unassigned"): "assignee IS EMPTY",
        ("sprint", "active"): "sprint IN openSprints()",
        ("sprint", "backlog"): "sprint IS EMPTY AND type != Epic",
    }
    asked = {"project": project, "type": issue_type, "status": status, "assignee": assignee, "sprint": sprint}
    given = {field: value.strip() for field, value in asked.items() if value.strip()}
    parts = [special.get((f, value.casefold()), f"{f} = {_quoted(value)}") for f, value in given.items()]
    if text.strip():
        parts.append(f"text ~ {_quoted(text.strip())}")
    if not include_done and status.strip().casefold() != "done":
        parts.append("resolution = Unresolved")
    return _search(db, " AND ".join(parts) + " ORDER BY priority DESC, updated DESC", max_results)


@system.read("Get an issue")
def get_jira_issue(db: Db, issue: Issue) -> Record:
    """Get one issue with all its fields, the issues it is linked to, and its comments, newest first. An epic also lists
    the issues inside. Use this to find out why something waits, who works on it, or what people said."""
    found = _issue(db, issue)
    key, few = found["key"], ("key", "summary", "status", "assignee")
    comments = sorted(db.rows("comments", issue=key), key=lambda c: (c["created"], int(c["id"])), reverse=True)
    more = ("reporter", "fixVersions", "components", "labels", "created", "updated", "resolutiondate", "description")
    return _filled(
        {
            **_brief(db, found),
            "parent": found["parent"] and pick(db.get("issues", found["parent"]), "key", "summary"),
            **pick(found, *more),
            "issuelinks": [{"type": words, **pick(other, *few)} for words, other in _linked(db, key)],
            "childIssues": [pick(i, *few) for i in db.rows("issues", parent=key)],
            "comments": [pick(c, "author", "created", "body") for c in comments[:10]],
        }
    )


@system.read("Get issue history")
def list_jira_issue_changelogs(db: Db, issue: Issue) -> Record:
    """List all that happened to an issue, oldest first: who changed its status, priority, assignee, sprint or version,
    from what to what, and what people wrote in between. Use this for "what happened with this issue?"."""
    found = _issue(db, issue)
    said = [{**pick(c, "created", "author"), "comment": c["body"]} for c in db.rows("comments", issue=found["key"])]
    log = sorted([*reversed(found["changelog"]), *said], key=lambda line: line["created"])
    return {**pick(found, "key", "summary", "status", "reporter", "created"), "changelog": log}


@system.read("List transitions")
def list_jira_issue_transitions(db: Db, issue: Issue) -> Record:
    """List the statuses that an issue can move to from where it is now, what each step needs, and what stands in the
    way. Use this before you change a status."""
    found = _issue(db, issue)
    steps: list[Record] = [{"name": name, "to": to} for to, name in WORKFLOW[found["status"]].items()]
    for step in steps:
        if step["to"] == "Done":
            step["resolutionRequired"] = RESOLUTIONS
            step["blockedBy"] = [pick(b, "key", "summary", "status") for b in _blockers(db, found["key"])]
    return {**pick(found, "key", "summary", "status"), "transitions": steps}


@system.read("Get sprint progress")
def get_jira_board_sprint_data(
    db: Db,
    project: Annotated[str, "Key or name of a project that works in sprints: RB or APP."] = "RB",
    sprint: Annotated[str, 'Name of the sprint, "active" for the one that runs now, or "next".'] = "active",
) -> Record:
    """Get a sprint with its goal, the days that are left, its story points, the burndown for each working day, and the
    issues that are still open. Use this for "will we finish the sprint?" and "what is planned next?"."""
    found = _sprint(db, _known(db, "project", project), sprint)
    issues = db.rows("issues", sprint=found["name"])
    for i in issues:
        moves = [c["created"] for c in i["changelog"] if c["field"] == "sprint" and c["to"] == found["name"]]
        i["joined"] = max([i["created"], *moves])[:10]
    first, last = date.fromisoformat(found["startDate"]), date.fromisoformat(found["endDate"])
    days = [first + timedelta(days=n) for n in range((last - first).days + 1)]
    workdays = [d for d in days if d.weekday() < 5]
    # What a closed sprint didn't finish has moved on. It still counts in the numbers of that sprint.
    moved_on = max(0, (found["committed"] or 0) - _points(issues))
    start = moved_on + _points(i for i in issues if i["joined"] <= found["startDate"])
    total, done = moved_on + _points(issues), _points(i for i in issues if i["status"] == "Done")
    burndown = []
    for day in (d for d in days if d <= db.today and (d in workdays or d == db.today)):
        left = _points(i for i in issues if i["joined"] <= f"{day}" < (i["resolutiondate"] or "9")[:10])
        share = sum(d <= day for d in workdays[1:]) / (len(workdays) - 1)
        burndown.append({"date": f"{day}", "remaining": moved_on + left, "guideline": round(start * (1 - share), 1)})
    return {
        **pick(found, "name", "state", "goal", "startDate", "endDate"),
        "daysLeft": max(0, (last - max(db.today, first)).days),
        "storyPoints": {
            "committed": start,
            "addedAfterStart": total - start,
            "completed": done,
            "remaining": total - done,
        },
        "burndown": burndown,
        "openIssues": [_brief(db, i) for i in issues if i["status"] != "Done"],
        "velocity": [
            {**pick(s, "name", "committed"), "completed": _points(db.rows("issues", sprint=s["name"], status="Done"))}
            for s in db.rows("sprints", project=found["project"], state="closed")
        ],
    }


@system.read("Get releases")
def get_jira_project_versions(
    db: Db,
    project: Annotated[str, "Key or name of the project. Leave empty for all."] = "",
    version: Annotated[str, "Name of one version, for example 2.1, to also see what is left in it."] = "",
) -> Record:
    """List the versions of a project with their release date, how many of their issues are done, and whether the date
    has passed. For one version it also lists what is still open. Use this for "can we release?"."""
    key = {"project": _known(db, "project", project)} if project else {}
    rows = [db.need("versions", version, "name", noun="version")] if version else db.rows("versions", **key)
    for v in rows:
        days = (date.fromisoformat(v["releaseDate"]) - db.today).days
        if v["status"] == "Unreleased":
            v["daysOverdue" if days < 0 else "daysToRelease"] = abs(days)
    if not version:
        return {"versions": [without(v, "id") for v in rows]}
    jql = f'fixVersion = "{rows[0]["name"]}" AND type != Epic AND resolution = Unresolved ORDER BY priority DESC'
    return {"version": without(rows[0], "id"), "unresolvedIssues": _search(db, jql, 25)["issues"]}


@system.read("List projects")
def list_jira_projects(db: Db) -> Record:
    """List the projects with their key, lead, components, kind of board, the sprint that runs now, and the number of
    open issues. Use this first when the user names a product or a team but no project."""
    projects = []
    for p in db.rows("projects"):
        active = [s["name"] for s in db.rows("sprints", project=p["key"], state="active")]
        still = db.rows("issues", project=p["key"], resolution=None)
        projects.append(_filled({**p, "activeSprint": " ".join(active), "openIssues": len(still)}))
    return {"issueTypes": TYPES, "projects": projects}


CAN_EDIT = ("summary", "description", "assignee", "reporter", "priority", "storyPoints", "parent", "duedate", "sprint",
            "fixVersions", "components", "labels")  # fmt: skip


def _checked(db: Db, project: str, kind: str, fields: Fields) -> Record:
    """Values for the fields of an issue, as Jira stores them. An empty value clears a field."""
    checked: Record = {}
    for name, value in fields.items():
        field, text = _field(name, CAN_EDIT), str(value or "").strip()
        if field in ("fixVersions", "components", "labels"):
            parts = value if isinstance(value, list) else text.split(",")
            checked[field] = [_known(db, field, part) for part in parts if str(part).strip()]
        elif field == "sprint":
            out = text.casefold() in ("", "backlog")
            checked[field] = _sprint(db, project, "active" if out else text)["name"]
            if out:
                checked[field] = "Backlog"
        elif text.casefold() not in ("", "none", "unassigned"):
            checked[field] = _known(db, field, value)
        elif field in ("summary", "priority"):
            raise refuse(f"An issue can't be without a {field}.")
        else:
            checked[field] = None
    for table, name in [*(("versions", v) for v in checked.get("fixVersions", [])), ("sprints", checked.get("sprint"))]:
        for owner in db.rows(table, name=name):
            if owner["project"] != project or owner.get("state") == "closed":
                why = "is closed" if owner["project"] == project else f"belongs to {owner['project']}"
                raise refuse(f"{name} {why}, so an issue of {project} can't go there.")
    parent = checked.get("parent") and db.get("issues", checked["parent"])
    if parent and parent["issuetype"] != "Epic":
        raise refuse(f"{parent['key']} is a {parent['issuetype']}. Only an epic can be the parent.")
    if kind == "Epic" and (parent or checked.get("sprint")):
        raise refuse("An epic has no sprint and no parent of its own. Put the issues inside it into the sprint.")
    return checked


@system.write("Create issue")
def create_jira_issue(
    db: Db,
    project: Annotated[str, "Key or name of the project: RB, APP or SEC."],
    summary: Annotated[str, "What it is about, as short as a headline."],
    issue_type: Annotated[str, "Story, Task, Bug or Epic."] = "Task",
    description: Annotated[str, "For a bug what happens and when. Otherwise what should be there in the end."] = "",
    fields: Annotated[
        Fields | None, 'More fields, for example {"priority": "High", "assignee": "Kenji Mori", "sprint": "active"}.'
    ] = None,
) -> Record:
    """Create an issue. It starts in To Do, in the backlog, with medium priority, and the signed-in person reports it.
    More fields can be set: priority, assignee, parent (its epic), sprint, storyPoints, fixVersions, components, labels
    and duedate. Look for an issue that says the same before you create one."""
    key, kind = _known(db, "project", project), _known(db, "issuetype", issue_type)
    known = _checked(db, key, kind, {**(fields or {}), "summary": summary, "description": description})
    number = 1 + max(int(i["key"].split("-")[1]) for i in db.rows("issues", project=key))
    issue = _new(key, number, kind, **{"reporter": db.me.name, **known}, created=db.now, updated=db.now)
    db.add("issues", issue["key"], issue)
    _recount(db)
    return {"message": f"Created {issue['key']}.", "issue": {**_brief(db, issue), **_filled(known)}}


@system.write("Change status")
def transition_jira_issue(
    db: Db,
    issue: Issue,
    status: Annotated[str, "The status to move to: To Do, In Progress, In Review or Done."],
    resolution: Annotated[str, "Needed for Done: Done, Won't Do, Duplicate or Cannot Reproduce."] = "",
) -> Record:
    """Move an issue one step along its workflow: To Do, In Progress, In Review, Done. A step can't be skipped, Done
    needs a resolution, and an issue can't be done while another one still blocks it. The answer says which issues are
    free to go on after that."""
    found = _issue(db, issue)
    key, now, to = found["key"], found["status"], _known(db, "status", status)
    how = _known(db, "resolution", resolution) if resolution and to == "Done" else None
    if to == now:
        raise refuse(f"{key} is already {now}.")
    blockers = _blockers(db, key)
    if to == "Done" and blockers and how in (None, "Done"):
        names = " and ".join(f"{b['key']} ({b['status']})" for b in blockers)
        rows = [_brief(db, b) for b in blockers]
        raise refuse(f"{key} can't be done yet. {names} must be done first.", blocked_by=rows)
    if to not in WORKFLOW[now]:
        ways = " or ".join(WORKFLOW[now])
        raise refuse(f"{key} is {now}. From there it can only go to {ways}.", transitions=list(WORKFLOW[now]))
    if to == "Done" and how not in RESOLUTIONS:
        raise refuse(f"{key} needs a resolution before it can be done.", resolutions=RESOLUTIONS)
    # An issue that comes back from a closed sprint goes to the backlog.
    closed = db.rows("sprints", name=found["sprint"], state="closed")
    more = {"sprint": "Backlog"} if closed and now == "Done" else {}
    saved = _save(db, found, status=to, resolution=how, resolutiondate=db.now if how else None, **more)
    waiting = [i for words, i in _linked(db, key) if words == "blocks" and i["status"] != "Done" and how]
    return _filled(
        {
            "message": f"{key} moved from {now} to {to}.",
            "issue": saved,
            "unblocked": [pick(i, "key", "summary", "status", "assignee") for i in waiting if not i["blockedBy"]],
            "stillBlocked": [pick(i, "key", "summary", "assignee", "blockedBy") for i in waiting if i["blockedBy"]],
        }
    )


@system.write("Edit issue", idempotent=True)
def edit_jira_issue(
    db: Db,
    issue: Issue,
    fields: Annotated[
        Fields, 'New values by field, for example {"assignee": "Kenji Mori", "sprint": "active", "storyPoints": 3}.'
    ],
) -> Record:
    """Change fields of an issue: assign it to somebody, put it into a sprint ("active", "next" or a name) or back into
    the "backlog", or set priority, storyPoints, summary, description, parent (its epic), fixVersions, components,
    labels, duedate or reporter. An empty value clears a field. Status and links have tools of their own."""
    found = _issue(db, issue)
    values = _checked(db, found["project"], found["issuetype"], fields)
    if "sprint" in values and found["status"] == "Done":
        raise refuse(f"{found['key']} is done, so it stays in the sprint that it was in.")
    changed = [name for name, value in values.items() if found[name] != value]
    if not changed:
        raise refuse(f"{found['key']} has these values already.", issue=_brief(db, found))
    saved = _save(db, found, **values)
    message = f"Changed {', '.join(changed)} of {found['key']}."
    return {"message": message, "before": pick(found, *changed), "issue": {**saved, **without(values, *saved)}}


@system.write("Link issues")
def create_jira_issue_link(
    db: Db,
    issue: Issue,
    link_type: Annotated[str, '"blocks", "is blocked by", "relates to", "duplicates" or "is duplicated by".'],
    other_issue: Annotated[str, "The issue that it is linked to, for example RB-150."],
) -> Record:
    """Link two issues. Read it as a sentence: issue, link type, other issue, for example "RB-142 blocks RB-150". A
    blocked issue can't be done before the one that blocks it."""
    words = _known(db, "issueLinkType", link_type)
    kind, (outward, inward) = next((name, pair) for name, pair in LINKS.items() if words in pair)
    first, second = _issue(db, issue), _issue(db, other_issue)
    if words != outward:
        first, second = second, first
    a, b = first["key"], second["key"]
    if a == b:
        raise refuse(f"{a} can't be linked to itself.")
    if known := next((x for x in db.rows("links", type=kind) if {x["from"], x["to"]} == {a, b}), None):
        raise refuse(f"They are linked already: {known['from']} {outward} {known['to']}.")
    if kind == "Blocks" and second["status"] == "Done":
        raise refuse(f"{b} is done, so nothing can block it any more.")
    number = db.next_number("links")
    db.add("links", number, {"id": str(number), "from": a, "type": kind, "to": b})
    for one, says in ((first, f"{outward} {b}"), (second, f"{inward} {a}")):
        log = [_line(db.now, db.me.name, "link", None, says), *one["changelog"]]
        db.change("issues", one["key"], changelog=log, updated=db.now)
    _recount(db)
    return {"message": f"{a} now {outward} {b}.", "issues": [_brief(db, _issue(db, key)) for key in (a, b)]}


@system.write("Add comment")
def add_comment_to_jira_issue(
    db: Db, issue: Issue, body: Annotated[str, "What to say. Everyone who watches the issue gets it."]
) -> Record:
    """Write a comment on an issue in the name of the signed-in person, for example to answer a question, give a
    decision or say what comes next."""
    found = _issue(db, issue)
    if not body.strip():
        raise refuse("The comment is empty.")
    number = db.next_number("comments")
    comment = {"id": str(number), "issue": found["key"], "author": db.me.name, "created": db.now, "body": body.strip()}
    db.add("comments", number, comment)
    db.change("issues", found["key"], updated=db.now)
    return {"message": f"Commented on {found['key']}.", "comment": comment}
