"""The host around the demo systems: addresses, sign-in, saving and starting again."""

from __future__ import annotations

import asyncio
from dataclasses import replace

import pytest
from starlette.testclient import TestClient

from demo_systems.desk import Desk
from demo_systems.host import build_host
from demo_systems.shelf import MemoryShelf
from demo_systems.systems.monday import system as monday

from .conftest import McpClient

BASE = "https://demo.example.test"
ITEM = {"item": "Price list and bundles", "column_values": {"Status": "Done"}}


class SystemClient(McpClient):
    """Speaks to one system on the host."""

    def post(self, method, params=None, headers=None):
        self._id += 1
        payload = {"jsonrpc": "2.0", "id": self._id, "method": method, "params": params or {}}
        return self.http.post("/monday/mcp", json=payload, headers={**self.headers, **(headers or {})})


@pytest.fixture
def host(entra_env):
    settings = replace(entra_env.settings, public_base_url=BASE)
    with TestClient(build_host(settings, MemoryShelf(), validator=entra_env.validator), base_url=BASE) as http:
        yield http


@pytest.fixture
def signed_in(entra_env):
    return {"authorization": f"Bearer {entra_env.token(name='Ana Silva', preferred_username='ana@example.test')}"}


def test_nobody_gets_in_without_a_sign_in(host):
    for method, path in (
        ("POST", "/monday/mcp"),
        ("GET", "/monday/data"),
        ("POST", "/monday/ask/0"),
        ("POST", "/monday/reset"),
    ):
        response = host.request(method, path)
        assert response.status_code == 401, path
        assert f"{BASE}/monday/.well-known/oauth-protected-resource" in response.headers["www-authenticate"]


@pytest.mark.parametrize(
    "path",
    ["/monday/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/monday/mcp"],
)
def test_the_sign_in_details_are_where_clients_look(host, path):
    details = host.get(path).json()
    assert details["resource"] == f"{BASE}/monday/mcp"
    assert details["scopes_supported"] == ["api://22222222-2222-2222-2222-222222222222/Tools.Access"]


def test_an_unknown_system_says_so(host):
    assert host.get("/nothing/mcp").status_code == 404
    assert host.get("/healthz").json()["status"] == "ok"


def test_a_change_is_kept_and_can_be_undone(host, signed_in):
    client = SystemClient(host, signed_in)
    assert client.data("get_my_work")["person"] == "Ana Silva"
    assert client.data("change_item_column_values", ITEM)["item"]["Status"] == "Done"
    assert client.data("get_item", {"item": ITEM["item"]})["item"]["Status"] == "Done"

    kept = host.get("/monday/data", headers=signed_in).json()
    (change,) = kept["changes"]
    assert (change["by"], change["tool"], change["kind"]) == ("Ana Silva", "change_item_column_values", "changed")
    assert "Status" in change["fields"]

    fresh = host.post("/monday/reset", headers=signed_in).json()
    assert fresh["changes"] == [] and not fresh["changed"]
    assert client.data("get_item", {"item": ITEM["item"]})["item"]["Status"] == "Working on it"


def test_the_studio_can_ask_a_suggested_question(host, signed_in):
    number = next(i for i, a in enumerate(monday.asks) if monday.tools[a.tool].access == "write")
    asked = host.post(f"/monday/ask/{number}", headers=signed_in).json()
    assert asked["answer"]["message"]
    assert asked["data"]["changed"] and {c["by"] for c in asked["data"]["changes"]} == {"Ana Silva"}
    assert asked["data"]["job"] == "Director of Workplace Products"
    assert host.post(f"/monday/ask/{len(monday.asks)}", headers=signed_in).status_code == 404


def test_finding_nothing_is_not_an_error(host, signed_in):
    answer = SystemClient(host, signed_in).data("get_item", {"item": "Certification sample to Trey"})
    assert answer["found"] is False
    assert any("Certification samples to Trey Research" in c for c in answer["closest_matches"])


def test_two_changes_at_once_both_survive():
    class Slow(MemoryShelf):
        async def load(self, system):
            kept = await super().load(system)
            await asyncio.sleep(0)  # Lets the other one read the same version
            return kept

    async def both():
        desk = Desk(monday, Slow())
        items = ("Press kit", "Packaging artwork", "Installer guide, first draft")
        calls = [{"item": i, "column_values": {"Status": "Done"}} for i in items]
        await asyncio.gather(*(desk.run("change_item_column_values", c, "Ana Silva", "") for c in calls))
        return [await desk.run("get_item", {"item": i}, "Ana Silva", "") for i in items]

    assert [r["item"]["Status"] for r in asyncio.run(both())] == ["Done"] * 3
