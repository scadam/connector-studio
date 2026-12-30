import type { ConnectorEntry } from '@studio/core';
import data from '@studio/core/data/connectors.json';

// Like the other lists, this one is large. Only pages that need it import this file.
export const CONNECTORS = data as { tested: string; entries: ConnectorEntry[] };

export const connectorOf = (id: string): ConnectorEntry | undefined => CONNECTORS.entries.find((e) => e.id === id);
