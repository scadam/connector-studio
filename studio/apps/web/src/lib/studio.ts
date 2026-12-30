import { createContext, useContext } from 'react';
import type { Config, Me } from './api.ts';

/** Where anybody can get this app. */
export const CODE = 'https://github.com/scadam/connector-studio';
/** Says how to get what the private path of Microsoft's gateway needs. */
export const MODULE_GUIDE = `${CODE}/blob/main/vendor/README.md`;
/** Says how to set the Studio up, and how to add something to it later. */
export const SETUP_GUIDE = `${CODE}/blob/main/SETUP.md`;

export interface Studio {
  me: Me;
  config: Config;
}

export const StudioContext = createContext<Studio | null>(null);

export function useStudio(): Studio {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error('The Studio is not ready.');
  return studio;
}
