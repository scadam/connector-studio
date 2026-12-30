import { ArrowRight16Regular, CheckmarkCircle20Filled } from '@fluentui/react-icons';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { day } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { Note } from './ui.tsx';

/** How many days before it ends somebody should give WIQD a new sign-in. */
const SOON = 14;

/** Whether the Studio can deploy plugins right now, and until when. Null while nobody knows. */
export function useWiqd() {
  const deployment = useQuery('overview', api.overview).data?.deployment ?? null;
  const left = deployment?.until ? (Date.parse(deployment.until) - Date.now()) / 86_400_000 : 0;
  return { deployment, ready: deployment?.ready === true, soon: deployment?.ready === true && left < SOON };
}

/** WIQD deploys plugins with a sign-in of its own. Says whether it has one, and where somebody gives it one. */
export function WiqdLine({ quiet = false }: { quiet?: boolean }) {
  const { deployment, ready, soon } = useWiqd();
  if (!deployment || (ready && !soon && quiet)) return null;
  if (!ready || soon) {
    return (
      <Note tone="warn">
        <b>{ready ? `WIQD's sign-in ends on ${day(deployment.until)}.` : "WIQD can't deploy yet."}</b>{' '}
        {ready
          ? 'Give it a new one before that.'
          : deployment.until
            ? 'Its sign-in has ended. A new one takes two minutes.'
            : 'It needs a sign-in of its own, once. That takes two minutes.'}{' '}
        <Link to="/settings">
          Do it now <ArrowRight16Regular />
        </Link>
      </Note>
    );
  }
  return (
    <p className="door-line small">
      <CheckmarkCircle20Filled /> The Studio deploys it with WIQD, Microsoft's tool for plugins, as {deployment.account}
      .
    </p>
  );
}
