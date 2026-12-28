"""The in-memory mock backend."""

from __future__ import annotations

from datetime import date

import pytest

from contoso.store import DemoError, DemoStore, parse_iso_date, working_days

TODAY = date(2026, 3, 2)


def test_working_days():
    assert working_days(date(2026, 3, 2), date(2026, 3, 6)) == 5  # Monday to Friday
    assert working_days(date(2026, 3, 6), date(2026, 3, 9)) == 2  # Friday and Monday
    assert working_days(date(2026, 3, 7), date(2026, 3, 8)) == 0  # weekend
    assert working_days(date(2026, 3, 4), date(2026, 3, 4)) == 1  # single day


@pytest.mark.parametrize("bad", ["", "02/03/2026", "2026-13-01", "tomorrow", None])
def test_parse_iso_date_rejects_bad_input(bad):
    with pytest.raises(DemoError):
        parse_iso_date(bad, "start_date")


def test_parse_iso_date_trims_whitespace():
    assert parse_iso_date(" 2026-03-02 ", "x") == TODAY


def test_each_identity_gets_independent_state():
    store = DemoStore(today=lambda: TODAY)
    alice, bob = store.profile("alice"), store.profile("bob")
    assert store.profile("alice") is alice and alice is not bob
    alice.book("annual", date(2026, 5, 4), date(2026, 5, 4), "")
    assert alice.balance("annual")["booked_days"] == 4
    assert bob.balance("annual")["booked_days"] == 3


def test_booking_the_whole_remaining_balance_is_allowed_but_not_one_more_day():
    profile = DemoStore(today=lambda: TODAY).profile("u")
    profile.book("annual", date(2026, 6, 1), date(2026, 6, 18), "")  # 14 working days
    assert profile.balance("annual")["remaining_days"] == 0
    with pytest.raises(DemoError, match="Not enough"):
        profile.book("annual", date(2026, 7, 6), date(2026, 7, 6), "")


def test_other_leave_types_are_independent():
    profile = DemoStore(today=lambda: TODAY).profile("u")
    booking, before, after = profile.book("sick", date(2026, 5, 4), date(2026, 5, 5), "flu")
    assert (before["remaining_days"], after["remaining_days"], booking.days) == (8, 6, 2)
    assert profile.balance("annual")["remaining_days"] == 14


def test_crm_lookup_and_ambiguity():
    store = DemoStore(today=lambda: TODAY)
    assert store.find_account("ACC-1003")["name"] == "Adventure Works"
    with pytest.raises(DemoError):
        store.find_account("")
    with pytest.raises(DemoError):
        store.find_account("zzz")


def test_crm_dates_are_relative_to_today():
    store = DemoStore(today=lambda: TODAY)
    close_dates = [o["close_date"] for o in store.pipeline(None)["opportunities"]]
    assert min(close_dates) > TODAY.isoformat()
