import type { CSSProperties } from 'react';

/** How a demo's window looks: colors and habits of that kind of app. Nobody's logo or artwork is used. */
interface Look {
  /** The bar at the top: background and text. */
  bar: [string, string];
  accent: string;
  /** Where its pages are listed. A dark side has light text. */
  menu: 'top' | 'side' | 'dark side';
  /** How it shows a status: a rounded label, a filled cell, a square label, a dot, or colored words. */
  status: 'pill' | 'fill' | 'tag' | 'dot' | 'words';
  corner: number;
}

const LOOKS: Record<string, Look> = {
  asana: { bar: ['#2e2e30', '#ffffff'], accent: '#c9475b', menu: 'dark side', status: 'pill', corner: 8 },
  bamboohr: { bar: ['#ffffff', '#2c4a1a'], accent: '#4d7c1f', menu: 'top', status: 'pill', corner: 14 },
  concur: { bar: ['#0a5c9e', '#ffffff'], accent: '#0a5c9e', menu: 'top', status: 'words', corner: 4 },
  coupa: { bar: ['#ffffff', '#12355b'], accent: '#0068b3', menu: 'top', status: 'words', corner: 4 },
  docusign: { bar: ['#ffffff', '#26103f'], accent: '#4c00ff', menu: 'top', status: 'dot', corner: 4 },
  hubspot: { bar: ['#2d3e50', '#ffffff'], accent: '#c2410c', menu: 'dark side', status: 'tag', corner: 6 },
  jira: { bar: ['#ffffff', '#172b4d'], accent: '#0c5fd6', menu: 'side', status: 'tag', corner: 4 },
  monday: { bar: ['#ffffff', '#323338'], accent: '#5b4ee0', menu: 'side', status: 'fill', corner: 8 },
  netsuite: { bar: ['#325c72', '#ffffff'], accent: '#325c72', menu: 'top', status: 'words', corner: 2 },
  quickbooks: { bar: ['#ffffff', '#2f3033'], accent: '#217a17', menu: 'dark side', status: 'dot', corner: 6 },
  s4hana: { bar: ['#354a5f', '#ffffff'], accent: '#0064d9', menu: 'top', status: 'words', corner: 4 },
  salesforce: { bar: ['#ffffff', '#181818'], accent: '#0165ba', menu: 'top', status: 'pill', corner: 4 },
  servicenow: { bar: ['#032d42', '#ffffff'], accent: '#17695e', menu: 'side', status: 'dot', corner: 4 },
  shopify: { bar: ['#1a1a1a', '#ffffff'], accent: '#1f6e54', menu: 'side', status: 'pill', corner: 12 },
  successfactors: { bar: ['#ffffff', '#1d2d3e'], accent: '#0064d9', menu: 'top', status: 'words', corner: 12 },
  workday: { bar: ['#ffffff', '#12355b'], accent: '#0b5cad', menu: 'top', status: 'words', corner: 12 },
  zendesk: { bar: ['#ffffff', '#03363d'], accent: '#1f5f8f', menu: 'dark side', status: 'tag', corner: 4 },
};

const PLAIN: Look = { bar: ['#1e304f', '#ffffff'], accent: '#0067b8', menu: 'top', status: 'pill', corner: 8 };

export const lookOf = (id: string): Look => LOOKS[id] ?? PLAIN;

export const lookStyle = ({ bar, accent, corner }: Look) =>
  ({ '--bar-back': bar[0], '--bar-ink': bar[1], '--accent': accent, '--corner': `${corner}px` }) as CSSProperties;
