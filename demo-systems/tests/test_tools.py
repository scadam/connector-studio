"""Tool behaviour through the MCP interface, against the deterministic mock store (today = 2026-03-02)."""

from __future__ import annotations


def balance(data: dict, leave_type: str = "annual") -> dict:
    return next(b for b in data["balances"] if b["leave_type"] == leave_type)


# ----------------------------------------------------------------------------- HR


def test_leave_balance_has_seeded_booking(client):
    data = client.data("get_leave_balance")
    assert balance(data) == {
        "leave_type": "annual",
        "entitlement_days": 25,
        "taken_days": 8,
        "booked_days": 3,
        "remaining_days": 14,
    }
    assert [b["start_date"] for b in data["upcoming_bookings"]] == ["2026-03-30"]
    assert data["as_of"] == "2026-03-02"


def test_leave_balance_can_be_filtered(client):
    data = client.data("get_leave_balance", {"leave_type": "sick"})
    assert [b["leave_type"] for b in data["balances"]] == ["sick"]


def test_open_leave_booking_returns_data_for_the_widget(client):
    data = client.data("open_leave_booking", {"start_date": "2026-05-04", "end_date": "2026-05-08"})
    assert data["prefill"] == {"start_date": "2026-05-04", "end_date": "2026-05-08"}
    assert data["today"] == "2026-03-02"
    assert {b["leave_type"] for b in data["balances"]} == {"annual", "sick", "parental"}
    assert "Submit" in data["message"]


def test_open_leave_booking_rejects_bad_dates(client):
    assert "ISO date" in client.error("open_leave_booking", {"start_date": "next friday"})


def test_book_leave_balance_math(client):
    data = client.data("book_leave", {"leave_type": "annual", "start_date": "2026-05-04", "end_date": "2026-05-08"})
    assert data["booking"]["days"] == 5
    assert data["booking"]["id"] == "LB-0002"
    assert data["balance_before"]["remaining_days"] == 14
    assert data["balance_after"]["remaining_days"] == 9
    assert balance(client.data("get_leave_balance"))["booked_days"] == 8


def test_book_leave_counts_only_working_days(client):
    # Friday to Tuesday spans a weekend: Fri, Mon, Tue.
    data = client.data("book_leave", {"leave_type": "annual", "start_date": "2026-05-08", "end_date": "2026-05-12"})
    assert data["booking"]["days"] == 3


def test_book_leave_validation_errors(client):
    cases = {
        ("annual", "04/05/2026", "2026-05-08"): "ISO date",
        ("annual", "2026-05-08", "2026-05-04"): "on or after",
        ("annual", "2026-02-27", "2026-02-27"): "past",
        ("annual", "2026-05-09", "2026-05-10"): "no working days",
        ("annual", "2026-03-31", "2026-04-02"): "overlap",
        ("annual", "2026-06-01", "2026-06-26"): "Not enough",
    }
    for (leave_type, start, end), expected in cases.items():
        message = client.error("book_leave", {"leave_type": leave_type, "start_date": start, "end_date": end})
        assert expected in message, (start, end, message)


def test_book_leave_rejects_unknown_leave_type(client):
    result = client.call(
        "book_leave", {"leave_type": "sabbatical", "start_date": "2026-05-04", "end_date": "2026-05-04"}
    )
    assert result["isError"] is True


def test_failed_booking_does_not_change_the_balance(client):
    client.error("book_leave", {"leave_type": "annual", "start_date": "2026-06-01", "end_date": "2026-06-26"})
    assert balance(client.data("get_leave_balance"))["remaining_days"] == 14


# --------------------------------------------------------------------------- cases


def test_list_my_cases_filters_and_orders(client):
    open_cases = client.data("list_my_cases")
    assert open_cases["count"] == 2
    assert [c["id"] for c in open_cases["cases"]] == ["CASE-1002", "CASE-1001"]  # newest first
    assert client.data("list_my_cases", {"status": "all"})["count"] == 3
    assert client.data("list_my_cases", {"status": "closed"})["cases"][0]["id"] == "CASE-1003"
    assert client.data("list_my_cases", {"status": "all", "limit": 1})["count"] == 1


def test_create_case_then_list_it(client):
    created = client.data(
        "create_case",
        {
            "title": "Dinner offered by a supplier",
            "category": "gifts_and_hospitality",
            "description": "A supplier invited me to a dinner worth about 150 EUR.",
            "severity": "low",
        },
    )
    assert created["case"]["id"] == "CASE-1004"
    assert created["case"]["status"] == "open"
    listing = client.data("list_my_cases")
    assert listing["count"] == 3 and listing["cases"][0]["id"] == "CASE-1004"


def test_create_case_validation(client):
    message = client.error("create_case", {"title": "   ", "category": "other", "description": "x"})
    assert "title" in message
    assert client.call("create_case", {"title": "t", "category": "nope", "description": "d"})["isError"] is True


# ----------------------------------------------------------------------------- CRM


def test_account_summary_by_id_and_by_name(client):
    by_id = client.data("get_account_summary", {"account": "ACC-1001"})
    assert by_id["name"] == "Northwind Traders"
    assert by_id["open_opportunities"] == 2
    assert by_id["open_pipeline_amount"] == 330_000
    assert client.data("get_account_summary", {"account": "northwind traders"})["id"] == "ACC-1001"
    assert client.data("get_account_summary", {"account": "fabrikam"})["id"] == "ACC-1002"


def test_account_summary_of_an_unknown_account_is_an_answer_and_not_a_failure(client):
    data = client.data("get_account_summary", {"account": "Contoso Unknown"})
    assert data["found"] is False
    assert "Known accounts" in data["message"] and "Northwind Traders" in data["message"]


def test_pipeline_across_all_accounts(client):
    data = client.data("open_account_pipeline")
    assert data["scope"] == "all" and data["account"] is None
    assert data["totals"] == {"count": 7, "amount": 1_425_000, "weighted_amount": 852_500, "currency": "USD"}
    close_dates = [o["close_date"] for o in data["opportunities"]]
    assert close_dates == sorted(close_dates)
    assert all(o["account_name"] for o in data["opportunities"])


def test_pipeline_for_one_account(client):
    data = client.data("open_account_pipeline", {"account": "Tailspin Toys"})
    assert data["scope"] == "account" and data["account"]["id"] == "ACC-1004"
    assert data["totals"]["count"] == 2 and data["totals"]["amount"] == 370_000


def test_refresh_pipeline_counts_refreshes(client):
    first = client.data("refresh_pipeline", {"account": "ACC-1001"})
    second = client.data("refresh_pipeline", {"account": "ACC-1001"})
    assert (first["refresh_count"], second["refresh_count"]) == (1, 2)
    assert first["refreshed_at"] and first["totals"]["count"] == 2
