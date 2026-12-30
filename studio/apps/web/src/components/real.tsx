import {
  Beaker20Regular,
  Certificate20Regular,
  Info20Regular,
  PersonKey20Regular,
  Router20Regular,
  Timeline20Regular,
} from '@fluentui/react-icons';
import { COPILOT_PARTS, type Demo, listOf, needText, PATH_FACTS, PATHS, type Rules, type Status } from '@studio/core';
import type { ReactNode } from 'react';
import { CODE } from '../lib/studio.ts';
import { API, MCP } from '../lib/systems.ts';
import { Dialog } from './ui.tsx';

/** Names of the paths with this status, in a sentence. */
const pathsThatAre = (status: Status): string =>
  listOf(PATHS.filter((p) => PATH_FACTS[p].status === status).map((p) => `“${PATH_FACTS[p].title}”`)) || 'none';

/** What in a demo is real and what isn't, so that nobody expects or promises more than there is. */
export function WhatIsReal({ demo, rules, onClose }: { demo: Demo; rules: Rules; onClose: () => void }) {
  const real =
    MCP.entries.find((e) => e.demo === demo.id && e.needs !== 'absent') ?? API.entries.find((e) => e.demo === demo.id);
  return (
    <Dialog wide title="What is real in this demo?" onClose={onClose}>
      <ul className="reality">
        <Point icon={<Beaker20Regular />} title={`This isn't ${demo.product} itself`}>
          It is a stand-in with made-up records and simplified rules, and it has no link to{' '}
          {demo.vendor.replace(/\.$/, '')}. It shows how working with Copilot could feel.
        </Point>
        {real ? (
          <Point
            icon={<PersonKey20Regular />}
            title={
              real.needs === 'later'
                ? `The real ${demo.product} can't be connected here yet`
                : `The real ${demo.product} has to be set up first`
            }
          >
            {real.needs === 'admin' ? 'An administrator sets it up once. ' : ''}
            {real.needs === 'later' ? real.note : needText(real).detail}{' '}
            {real.account ? `Needed: ${real.account}.` : ''}
          </Point>
        ) : null}
        {rules.gatewayForChanges ? (
          <Point icon={<Router20Regular />} title="Changes need a gateway">
            In a demo, Copilot may change records on every path. With a real system, your rules allow that only where a
            single tool can be blocked: at your own gateway, or once the system is registered in Agent 365.
          </Point>
        ) : null}
        <Point icon={<Timeline20Regular />} title="Not everything is released">
          Released paths: {pathsThatAre('released')}. Preview: {pathsThatAre('preview')}, and the Purview and Defender
          checks of an Azure AI Gateway. Microsoft's own ready-made connectors are released. In Copilot itself,{' '}
          {listOf(COPILOT_PARTS.filter((p) => p.status !== 'released').map((p) => p.name))} is still a preview.
        </Point>
        <Point icon={<Certificate20Regular />} title="People need licenses">
          Everybody needs a Microsoft 365 Copilot license. Cowork, Autopilot and Code also run on usage-based billing.
          Checks on single calls take Microsoft Agent 365.
        </Point>
        <Point icon={<Info20Regular />} title="This Studio is an example">
          It isn't a Microsoft product, and it comes without support. Anybody can set up their own from{' '}
          <a href={CODE} target="_blank" rel="noreferrer">
            GitHub
          </a>
          .
        </Point>
      </ul>
    </Dialog>
  );
}

const Point = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => (
  <li>
    {icon}
    <span>
      <b>{title}</b>
      <small className="muted">{children}</small>
    </span>
  </li>
);
