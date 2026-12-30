import { Add20Regular, Checkmark12Filled } from '@fluentui/react-icons';
import { openDecisions } from '@studio/core';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { About } from './components/about.tsx';
import { Switcher } from './components/switcher.tsx';
import { toast, Toasts } from './components/toast.tsx';
import { Button, Empty, Loading } from './components/ui.tsx';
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
import { Govern } from './pages/governance.tsx';
import { Home } from './pages/home.tsx';
import { Paths } from './pages/paths.tsx';
import { PluginPage, Plugins } from './pages/plugins.tsx';
import { Observe, Secure } from './pages/purview.tsx';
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

/** First what somebody builds, then what they show others about it. */
const NAV = [
  ['/', 'Home'],
  ['/paths', 'Choose'],
  ['/systems', 'Systems'],
  ['/connections', 'Connections'],
  ['/plugins', 'Plugins'],
  ['/show', 'Show'],
  ['/observe', 'Observe'],
  ['/secure', 'Secure'],
  ['/govern', 'Govern'],
] as const;

/** Where the audit log is. */
const AUDIT = '/observe?view=audit';

/** Pages that had other names before. A link to one of them, such as in a mail, still works. */
function Moved() {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const view = params.get('view');
  if (!view && !params.has('id')) params.set('view', 'connections');
  const to = pathname === '/governance' ? '/govern' : view === 'checks' || view === 'features' ? '/secure' : '/observe';
  return <Navigate to={`${to}?${params}`} replace />;
}

/** Follows a search of the audit log from any page. Null when there is nothing to tell about it. */
function useAuditNews(person: string): AuditSearch | null {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const audit = useAudit();
  const there = pathname === '/observe' && new URLSearchParams(search).get('view') === 'audit';
  useEffect(() => resumeAudit(person), [person]);
  const ended = audit && !audit.seen && !there && audit.state !== 'running' ? audit : null;
  useEffect(() => {
    if (!ended) return;
    const more = { label: ended.state === 'done' ? 'Look at them' : 'Open it', go: () => void navigate(AUDIT) };
    if (ended.state === 'done')
      toast('ok', `The audit log has ${count(ended.records.length, 'record')} for you.`, more);
    else toast('stop', "Your search of the audit log didn't work.", more);
    // Once for each search, whatever page comes next.
  }, [ended?.started]);
  return audit?.seen === false ? audit : null;
}

/** A small sign in the menu while a search runs, and after it ended. */
const AuditSign = ({ of: { state } }: { of: AuditSearch }) =>
  state === 'running' ? (
    <span className="spin" role="img" aria-label="Searching the audit log" />
  ) : state === 'done' ? (
    <span className="count ready" role="img" aria-label="The audit log is ready">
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
  const navigate = useNavigate();
  const { data } = useQuery('overview', api.overview, 20_000);
  const { now, shows } = useWorkspace();
  const all = (data?.connections ?? []).filter((c) => c.state !== 'retired' && shows(c));
  const waiting = all.reduce((n, c) => n + (c.review.state === 'waiting' ? 1 : 0) + openDecisions(c), 0);
  const [about, setAbout] = useState(false);
  const audit = useAuditNews(me.id);
  /** These have their own way to connect a system. */
  const hasOwn = ['/connect', '/connections'].includes(pathname) || (pathname === '/' && !now);
  useEffect(() => {
    const name =
      pathname === '/workspaces'
        ? 'Workspaces'
        : (NAV.findLast(([to]) => to === '/' || pathname.startsWith(to))?.[1] ?? 'Home');
    document.title = pathname === '/' ? 'Copilot Connector Studio' : `${name} | Copilot Connector Studio`;
  }, [pathname]);
  return (
    <div className="app">
      <header className="bar">
        <span className="brand">
          <Link to="/" aria-label="Copilot Connector Studio, Home">
            <img src="/favicon.svg" alt="" width={34} height={34} />
          </Link>
          <Switcher />
        </span>
        <nav className="nav" aria-label="Main">
          {NAV.map(([to, label]) => (
            <NavLink
              key={to}
              to={to === '/observe' && audit ? AUDIT : to}
              end={to === '/'}
              className={to === '/show' ? 'next-group' : undefined}
              aria-current={to === '/connections' && pathname === '/connect' ? 'page' : undefined}
            >
              {label}
              {to === '/govern' && waiting ? (
                <span className="count" aria-label={`${waiting} need a decision`}>
                  {waiting}
                </span>
              ) : null}
              {to === '/observe' && audit ? <AuditSign of={audit} /> : null}
            </NavLink>
          ))}
        </nav>
        <span className="end">
          {config.mode === 'sample' ? <span className="pill warn">Sample data</span> : null}
          {!hasOwn && me.rights.includes('build') ? (
            <Button size="compact" icon={<Add20Regular />} onClick={() => void navigate('/connect')}>
              Connect
            </Button>
          ) : null}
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
            <Route path="/observe" element={<Observe />} />
            <Route path="/secure" element={<Secure />} />
            <Route path="/govern" element={<Govern />} />
            <Route path="/governance" element={<Moved />} />
            <Route path="/purview" element={<Moved />} />
            <Route path="/paths" element={<Paths />} />
            <Route path="/workspaces" element={<Workspaces />} />
            <Route path="/gateways" element={<Navigate to="/paths?view=gateways" replace />} />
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
