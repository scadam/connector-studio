import { ChevronDown16Regular } from '@fluentui/react-icons';
import { type Goal, GOALS } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { useTrace } from '../pages/show.tsx';
import { Board, ProofDialog } from './proof.tsx';
import { Menu, Tabs } from './ui.tsx';

const PORTALS = [
  ['Microsoft Purview', 'https://purview.microsoft.com'],
  ['Microsoft Defender', 'https://security.microsoft.com'],
  ['Microsoft 365 admin center', 'https://admin.cloud.microsoft/#/agents/all'],
  ['Microsoft Entra', 'https://entra.microsoft.com'],
  ['Security Dashboard for AI', 'https://ai.security.microsoft.com'],
] as const;

/** What the first tab of each page is about. */
const FIRST: Record<Goal, string> = {
  observe: 'Everything that somebody can see while people use Copilot with your systems. Choose one to show it.',
  secure: 'Everything that protects your data, your systems and your people. Choose one to show it.',
  govern: 'Everything that you decide, before and while people use it. Choose one to show it.',
};

/** Observe, secure and govern look alike: first all that is possible, then what this Studio has to say about it. */
export function GoalPage<V extends string>({
  goal,
  view,
  views,
  onView,
  purpose,
  children,
}: {
  goal: Goal;
  view: V | 'overview';
  views: { id: V; label: string; count?: number }[];
  onView: (view: V | 'overview') => void;
  purpose: ReactNode;
  children: ReactNode;
}) {
  const [proof, setProof] = useState('');
  const trace = useTrace();
  return (
    <div className="screen explained">
      <header className="head">
        <h1>{GOALS[goal].title}</h1>
        <Tabs
          label="View"
          value={view}
          onChange={onView}
          options={[
            {
              id: 'overview' as const,
              label: (
                <>
                  <span className="long">{GOALS[goal].asks}</span>
                  <span className="short">Overview</span>
                </>
              ),
            },
            ...views,
          ]}
        />
        <span className="end">
          <Menu label="Open a portal of Microsoft" text="Open" icon={<ChevronDown16Regular />}>
            {PORTALS.map(([name, url]) => (
              <a key={url} href={url} target="_blank" rel="noreferrer">
                {name}
              </a>
            ))}
          </Menu>
        </span>
        <div className="purpose muted row purpose-key">
          <span className="grow">{view === 'overview' ? FIRST[goal] : purpose}</span>
          {view === 'overview' ? (
            <span className="small path-key">
              The numbers are your five paths: <i className="full">1</i> yes <i className="half">1</i> depends <i>1</i>{' '}
              no
            </span>
          ) : null}
        </div>
      </header>
      {view === 'overview' ? <Board goal={goal} onOpen={setProof} /> : children}
      {proof ? <ProofDialog id={proof} trace={trace} onClose={() => setProof('')} /> : null}
    </div>
  );
}
