import {
  Briefcase24Regular,
  CloudFlow24Regular,
  Code24Regular,
  Scales24Regular,
  Settings24Regular,
  ShieldTask24Regular,
} from '@fluentui/react-icons';
import { proofOf, type Role, ROLES } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { OwnerTag, ProofDialog } from '../components/proof.tsx';
import { Button, Tile } from '../components/ui.tsx';
import { useTrace } from '../lib/shown.ts';

const ICON: Record<Role['id'], ReactNode> = {
  leadership: <Briefcase24Regular />,
  admin: <Settings24Regular />,
  security: <ShieldTask24Regular />,
  compliance: <Scales24Regular />,
  network: <CloudFlow24Regular />,
  developer: <Code24Regular />,
};

/** What each person in the room wants to know. The answer can be said out loud, and proven right after that. */
export function Questions() {
  const [params, setParams] = useSearchParams();
  const [proof, setProof] = useState('');
  const trace = useTrace();
  const role = ROLES.find((r) => r.id === params.get('role')) ?? ROLES[0]!;
  return (
    <div className="room fill">
      <div className="room-roles" role="radiogroup" aria-label="Who is in the room?">
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={r.id === role.id}
            className="item"
            onClick={() => setParams({ topic: 'questions', role: r.id }, { replace: true })}
          >
            <Tile tone={r.id === role.id ? 'direct' : 'plain'} size="s">
              {ICON[r.id]}
            </Tile>
            <span className="grow">
              <b>{r.name}</b>
              <small className="muted clip-2">{r.cares}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="room-asks" key={role.id}>
        {role.asks.map((a) => (
          <section key={a.question} className="card rise">
            <h2>{a.question}</h2>
            <p>{a.answer}</p>
            <div className="row">
              <OwnerTag of={proofOf(a.proof)} />
              <span className="small muted grow clip">{proofOf(a.proof).title}</span>
              <Button kind="ghost" size="compact" onClick={() => setProof(a.proof)}>
                Show it
              </Button>
            </div>
          </section>
        ))}
      </div>
      {proof ? <ProofDialog id={proof} trace={trace} onClose={() => setProof('')} /> : null}
    </div>
  );
}
