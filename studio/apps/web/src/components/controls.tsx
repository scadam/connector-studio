import {
  CheckmarkCircle16Filled,
  CheckmarkCircle16Regular,
  CircleHalfFill16Filled,
  CircleHalfFill16Regular,
  DismissCircle16Regular,
  QuestionCircle16Regular,
  SubtractCircle16Regular,
} from '@fluentui/react-icons';
import {
  type Connection,
  type Control,
  CONTROLS,
  type Controls,
  gatewayKind,
  type Goal,
  GOALS,
  type Has,
  isManaged,
  isOwnGateway,
  methodOf,
  scoreOf,
} from '@studio/core';

export const HAS_LABEL: Record<Has, string> = {
  yes: 'Yes',
  partly: 'In part',
  no: 'No',
  unknown: 'Nobody says',
  moot: 'Not needed',
};

/** The answer to one question as a sign. An outline instead of a full one means that it is still a preview. */
export function Mark({ control: { has, status } }: { control: Pick<Control, 'has' | 'status'> }) {
  const early = status !== undefined && status !== 'released';
  const Icon = {
    yes: early ? CheckmarkCircle16Regular : CheckmarkCircle16Filled,
    partly: early ? CircleHalfFill16Regular : CircleHalfFill16Filled,
    no: DismissCircle16Regular,
    unknown: QuestionCircle16Regular,
    moot: SubtractCircle16Regular,
  }[has];
  return <Icon className={`mark ${has}`} aria-label={`${HAS_LABEL[has]}${early ? ', a preview' : ''}:`} />;
}

/** What the signs mean. */
export const MarkKey = () => (
  <span className="mark-key small muted" aria-hidden="true">
    {(['yes', 'partly', 'no', 'unknown'] as const).map((has) => (
      <span key={has}>
        <Mark control={{ has }} /> {HAS_LABEL[has].toLowerCase()}
      </span>
    ))}
    <span>
      <Mark control={{ has: 'yes', status: 'preview' }} /> still a preview
    </span>
  </span>
);

/** Leads to all answers for the path of a connection, and for its kind of gateway or its way to Microsoft. */
export const answersFor = (c: Pick<Connection, 'path' | 'gateway' | 'system'>) => {
  const pick = isOwnGateway(c.path) ? gatewayKind(c.gateway) : isManaged(c.path) ? methodOf(c) : '';
  return `/paths?on=${c.path}${pick ? `&${c.path}=${pick}` : ''}`;
};

/** The questions behind one goal, with their answers, for people who point at it. */
const answersTo = (goal: Goal, controls: Controls) =>
  CONTROLS.filter((c) => c.goal === goal)
    .map(({ id, title }) => `${title}: ${HAS_LABEL[controls[id].has].toLowerCase()}`)
    .join('\n');

/** What a path doesn't let anybody do, in one sentence. Empty when nothing is missing. */
export const missesOf = (controls: Controls): string =>
  CONTROLS.filter(({ id }) => controls[id].has === 'no')
    .map(({ title }) => title.charAt(0).toLowerCase() + title.slice(1))
    .join(', ');

/** How much of each goal a path covers. Every goal has five questions, and half a step stands for "in part". */
export const Meters = ({ controls }: { controls: Controls }) => (
  <span className="meters">
    {(Object.keys(GOALS) as Goal[]).map((goal) => {
      const score = scoreOf(goal, controls);
      return (
        <span key={goal} title={answersTo(goal, controls)}>
          <span>{GOALS[goal].title}</span>
          <span className="meter" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} className={score > i + 0.5 ? 'full' : score > i ? 'half' : ''} />
            ))}
          </span>
          <span className="sr">{score} of 5</span>
        </span>
      );
    })}
  </span>
);
