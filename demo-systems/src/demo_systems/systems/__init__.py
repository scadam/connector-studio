"""All demo systems. Every module in this folder that defines `system` is one, so adding a file adds a system.

Set DEMO_SYSTEMS to a comma-separated list of module names to load only those, for example while you write a new one.
"""

from __future__ import annotations

import os
import pkgutil
from importlib import import_module

from ..kit import System


def _load() -> tuple[System, ...]:
    only = {name.strip() for name in os.environ.get("DEMO_SYSTEMS", "").split(",") if name.strip()}
    names = [m.name for m in pkgutil.iter_modules(__path__) if not only or m.name in only]
    systems = [import_module(f"{__name__}.{name}").system for name in names]
    return tuple(sorted(systems, key=lambda s: s.product.casefold()))


SYSTEMS = _load()
