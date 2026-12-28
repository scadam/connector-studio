"""Where the demo systems keep their records: one document for each system.

Every save names the version that it read. When somebody else saved in between, nothing is overwritten and the tool
runs again on the newer records.
"""

from __future__ import annotations

import os
import uuid
from typing import Any, Protocol


class Shelf(Protocol):
    async def load(self, system: str) -> tuple[str, str] | None:
        """The kept records and their version. None while nobody has changed anything."""

    async def save(self, system: str, records: str, version: str | None) -> bool:
        """False when there is a newer version already."""

    async def clear(self, system: str) -> None: ...

    async def __aenter__(self) -> Shelf: ...

    async def __aexit__(self, *_: Any) -> None: ...


class MemoryShelf:
    """Forgets everything when the process stops. For a PC and for tests."""

    def __init__(self) -> None:
        self._kept: dict[str, tuple[str, str]] = {}

    async def load(self, system: str) -> tuple[str, str] | None:
        return self._kept.get(system)

    async def save(self, system: str, records: str, version: str | None) -> bool:
        kept = self._kept.get(system)
        if (kept[1] if kept else None) != version:
            return False
        self._kept[system] = (records, uuid.uuid4().hex)
        return True

    async def clear(self, system: str) -> None:
        self._kept.pop(system, None)

    async def __aenter__(self) -> MemoryShelf:
        return self

    async def __aexit__(self, *_: Any) -> None:
        return None


class CosmosShelf:
    """Azure Cosmos DB, with the container's own identity. Needs the `demo` extra."""

    def __init__(self, endpoint: str, database: str = "demos", container: str = "systems") -> None:
        from azure.cosmos.aio import CosmosClient
        from azure.identity.aio import DefaultAzureCredential

        # Picks up AZURE_CLIENT_ID, which says which of the container's identities to use.
        self._credential = DefaultAzureCredential()
        self._client = CosmosClient(endpoint, credential=self._credential)
        self._items = self._client.get_database_client(database).get_container_client(container)

    async def load(self, system: str) -> tuple[str, str] | None:
        from azure.cosmos.exceptions import CosmosResourceNotFoundError

        try:
            item = await self._items.read_item(system, partition_key=system)
        except CosmosResourceNotFoundError:
            return None
        return item["records"], item["_etag"]

    async def save(self, system: str, records: str, version: str | None) -> bool:
        from azure.core import MatchConditions
        from azure.cosmos.exceptions import CosmosAccessConditionFailedError, CosmosResourceExistsError

        item = {"id": system, "records": records}
        try:
            if version is None:
                await self._items.create_item(item)
            else:
                await self._items.replace_item(
                    system, item, etag=version, match_condition=MatchConditions.IfNotModified
                )
        except (CosmosAccessConditionFailedError, CosmosResourceExistsError):
            return False
        return True

    async def clear(self, system: str) -> None:
        from azure.cosmos.exceptions import CosmosResourceNotFoundError

        try:
            await self._items.delete_item(system, partition_key=system)
        except CosmosResourceNotFoundError:
            return

    async def __aenter__(self) -> CosmosShelf:
        await self._client.__aenter__()
        return self

    async def __aexit__(self, *problem: Any) -> None:
        await self._client.__aexit__(*problem)
        await self._credential.close()


def shelf_from_env() -> Shelf:
    endpoint = os.environ.get("COSMOS_ENDPOINT", "").strip()
    return CosmosShelf(endpoint) if endpoint else MemoryShelf()
