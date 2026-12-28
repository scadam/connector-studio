"""In-memory mock backend: leave, compliance-style cases and a tiny CRM.

Everything is fictional and seeded from code. Each caller identity gets its own mutable
copy of the HR and case data; the CRM data is shared and read-only.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

LEAVE_ENTITLEMENTS: dict[str, int] = {"annual": 25, "sick": 10, "parental": 20}
_SEED_TAKEN: dict[str, int] = {"annual": 8, "sick": 2, "parental": 0}

CASE_CATEGORIES = ("conflict_of_interest", "gifts_and_hospitality", "data_privacy", "policy_exception", "other")
CASE_SEVERITIES = ("low", "medium", "high")

STAGE_PROBABILITY = {"Prospecting": 10, "Qualification": 25, "Proposal": 50, "Negotiation": 75}


class DemoError(ValueError):
    """A problem the caller can fix (bad dates, not enough balance). Shown to the model verbatim."""


def parse_iso_date(value: str, field: str) -> date:
    try:
        return date.fromisoformat(value.strip())
    except (AttributeError, ValueError):
        raise DemoError(f"{field} must be an ISO date (YYYY-MM-DD), got '{value}'.") from None


def working_days(start: date, end: date) -> int:
    """Count Monday-Friday days in [start, end]. Public holidays are intentionally ignored."""
    days, current = 0, start
    while current <= end:
        if current.weekday() < 5:
            days += 1
        current += timedelta(days=1)
    return days


def _next_weekday(start: date, weekday: int) -> date:
    return start + timedelta(days=(weekday - start.weekday()) % 7)


@dataclass
class Booking:
    id: str
    leave_type: str
    start_date: date
    end_date: date
    days: int
    note: str
    status: str = "confirmed"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "leave_type": self.leave_type,
            "start_date": self.start_date.isoformat(),
            "end_date": self.end_date.isoformat(),
            "days": self.days,
            "status": self.status,
            "note": self.note,
        }


@dataclass
class CaseRecord:
    id: str
    title: str
    category: str
    severity: str
    description: str
    status: str
    opened_on: date

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "category": self.category,
            "severity": self.severity,
            "description": self.description,
            "status": self.status,
            "opened_on": self.opened_on.isoformat(),
        }


class Profile:
    """One caller's HR and case data."""

    def __init__(self, today: date) -> None:
        self._today = today
        self._taken = dict(_SEED_TAKEN)
        self.bookings: list[Booking] = []
        self.cases: list[CaseRecord] = []
        self._next_booking = 1
        self._next_case = 1001
        self._seed()

    def _seed(self) -> None:
        start = _next_weekday(self._today + timedelta(days=28), 0)
        end = start + timedelta(days=2)
        self.bookings.append(
            Booking(self._booking_id(), "annual", start, end, working_days(start, end), "Family trip (seeded)")
        )
        seeded = [
            ("Gift from a supplier above the hospitality limit", "gifts_and_hospitality", "medium", "open", 21),
            ("Possible conflict of interest in vendor selection", "conflict_of_interest", "high", "open", 9),
            ("Retention schedule question for HR records", "data_privacy", "low", "closed", 64),
        ]
        for title, category, severity, status, age in seeded:
            self.cases.append(
                CaseRecord(
                    self._case_id(),
                    title,
                    category,
                    severity,
                    "Seeded demo case.",
                    status,
                    self._today - timedelta(days=age),
                )
            )

    def _booking_id(self) -> str:
        booking_id = f"LB-{self._next_booking:04d}"
        self._next_booking += 1
        return booking_id

    def _case_id(self) -> str:
        case_id = f"CASE-{self._next_case}"
        self._next_case += 1
        return case_id

    # --- HR -----------------------------------------------------------------------
    def balance(self, leave_type: str) -> dict:
        entitlement = LEAVE_ENTITLEMENTS[leave_type]
        taken = self._taken[leave_type]
        booked = sum(b.days for b in self.bookings if b.leave_type == leave_type and b.status == "confirmed")
        return {
            "leave_type": leave_type,
            "entitlement_days": entitlement,
            "taken_days": taken,
            "booked_days": booked,
            "remaining_days": entitlement - taken - booked,
        }

    def balances(self) -> list[dict]:
        return [self.balance(leave_type) for leave_type in LEAVE_ENTITLEMENTS]

    def upcoming_bookings(self) -> list[dict]:
        return [b.to_dict() for b in self.bookings if b.status == "confirmed" and b.end_date >= self._today]

    def book(self, leave_type: str, start: date, end: date, note: str) -> tuple[Booking, dict, dict]:
        if leave_type not in LEAVE_ENTITLEMENTS:
            raise DemoError(f"Unknown leave_type '{leave_type}'. Use one of: {', '.join(LEAVE_ENTITLEMENTS)}.")
        if end < start:
            raise DemoError("end_date must be on or after start_date.")
        if start < self._today:
            raise DemoError(f"Leave cannot start in the past (today is {self._today.isoformat()}).")
        days = working_days(start, end)
        if days == 0:
            raise DemoError("The selected range contains no working days (Monday-Friday).")
        for existing in self.bookings:
            if existing.status == "confirmed" and start <= existing.end_date and end >= existing.start_date:
                raise DemoError(
                    f"The dates overlap booking {existing.id} "
                    f"({existing.start_date.isoformat()} to {existing.end_date.isoformat()})."
                )
        before = self.balance(leave_type)
        if days > before["remaining_days"]:
            raise DemoError(
                f"Not enough {leave_type} leave: requested {days} working day(s), {before['remaining_days']} remaining."
            )
        booking = Booking(self._booking_id(), leave_type, start, end, days, note.strip())
        self.bookings.append(booking)
        return booking, before, self.balance(leave_type)

    # --- Cases --------------------------------------------------------------------
    def list_cases(self, status: str, limit: int) -> list[dict]:
        rows = [c for c in self.cases if status == "all" or c.status == status]
        rows.sort(key=lambda c: c.opened_on, reverse=True)
        return [c.to_dict() for c in rows[:limit]]

    def create_case(self, title: str, category: str, severity: str, description: str) -> CaseRecord:
        title, description = title.strip(), description.strip()
        if not title or len(title) > 120:
            raise DemoError("title is required and must be at most 120 characters.")
        if not description or len(description) > 2000:
            raise DemoError("description is required and must be at most 2000 characters.")
        if category not in CASE_CATEGORIES:
            raise DemoError(f"Unknown category '{category}'. Use one of: {', '.join(CASE_CATEGORIES)}.")
        if severity not in CASE_SEVERITIES:
            raise DemoError(f"Unknown severity '{severity}'. Use one of: {', '.join(CASE_SEVERITIES)}.")
        record = CaseRecord(self._case_id(), title, category, severity, description, "open", self._today)
        self.cases.append(record)
        return record


class DemoStore:
    """Per-identity profiles plus the shared CRM data."""

    def __init__(self, today: Callable[[], date] = date.today) -> None:
        self._today = today
        self._profiles: dict[str, Profile] = {}
        self._lock = threading.Lock()
        self._refreshes = 0
        self._accounts, self._opportunities = _seed_crm(today())

    def today(self) -> date:
        return self._today()

    def profile(self, user_key: str) -> Profile:
        with self._lock:
            profile = self._profiles.get(user_key)
            if profile is None:
                profile = self._profiles[user_key] = Profile(self._today())
            return profile

    # --- CRM ----------------------------------------------------------------------
    def find_account(self, query: str) -> dict:
        needle = query.strip().lower()
        for account in self._accounts:
            if needle in (account["id"].lower(), account["name"].lower()):
                return account
        matches = [a for a in self._accounts if needle and needle in a["name"].lower()]
        if len(matches) == 1:
            return matches[0]
        known = ", ".join(a["name"] for a in self._accounts)
        raise DemoError(f"No single account matches '{query}'. Known accounts: {known}.")

    def account_summary(self, account: dict) -> dict:
        opps = [o for o in self._opportunities if o["account_id"] == account["id"]]
        return {
            **account,
            "open_opportunities": len(opps),
            "open_pipeline_amount": sum(o["amount"] for o in opps),
            "currency": "USD",
        }

    def pipeline(self, account_query: str | None) -> dict:
        account = self.find_account(account_query) if account_query else None
        names = {a["id"]: a["name"] for a in self._accounts}
        rows = [
            {
                **o,
                "account_name": names[o["account_id"]],
                "weighted_amount": round(o["amount"] * o["probability"] / 100),
            }
            for o in self._opportunities
            if account is None or o["account_id"] == account["id"]
        ]
        rows.sort(key=lambda o: o["close_date"])
        return {
            "scope": "all" if account is None else "account",
            "account": None if account is None else {"id": account["id"], "name": account["name"]},
            "opportunities": rows,
            "totals": {
                "count": len(rows),
                "amount": sum(o["amount"] for o in rows),
                "weighted_amount": sum(o["weighted_amount"] for o in rows),
                "currency": "USD",
            },
        }

    def refreshed_pipeline(self, account_query: str | None) -> dict:
        with self._lock:
            self._refreshes += 1
            count = self._refreshes
        data = self.pipeline(account_query)
        data["refresh_count"] = count
        data["refreshed_at"] = datetime.now(UTC).isoformat(timespec="seconds")
        return data


def _seed_crm(today: date) -> tuple[list[dict], list[dict]]:
    def day(offset: int) -> str:
        return (today + timedelta(days=offset)).isoformat()

    accounts = [
        {
            "id": "ACC-1001",
            "name": "Northwind Traders",
            "industry": "Retail",
            "region": "EMEA",
            "owner": "Priya Raman",
            "annual_revenue": 1_250_000,
            "health": "green",
            "renewal_date": day(120),
            "last_activity": day(-6),
            "contacts": [{"name": "Dana Whitfield", "title": "VP Procurement"}],
        },
        {
            "id": "ACC-1002",
            "name": "Fabrikam Industries",
            "industry": "Manufacturing",
            "region": "AMER",
            "owner": "Marcus Lee",
            "annual_revenue": 2_480_000,
            "health": "amber",
            "renewal_date": day(62),
            "last_activity": day(-19),
            "contacts": [{"name": "Ola Nwosu", "title": "Head of Operations"}],
        },
        {
            "id": "ACC-1003",
            "name": "Adventure Works",
            "industry": "Leisure",
            "region": "APAC",
            "owner": "Priya Raman",
            "annual_revenue": 640_000,
            "health": "green",
            "renewal_date": day(200),
            "last_activity": day(-2),
            "contacts": [{"name": "Kenji Mori", "title": "Director, Partnerships"}],
        },
        {
            "id": "ACC-1004",
            "name": "Tailspin Toys",
            "industry": "Consumer goods",
            "region": "AMER",
            "owner": "Marcus Lee",
            "annual_revenue": 910_000,
            "health": "red",
            "renewal_date": day(35),
            "last_activity": day(-41),
            "contacts": [{"name": "Sofia Alvarez", "title": "CFO"}],
        },
    ]
    raw = [
        ("OPP-2001", "ACC-1001", "Warehouse analytics expansion", "Proposal", 240_000, 45),
        ("OPP-2002", "ACC-1001", "Store-ops copilot pilot", "Qualification", 90_000, 80),
        ("OPP-2003", "ACC-1002", "Plant telemetry platform", "Negotiation", 520_000, 21),
        ("OPP-2004", "ACC-1002", "Maintenance knowledge base", "Prospecting", 75_000, 110),
        ("OPP-2005", "ACC-1003", "Partner portal redesign", "Proposal", 130_000, 60),
        ("OPP-2006", "ACC-1004", "Renewal and upsell", "Negotiation", 310_000, 28),
        ("OPP-2007", "ACC-1004", "Returns automation", "Qualification", 60_000, 95),
    ]
    opportunities = [
        {
            "id": opp_id,
            "account_id": account_id,
            "name": name,
            "stage": stage,
            "amount": amount,
            "currency": "USD",
            "close_date": day(close_in),
            "probability": STAGE_PROBABILITY[stage],
        }
        for opp_id, account_id, name, stage, amount, close_in in raw
    ]
    return accounts, opportunities
