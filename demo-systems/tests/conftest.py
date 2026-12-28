"""Shared fixtures: Contoso HR and CRM in process, a tiny JSON-RPC client and a fake Entra tenant."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import date
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm
from starlette.testclient import TestClient

from contoso.app import build_app
from contoso.auth import EntraValidator
from contoso.settings import Settings
from contoso.store import DemoStore

# A Monday, so date arithmetic in the tests is easy to follow.
FIXED_TODAY = date(2026, 3, 2)

TENANT_ID = "11111111-1111-1111-1111-111111111111"
AUDIENCE = "api://22222222-2222-2222-2222-222222222222"
PUBLIC_BASE = "https://hr-crm.example.test"


class McpClient:
    """JSON-RPC over HTTP against the ASGI app (stateless: no initialize needed)."""

    def __init__(self, http: TestClient, headers: dict[str, str] | None = None) -> None:
        self.http = http
        self.headers = {
            "accept": "application/json, text/event-stream",
            "content-type": "application/json",
            **(headers or {}),
        }
        self._id = 0

    def post(self, method: str, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
        self._id += 1
        payload: dict[str, Any] = {"jsonrpc": "2.0", "id": self._id, "method": method}
        if params is not None:
            payload["params"] = params
        return self.http.post("/mcp", json=payload, headers={**self.headers, **(headers or {})})

    def rpc(self, method: str, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> dict:
        response = self.post(method, params, headers)
        assert response.status_code == 200, response.text
        body = response.json()
        assert "error" not in body, body
        return body["result"]

    def call(self, name: str, arguments: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> dict:
        return self.rpc("tools/call", {"name": name, "arguments": arguments or {}}, headers)

    def data(self, name: str, arguments: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> dict:
        result = self.call(name, arguments, headers)
        assert not result.get("isError"), result
        return result["structuredContent"]

    def error(self, name: str, arguments: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> str:
        result = self.call(name, arguments, headers)
        assert result.get("isError"), result
        return " ".join(block.get("text", "") for block in result["content"])


@pytest.fixture
def make_client():
    opened: list[TestClient] = []

    def factory(settings: Settings | None = None, **kwargs: Any) -> McpClient:
        store = DemoStore(today=lambda: FIXED_TODAY)
        http = TestClient(build_app(settings or Settings(), store=store, **kwargs), base_url="http://testserver")
        http.__enter__()
        opened.append(http)
        return McpClient(http)

    yield factory
    for http in opened:
        http.__exit__(None, None, None)


@pytest.fixture
def client(make_client) -> McpClient:
    return make_client()


@dataclass
class EntraEnv:
    """A fake Entra tenant: an RSA signing key, its JWKS and a helper that mints tokens."""

    settings: Settings
    validator: EntraValidator
    private_key: Any
    jwks: dict[str, Any]
    fetch_count: int = 0

    def token(self, key: Any = None, kid: str = "test-key", **overrides: Any) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "iss": f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
            "aud": AUDIENCE,
            "iat": now - 10,
            "nbf": now - 10,
            "exp": now + 600,
            "tid": TENANT_ID,
            "oid": "aaaaaaaa-0000-0000-0000-000000000001",
            "scp": "Tools.Access",
            "name": "Alex Example",
            "preferred_username": "alex@example.test",
            "appid": "33333333-3333-3333-3333-333333333333",
        }
        claims.update(overrides)
        claims = {k: v for k, v in claims.items() if v is not None}
        return jwt.encode(claims, key or self.private_key, algorithm="RS256", headers={"kid": kid})


def make_rsa_key() -> Any:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="session")
def signing_key() -> Any:
    return make_rsa_key()


@pytest.fixture
def entra_env(signing_key) -> EntraEnv:
    jwk = json.loads(RSAAlgorithm.to_jwk(signing_key.public_key()))
    jwk.update({"kid": "test-key", "use": "sig", "alg": "RS256"})
    jwks = {"keys": [jwk]}
    settings = Settings(
        auth_mode="entra",
        entra_tenant_id=TENANT_ID,
        entra_audiences=(AUDIENCE,),
        entra_required_scopes=("Tools.Access",),
        entra_required_roles=("Tools.Run",),
        public_base_url=PUBLIC_BASE,
    )
    holder: dict[str, EntraEnv] = {}

    def fetch() -> dict[str, Any]:
        holder["env"].fetch_count += 1
        return jwks

    env = EntraEnv(settings, EntraValidator(settings, jwks_fetcher=fetch), signing_key, jwks)
    holder["env"] = env
    return env
