"""Reports to Microsoft Purview: who ran which tool, and never what was in it."""

from __future__ import annotations

import json

import pytest

from contoso import purview

TRACE = "5b47593c72e706c3b2e6c0e98d30077c"
ALEX = "aaaaaaaa-0000-0000-0000-000000000001"
CALLER_APP = "33333333-3333-3333-3333-333333333333"
COPILOT = "Microsoft 365 Copilot"
PROGRAMS = {CALLER_APP: "Your gateway in Azure", "copilot-app": COPILOT}


@pytest.fixture
def reported(entra_env, make_client):
    """A client that signs in, and what Microsoft Graph got. The test can have Graph answer something else."""
    sent: list[tuple[str, dict]] = []
    answers: list[int] = []

    def post(url: str, body: dict) -> int:
        sent.append((url, body))
        return answers.pop(0) if answers else 201

    reports = purview.Purview("this-server", PROGRAMS, post)
    client = make_client(entra_env.settings, validator=entra_env.validator, purview=reports)

    def call(tool: str, arguments: dict | None = None, **headers: str) -> dict:
        signed = {"authorization": f"Bearer {entra_env.token()}", "traceparent": f"00-{TRACE}-a3dfa6527b0342a2-01"}
        answer = client.call(tool, arguments, {**signed, **headers})
        reports.flush()
        return answer

    return call, sent, answers, client


def test_a_run_is_reported_with_the_person_the_system_and_the_tool_but_not_its_content(reported):
    call, sent, _, _ = reported
    call(
        "create_case", {"title": "My salary is wrong", "description": "Card 4111 1111 1111 1111", "category": "payroll"}
    )
    ((url, body),) = sent
    assert url.endswith(f"/v1.0/users/{ALEX}/dataSecurityAndGovernance/activities/contentActivities")
    about = body["contentMetadata"]
    (entry,) = about["contentEntries"]
    assert about["protectedAppMetadata"]["name"] == entry["accessedResources_v2"][0]["name"]
    assert about["protectedAppMetadata"]["applicationLocation"]["value"] == "this-server"
    assert entry["plugins"] == [{"identifier": "create_case", "name": "Create case"}]
    assert entry["accessedResources_v2"][0]["accessType"] == "write"
    # The same number as in the call log, so the two records of one call can be found together.
    assert entry["correlationId"].replace("-", "") == TRACE
    assert "salary" not in json.dumps(sent) and "4111" not in json.dumps(sent)


def test_a_gateway_says_which_program_asked_it(reported):
    call, sent, _, _ = reported
    call("get_leave_balance")
    call("get_leave_balance", **{"x-gateway-program": "copilot-app"})
    through = [b["contentMetadata"]["integratedAppMetadata"]["name"] for _, b in sent]
    agents = [b["contentMetadata"]["contentEntries"][0]["agents"][0]["name"] for _, b in sent]
    assert through == agents == ["Your gateway in Azure", COPILOT]


def test_only_tools_that_a_known_person_ran_are_reported(reported, make_client):
    _, sent, _, client = reported
    assert client.post("tools/list").status_code == 401
    nobody = purview.Purview("this-server", {}, lambda *_: pytest.fail("There is no person to report this for."))
    open_client = make_client(purview=nobody)
    open_client.call("get_leave_balance")
    nobody.flush()
    assert sent == []


def test_a_refusal_never_reaches_the_caller_and_stops_the_reports_for_a_while(reported):
    call, sent, answers, _ = reported
    answers.append(403)
    assert not call("get_leave_balance").get("isError")
    assert not call("get_leave_balance").get("isError")
    assert len(sent) == 1


def test_reports_are_off_until_somebody_switches_them_on(monkeypatch):
    monkeypatch.delenv("PURVIEW_REPORTS", raising=False)
    monkeypatch.setenv("IDENTITY_ENDPOINT", "http://localhost")
    assert purview.start() is None
