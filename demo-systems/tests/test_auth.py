"""Authentication: Entra bearer tokens (locally signed, mocked JWKS) and API keys."""

from __future__ import annotations

import asyncio
import time

import pytest

from contoso.identity import short_hash
from contoso.settings import Settings

from .conftest import AUDIENCE, PUBLIC_BASE, TENANT_ID, make_rsa_key

OID_A = "aaaaaaaa-0000-0000-0000-00000000000a"
OID_B = "bbbbbbbb-0000-0000-0000-00000000000b"
METADATA_URL = f"{PUBLIC_BASE}/.well-known/oauth-protected-resource"


def bearer(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


@pytest.fixture
def entra_client(make_client, entra_env):
    return make_client(entra_env.settings, validator=entra_env.validator)


# ------------------------------------------------------------------------- Entra


def test_valid_token_authenticates(entra_client, entra_env):
    evidence = entra_client.data("get_connection_evidence", headers=bearer(entra_env.token(oid=OID_A)))
    auth = evidence["auth"]
    assert auth["authenticated"] is True and auth["method"] == "entra"
    assert auth["tenant_id"] == TENANT_ID
    assert auth["oid_hash"] == short_hash(OID_A)
    assert auth["upn"] == "alex@example.test"
    assert auth["scopes"] == ["Tools.Access"]


def test_v1_issuer_is_also_accepted(entra_client, entra_env):
    token = entra_env.token(iss=f"https://sts.windows.net/{TENANT_ID}/")
    assert entra_client.data("get_leave_balance", headers=bearer(token))["balances"]


def test_app_role_is_accepted_instead_of_a_scope(entra_client, entra_env):
    token = entra_env.token(scp=None, roles=["Tools.Run"])
    assert entra_client.data("get_leave_balance", headers=bearer(token))["balances"]


def test_missing_token_is_401_with_resource_metadata(entra_client):
    response = entra_client.post("tools/list")
    assert response.status_code == 401
    challenge = response.headers["www-authenticate"]
    assert challenge == f'Bearer resource_metadata="{METADATA_URL}"'  # no error code when no credentials were sent
    assert response.json()["error"] == "unauthorized"


@pytest.mark.parametrize(
    ("overrides", "description"),
    [
        ({"aud": "api://someone-else"}, "invalid audience"),
        ({"exp": int(time.time()) - 3600}, "token expired"),
        ({"iss": "https://login.microsoftonline.com/99999999-9999-9999-9999-999999999999/v2.0"}, "invalid issuer"),
    ],
)
def test_bad_claims_are_rejected(entra_client, entra_env, overrides, description):
    response = entra_client.post("tools/list", headers=bearer(entra_env.token(**overrides)))
    assert response.status_code == 401
    assert 'error="invalid_token"' in response.headers["www-authenticate"]
    assert f'error_description="{description}"' in response.headers["www-authenticate"]
    assert f'resource_metadata="{METADATA_URL}"' in response.headers["www-authenticate"]


def test_token_signed_by_another_key_is_rejected(entra_client, entra_env):
    forged = entra_env.token(key=make_rsa_key())  # right kid, wrong key
    assert entra_client.post("tools/list", headers=bearer(forged)).status_code == 401


def test_unknown_key_id_is_rejected(entra_client, entra_env):
    assert entra_client.post("tools/list", headers=bearer(entra_env.token(kid="rotated"))).status_code == 401


def test_garbage_token_is_rejected(entra_client):
    assert entra_client.post("tools/list", headers=bearer("not-a-jwt")).status_code == 401


def test_token_without_required_scope_or_role_is_403(entra_client, entra_env):
    response = entra_client.post("tools/list", headers=bearer(entra_env.token(scp="Something.Else")))
    assert response.status_code == 403
    assert 'error="insufficient_scope"' in response.headers["www-authenticate"]


def test_wrong_tenant_claim_is_rejected(entra_client, entra_env):
    token = entra_env.token(tid="99999999-9999-9999-9999-999999999999")
    assert entra_client.post("tools/list", headers=bearer(token)).status_code == 401


def test_jwks_is_cached_between_requests(entra_client, entra_env):
    for _ in range(3):
        entra_client.rpc("tools/list", headers=bearer(entra_env.token()))
    assert entra_env.fetch_count == 1


def test_jwks_fetch_failure_is_503(make_client, entra_env):
    from contoso.auth import EntraValidator

    def broken():
        raise RuntimeError("network down")

    client = make_client(entra_env.settings, validator=EntraValidator(entra_env.settings, jwks_fetcher=broken))
    assert client.post("tools/list", headers=bearer(entra_env.token())).status_code == 503


def test_public_endpoints_stay_open(entra_client):
    assert entra_client.http.get("/healthz").json()["status"] == "ok"
    assert entra_client.http.get("/").status_code == 200


def test_preflight_is_not_blocked_by_auth(entra_client):
    response = entra_client.http.options(
        "/mcp",
        headers={"origin": "https://host.example", "access-control-request-method": "POST"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "*"


def test_protected_resource_metadata(entra_client):
    for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
        document = entra_client.http.get(path).json()
        assert document["resource"] == f"{PUBLIC_BASE}/mcp"
        assert document["authorization_servers"] == [f"https://login.microsoftonline.com/{TENANT_ID}/v2.0"]
        assert document["scopes_supported"] == [f"{AUDIENCE}/Tools.Access"]
        assert document["bearer_methods_supported"] == ["header"]


def test_each_oid_gets_its_own_data(entra_client, entra_env):
    token_a, token_b = entra_env.token(oid=OID_A), entra_env.token(oid=OID_B)
    args = {"leave_type": "annual", "start_date": "2026-05-04", "end_date": "2026-05-08"}
    entra_client.data("book_leave", args, headers=bearer(token_a))
    a = entra_client.data("get_leave_balance", headers=bearer(token_a))
    b = entra_client.data("get_leave_balance", headers=bearer(token_b))
    assert next(x for x in a["balances"] if x["leave_type"] == "annual")["booked_days"] == 8
    assert next(x for x in b["balances"] if x["leave_type"] == "annual")["booked_days"] == 3
    assert a["employee"]["name"] == "Alex Example" and a["employee"]["authenticated"] is True


def test_validator_unit_returns_a_caller(entra_env):
    caller = asyncio.run(entra_env.validator.validate(entra_env.token(oid=OID_A)))
    assert caller.user_key == OID_A and caller.authenticated and caller.method == "entra"


# ---------------------------------------------------------------------- API key


@pytest.fixture
def apikey_client(make_client):
    settings = Settings(auth_mode="apikey", api_key="s3cret-key-value", api_key_query_param="code")
    return make_client(settings)


def test_api_key_in_header(apikey_client):
    response = apikey_client.post("tools/list", headers={"x-api-key": "s3cret-key-value"})
    assert response.status_code == 200
    evidence = apikey_client.data("get_connection_evidence", headers={"x-api-key": "s3cret-key-value"})
    assert evidence["auth"]["method"] == "apikey" and evidence["auth"]["authenticated"] is True


def test_api_key_in_query_string(apikey_client):
    payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    response = apikey_client.http.post("/mcp?code=s3cret-key-value", json=payload, headers=apikey_client.headers)
    assert response.status_code == 200


def test_missing_or_wrong_api_key_is_401(apikey_client):
    assert apikey_client.post("tools/list").status_code == 401
    wrong = apikey_client.post("tools/list", headers={"x-api-key": "nope"})
    assert wrong.status_code == 401
    assert wrong.headers["www-authenticate"].startswith("ApiKey")
    assert "s3cret-key-value" not in wrong.text


def test_health_is_open_in_api_key_mode(apikey_client):
    assert apikey_client.http.get("/healthz").status_code == 200


# ------------------------------------------------------------------------- none


def test_none_mode_needs_no_credentials_and_has_no_metadata(client):
    assert client.post("tools/list").status_code == 200
    assert client.http.get("/.well-known/oauth-protected-resource").status_code == 404
    assert client.data("get_connection_evidence")["auth"]["authenticated"] is False


# ---------------------------------------------------------------------- settings


def test_settings_validation():
    with pytest.raises(ValueError, match="AUTH_MODE"):
        Settings(auth_mode="magic").validate()
    with pytest.raises(ValueError, match="ENTRA_TENANT_ID"):
        Settings(auth_mode="entra").validate()
    with pytest.raises(ValueError, match="API_KEY"):
        Settings(auth_mode="apikey").validate()
    Settings().validate()


def test_settings_from_env(monkeypatch):
    monkeypatch.setenv("AUTH_MODE", "ENTRA")
    monkeypatch.setenv("ENTRA_TENANT_ID", TENANT_ID)
    monkeypatch.setenv("ENTRA_AUDIENCE", f"{AUDIENCE}, plain-client-id")
    monkeypatch.setenv("ENTRA_REQUIRED_SCOPES", "A.B,C.D")
    monkeypatch.setenv("DISPLAY_NAME", " Contoso HR and CRM ")
    settings = Settings.from_env()
    assert settings.auth_mode == "entra"
    assert settings.display_name == "Contoso HR and CRM"
    assert settings.entra_audiences == (AUDIENCE, "plain-client-id")
    assert settings.entra_required_scopes == ("A.B", "C.D")
    assert settings.jwks_url == f"https://login.microsoftonline.com/{TENANT_ID}/discovery/v2.0/keys"
    assert settings.issuers == (
        f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
        f"https://sts.windows.net/{TENANT_ID}/",
    )
