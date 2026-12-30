import {
  CheckmarkCircle16Filled,
  CheckmarkCircle16Regular,
  CircleHalfFill16Filled,
  CircleHalfFill16Regular,
  DismissCircle16Regular,
  QuestionCircle16Regular,
  SubtractCircle16Regular,
} from '@fluentui/react-icons';
import type { Control, Has } from '@studio/core';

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
