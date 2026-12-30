import {
  ArrowTrendingLines24Regular,
  BookGlobe24Regular,
  BranchFork24Regular,
  BuildingFactory24Regular,
  Calculator24Regular,
  Cart24Regular,
  Code20Regular,
  Code24Regular,
  Database20Regular,
  DataBarVertical24Regular,
  Flow24Regular,
  Headset24Regular,
  Hourglass16Regular,
  Key16Regular,
  LockOpen16Regular,
  Megaphone24Regular,
  PeopleTeam24Regular,
  Person16Regular,
  PersonSettings16Regular,
  PlugConnected20Regular,
  PlugConnected24Regular,
  PlugDisconnected16Regular,
  Prohibited16Regular,
  Server20Regular,
  ShareMultiple20Regular,
  ShieldKeyhole24Regular,
  Signature24Regular,
  Sparkle24Regular,
  TaskListSquareLtr24Regular,
} from '@fluentui/react-icons';
import { type Need, needText, type Piece, type SystemEntry } from '@studio/core';
import type { CSSProperties } from 'react';
import { Pill, type Tone } from './ui.tsx';

/** A picture and a hue for each kind of work. The systems' own logos belong to their owners. */
const AREAS: Record<string, { icon: typeof Cart24Regular; hue: number }> = {
  'People and HR': { icon: PeopleTeam24Regular, hue: 22 },
  'Finance and ERP': { icon: Calculator24Regular, hue: 150 },
  'Sales and marketing': { icon: Megaphone24Regular, hue: 330 },
  'Service and support': { icon: Headset24Regular, hue: 188 },
  'Projects and teamwork': { icon: TaskListSquareLtr24Regular, hue: 258 },
  'Documents and agreements': { icon: Signature24Regular, hue: 42 },
  'Commerce and logistics': { icon: Cart24Regular, hue: 95 },
  'Data and analytics': { icon: DataBarVertical24Regular, hue: 210 },
  'Developer and cloud': { icon: Code24Regular, hue: 232 },
  'Security and identity': { icon: ShieldKeyhole24Regular, hue: 0 },
  'Market data': { icon: ArrowTrendingLines24Regular, hue: 170 },
  'Public information': { icon: BookGlobe24Regular, hue: 200 },
  Automation: { icon: Flow24Regular, hue: 280 },
  Industry: { icon: BuildingFactory24Regular, hue: 60 },
  // What only the list of connectors has. It doesn't say what kind of work each one is for.
  Connector: { icon: PlugConnected24Regular, hue: 250 },
  // What a workspace is about, where that isn't one kind of work.
  'Every path': { icon: BranchFork24Regular, hue: 215 },
  'Your own demo': { icon: Sparkle24Regular, hue: 268 },
};

const PIECES: Record<Piece['kind'], typeof PlugConnected20Regular> = {
  connector: PlugConnected20Regular,
  graph: ShareMultiple20Regular,
  dataverse: Database20Regular,
  mcp: Server20Regular,
  api: Code20Regular,
};
/** What a server in Agent 365 can be built from. */
export const PieceIcon = ({ kind }: { kind: Piece['kind'] }) => {
  const Icon = PIECES[kind];
  return <Icon />;
};

export function AreaIcon({ area, size = '' }: { area: string; size?: 'big' | '' }) {
  const { icon: Icon, hue } = AREAS[area] ?? { icon: BookGlobe24Regular, hue: 215 };
  const px = size ? 26 : 20;
  return (
    <span className={`area-icon ${size}`} style={{ '--hue': hue } as CSSProperties} title={area}>
      <Icon style={{ width: px, height: px }} />
    </span>
  );
}

const NEED: Record<Need, { icon: typeof Key16Regular; tone: Tone }> = {
  nothing: { icon: LockOpen16Regular, tone: 'ok' },
  account: { icon: Person16Regular, tone: 'info' },
  admin: { icon: PersonSettings16Regular, tone: 'warn' },
  key: { icon: Key16Regular, tone: 'warn' },
  closed: { icon: Prohibited16Regular, tone: 'stop' },
  later: { icon: Hourglass16Regular, tone: '' },
  absent: { icon: PlugDisconnected16Regular, tone: '' },
};

export const needTone = (need: Need): Tone => NEED[need].tone;

export function NeedIcon({ need }: { need: Need }) {
  const { icon: Icon } = NEED[need];
  return <Icon style={{ width: 20, height: 20 }} />;
}

export function NeedPill({ entry }: { entry: SystemEntry }) {
  const { icon: Icon, tone } = NEED[entry.needs];
  const { label, detail } = needText(entry);
  return (
    <Pill tone={tone} title={detail}>
      <Icon /> {label}
    </Pill>
  );
}
