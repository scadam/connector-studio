import {
  Desktop24Regular,
  Open16Regular,
  Router24Regular,
  Server24Regular,
  ShieldCheckmark24Regular,
  Sparkle24Regular,
} from '@fluentui/react-icons';
import { DATA_STOPS, PRIVACY_STEPS } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { ProofDialog } from '../components/proof.tsx';
import { Button, Tile } from '../components/ui.tsx';
import { day } from '../lib/format.ts';
import { useTrace } from '../lib/shown.ts';

const LOOK: Record<string, { icon: ReactNode; tone: string }> = {
  copilot: { icon: <Sparkle24Regular />, tone: 'direct' },
  gateway: { icon: <Router24Regular />, tone: 'gateway' },
  checks: { icon: <ShieldCheckmark24Regular />, tone: 'direct' },
  system: { icon: <Server24Regular />, tone: 'private' },
  studio: { icon: <Desktop24Regular />, tone: 'plain' },
};

/** Where data goes, stop by stop, and four things to do about it. */
export function Privacy() {
  const [proof, setProof] = useState('');
  const trace = useTrace();
  return (
    <div className="privacy fill">
      <section className="card pad data-table" role="table" aria-label="Where data goes">
        <div role="row" className="data-row data-head">
          <span role="columnheader">Who</span>
          <span role="columnheader">Gets</span>
          <span role="columnheader">Keeps</span>
          <span role="columnheader">You decide</span>
        </div>
        {DATA_STOPS.map((d) => (
          <div role="row" key={d.id} className="data-row">
            <span role="rowheader" className="row">
              <Tile tone={LOOK[d.id]!.tone} size="s">
                {LOOK[d.id]!.icon}
              </Tile>
              <b>{d.who}</b>
            </span>
            <span role="cell">{d.gets}</span>
            <span role="cell">{d.keeps}</span>
            <span role="cell">
              {d.decide}{' '}
              {d.source ? (
                <a
                  className="small"
                  href={d.source.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`${d.source.label}, ${day(d.source.updated)}`}
                >
                  Source <Open16Regular />
                </a>
              ) : null}
            </span>
          </div>
        ))}
      </section>
      <ol className="privacy-steps" aria-label="What to do before the first question">
        {PRIVACY_STEPS.map((s, i) => (
          <li key={s.title} className="card pad">
            <i>{i + 1}</i>
            <h3>{s.title}</h3>
            <p className="small">{s.text}</p>
            {s.proof ? (
              <Button kind="quiet" size="compact" className="push" onClick={() => setProof(s.proof!)}>
                How to do it
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {proof ? <ProofDialog id={proof} trace={trace} onClose={() => setProof('')} /> : null}
    </div>
  );
}
