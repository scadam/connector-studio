import { CheckmarkCircle20Filled, SubtractCircle20Regular } from '@fluentui/react-icons';
import { differencesOf } from '@studio/core';

/** What sets a route apart from the others, one line for each portal. The same words everywhere, so people learn them once. */
export const Apart = ({ of }: { of: Parameters<typeof differencesOf>[0] }) => (
  <span className="apart" role="list">
    {differencesOf(of).map((d) => (
      <span key={d.portal} role="listitem" className={d.good ? 'good' : ''}>
        {d.good ? <CheckmarkCircle20Filled aria-label="Good:" /> : <SubtractCircle20Regular aria-label="Not here:" />}
        <span>{d.text}</span>
      </span>
    ))}
  </span>
);
