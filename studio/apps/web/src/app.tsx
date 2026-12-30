import { Checkmark12Filled, ChevronRight12Regular, Settings20Regular } from '@fluentui/react-icons';
import { Fragment, lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { About } from './components/about.tsx';
import { Switcher } from './components/switcher.tsx';
import { toast, Toasts } from './components/toast.tsx';
import { Button, Empty, Loading } from './components/ui.tsx';
import { useWiqd } from './components/wiqd.tsx';
import { api, type Config, type Me, type SignInConfig } from './lib/api.ts';
import { type AuditSearch, resumeAudit, useAudit } from './lib/audit.ts';
import { startAuth } from './lib/auth.ts';
import { count, initials } from './lib/format.ts';
import { messageOf, useQuery } from './lib/query.ts';
import { StudioContext, useStudio } from './lib/studio.ts';
import { startedAs } from './lib/version.ts';
import { useWorkspace } from './lib/workspace.ts';
import { Connect } from './pages/connect.tsx';
import { ConnectionPage } from './pages/connection.tsx';
import { Connections } from './pages/connections.tsx';
import { waitingIn } from './pages/decide.tsx';
import { Guide } from './pages/guide.tsx';
import { Home } from './pages/home.tsx';
import { PluginPage, Plugins } from './pages/plugins.tsx';
import { Settings } from './pages/settings.tsx';
import { Show } from './pages/show.tsx';
import { Workspaces } from './pages/workspaces.tsx';

// The lists of systems are large, so they load when somebody opens them.
const Systems = lazy(() => import('./pages/systems.tsx').then((m) => ({ default: m.Systems })));
const DemoPage = lazy(() => import('./pages/demo.tsx').then((m) => ({ default: m.DemoPage })));

export function App() {
  const [studio, setStudio] = useState<{ me: Me; config: Config } | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const start = async () => {
      const config = (await (await fetch('/api/config')).json()) as SignInConfig;
      startedAs(config.version);
      if (!(await startAuth(config))) return;
      const me = await api.me();
      setStudio({ me, config: { ...config, ...(await api.settings()) } });
    };
    start().catch((error: unknown) => setProblem(messageOf(error)));
  }, []);
  return (
    <>
      <Backdrop />
      {studio ? (
        <StudioContext value={studio}>
          <BrowserRouter>
            <Shell />
          </BrowserRouter>
        </StudioContext>
      ) : problem ? (
        <Empty title="The Studio couldn't start" action={<Button onClick={() => location.reload()}>Try again</Button>}>
          {problem}
        </Empty>
      ) : (
        <Loading label="Signing you in" />
      )}
      <Toasts />
    </>
  );
}

const Backdrop = () => (
  <div aria-hidden="true">
    <div className="sky" />
    <div
      className="petal"
      style={{
        width: 190,
        height: 170,
        left: -70,
        bottom: 60,
        background: 'linear-gradient(140deg,#8fd6ff,#3b9bf0)',
        opacity: 0.28,
      }}
    />
    <div
      className="petal"
      style={{
        width: 150,
        height: 150,
        left: 40,
        bottom: -70,
        background: 'linear-gradient(140deg,#c9b8ff,#7a5cf0)',
        opacity: 0.24,
      }}
    />
    <div
      className="petal"
      style={{
        width: 220,
        height: 190,
        right: -90,
        top: 90,
        background: 'linear-gradient(140deg,#ffd3a8,#ff9a5c)',
        opacity: 0.2,
      }}
    />
    <div
      className="petal"
      style={{
        width: 170,
        height: 160,
        right: 30,
        bottom: -90,
        background: 'linear-gradient(140deg,#a8f0c6,#38b776)',
        opacity: 0.2,
      }}
    />
  </div>
);

/** The way from a system to a question that Copilot answers with it. The numbers say what comes next. */
const STEPS = [
  ['/systems', 'Systems'],
  ['/connections', 'Connections'],
  ['/plugins', 'Plugins'],
  ['/show', 'Show'],
] as const;

/** Where somebody sees what Purview found. */
const RECORDS = '/show?tab=compare';

/** Pages that had other names before. A link to one of them, such as in a mail, still works. */
function Moved() {
  const { pathname, search } = useLocation();
  const view = new URLSearchParams(search).get('view');
  const to =
    pathname === '/gateways' || view === 'gateways'
      ? '/systems?view=gateways'
      : pathname === '/paths'
        ? '/guide'
        : pathname === '/govern' || pathname === '/governance'
          ? view === 'rules'
            ? '/settings?view=rules'
            : view === 'activity'
              ? '/settings?view=history'
              : '/connections?view=decide'
          : RECORDS;
  return <Navigate to={to} replace />;
}

/** Follows a search of the audit log from any page. Null when there is nothing to tell about it. */
function useAuditNews(person: string): AuditSearch | null {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const audit = useAudit();
  const there = pathname === '/show' && new URLSearchParams(search).get('tab') !== 'ready';
  useEffect(() => resumeAudit(person), [person]);
  const ended = audit && !audit.seen && !there && audit.state !== 'running' ? audit : null;
  useEffect(() => {
    if (!ended) return;
    const more = { label: ended.state === 'done' ? 'Look at them' : 'Open it', go: () => void navigate(RECORDS) };
    if (ended.state === 'done') toast('ok', `Purview has ${count(ended.records.length, 'record')} for you.`, more);
    else toast('stop', "Your search in Purview didn't work.", more);
    // Once for each search, whatever page comes next.
  }, [ended?.started]);
  return audit?.seen === false ? audit : null;
}

/** A small sign in the menu while a search runs, and after it ended. */
const AuditSign = ({ of: { state } }: { of: AuditSearch }) =>
  state === 'running' ? (
    <span className="spin" role="img" aria-label="Searching Purview" />
  ) : state === 'done' ? (
    <span className="count ready" role="img" aria-label="Purview has answered">
      <Checkmark12Filled />
    </span>
  ) : (
    <span className="count failed" role="img" aria-label="The search didn't work">
      !
    </span>
  );

function Shell() {
  const { me, config } = useStudio();
  const { pathname } = useLocation();
  const { data } = useQuery('overview', api.overview, 20_000);
  const { shows } = useWorkspace();
  const waiting = waitingIn((data?.connections ?? []).filter((c) => c.state !== 'retired' && shows(c)));
  const [about, setAbout] = useState(false);
  const audit = useAuditNews(me.id);
  const { deployment, ready, soon } = useWiqd();
  useEffect(() => {
    const names: [string, string][] = [
      ['/workspaces', 'Workspaces'],
      ['/guide', 'Guide'],
      ['/settings', 'Settings'],
      ...STEPS.map(([to, name]): [string, string] => [to, name]),
      ['/connect', 'Connect'],
    ];
    const name = names.find(([to]) => pathname.startsWith(to))?.[1];
    document.title = name ? `${name} | Copilot Connector Studio` : 'Copilot Connector Studio';
  }, [pathname]);
  return (
    <div className="app">
      <header className="bar">
        <span className="brand">
          <Link to="/" aria-label="Copilot Connector Studio, Home">
            <img src="/favicon.svg" alt="" width={34} height={34} />
            <span aria-hidden="true">
              Copilot
              <br />
              Connector Studio
            </span>
          </Link>
          <Switcher />
        </span>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>
            Home
          </NavLink>
          <NavLink to="/workspaces">Workspaces</NavLink>
          <span className="nav-steps">
            {STEPS.map(([to, label], i) => (
              <Fragment key={to}>
                {i ? <ChevronRight12Regular aria-hidden="true" /> : null}
                <NavLink
                  to={to === '/show' && audit ? RECORDS : to}
                  // Connecting a system is the way from the first step to the second.
                  aria-current={to === '/connections' && pathname === '/connect' ? 'page' : undefined}
                >
                  <i aria-hidden="true">{i + 1}</i>
                  {label}
                  {to === '/connections' && waiting ? (
                    <span className="count" aria-label={`${waiting} need a decision`}>
                      {waiting}
                    </span>
                  ) : null}
                  {to === '/show' && audit ? <AuditSign of={audit} /> : null}
                </NavLink>
              </Fragment>
            ))}
          </span>
          <NavLink to="/guide">Guide</NavLink>
        </nav>
        <span className="end">
          {config.mode === 'sample' ? <span className="pill warn">Sample data</span> : null}
          <NavLink to="/settings" className="btn quiet icon gear" aria-label="Settings" title="Settings">
            <Settings20Regular />
            {deployment && (!ready || soon) ? <span className="dot" role="img" aria-label="Needs you" /> : null}
          </NavLink>
          <button
            type="button"
            className="avatar"
            aria-label={`${initials(me.name)}, about this app`}
            title={`${me.name}\n${me.upn}`}
            onClick={() => setAbout(true)}
          >
            {initials(me.name)}
          </button>
        </span>
      </header>
      <main style={{ display: 'grid', minHeight: 0 }}>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/systems" element={<Systems />} />
            <Route path="/systems/:id" element={<DemoPage />} />
            <Route path="/connect" element={<Connect />} />
            <Route path="/connections" element={<Connections />} />
            <Route path="/connections/:id" element={<ConnectionPage />} />
            <Route path="/plugins" element={<Plugins />} />
            <Route path="/plugins/:id" element={<PluginPage />} />
            <Route path="/show" element={<Show />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/workspaces" element={<Workspaces />} />
            {['/observe', '/secure', '/govern', '/governance', '/purview', '/paths', '/gateways'].map((old) => (
              <Route key={old} path={old} element={<Moved />} />
            ))}
            <Route
              path="*"
              element={<Empty title="There is nothing here" action={<Link to="/">Go to the start</Link>} />}
            />
          </Routes>
        </Suspense>
      </main>
      {about ? <About onClose={() => setAbout(false)} /> : null}
    </div>
  );
}
