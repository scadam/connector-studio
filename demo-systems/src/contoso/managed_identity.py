"""A token for the container's own managed identity, renewed before it ends. Nobody has to keep a secret for it."""

from __future__ import annotations

import os
import time

import httpx


class ManagedIdentity:
    def __init__(self, resource: str) -> None:
        self._resource = resource
        self._token = ""
        self._until = 0.0

    def token(self) -> str:
        if time.time() > self._until - 300:
            query = {"resource": self._resource, "api-version": "2019-08-01"}
            if os.environ.get("AZURE_CLIENT_ID"):
                query["client_id"] = os.environ["AZURE_CLIENT_ID"]
            headers = {"X-IDENTITY-HEADER": os.environ.get("IDENTITY_HEADER", "")}
            answer = httpx.get(os.environ["IDENTITY_ENDPOINT"], params=query, headers=headers, timeout=10)
            answer.raise_for_status()
            body = answer.json()
            self._token, self._until = body["access_token"], float(body["expires_on"])
        return self._token
