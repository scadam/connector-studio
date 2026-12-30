import {
  Add20Regular,
  ArrowDownload20Regular,
  Box24Regular,
  CloudArrowUp20Regular,
  Delete20Regular,
  DesktopCheckmark20Regular,
  Open20Regular,
  PuzzlePiece24Regular,
  Share20Regular,
  Wand20Regular,
} from '@fluentui/react-icons';
import {
  ALL_PARTS,
  checkPlugin,
  type Connection,
  draftSkill,
  type Job,
  nameParts,
  needsUpdate,
  type Plugin,
  PluginInput,
  shorten,
  type Skill,
  slugify,
} from '@studio/core';
import { strToU8, zipSync } from 'fflate';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { WherePluginsWork } from '../components/parts.tsx';
import { isOpen, StartTip } from '../components/start-tip.tsx';
import { OnlyIn } from '../components/switcher.tsx';
import { toast } from '../components/toast.tsx';
import {
  Button,
  Dialog,
  Empty,
  Field,
  Loading,
  Menu,
  Name,
  Note,
  Paged,
  PathTile,
  Pill,
  Standing,
  Tabs,
} from '../components/ui.tsx';
import { api, type Etag, openFile, save as saveFile } from '../lib/api.ts';
import { ago, count } from '../lib/format.ts';
import { messageOf, reload, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { hold } from '../lib/version.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { CheckRow, GroupPicker } from './connect-steps.tsx';
import { TryPlugin } from './plugin-try.tsx';

const STATE = {
  draft: { label: 'Draft', tone: '' },
  packaged: { label: 'Packaged', tone: 'info' },
  deployed: { label: 'Deployed', tone: 'ok' },
  withdrawn: { label: 'Withdrawn', tone: '' },
} as const;

const PluginPill = ({ plugin }: { plugin: Plugin }) =>
  needsUpdate(plugin) ? (
    <Pill tone="warn">Update ready</Pill>
  ) : (
    <Pill tone={STATE[plugin.state].tone}>{STATE[plugin.state].label}</Pill>
  );

export function Plugins() {
  const { data, error } = useQuery('plugins', api.plugins, 20_000);
  const [where, setWhere] = useState(false);
  const navigate = useNavigate();
  const { now, shows } = useWorkspace();
  const mine = (data ?? []).filter(shows).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Plugins</h1>
        <span className="end">
          <Button icon={<Add20Regular />} onClick={() => void navigate('/plugins/new')}>
            New plugin
          </Button>
        </span>
        <p className="purpose muted">
          {now ? (
            <OnlyIn hidden={(data?.length ?? 0) - mine.length} one="plugin" />
          ) : (
            'A plugin is what your people switch on in Copilot. It holds connections, and skills that tell Copilot how to use them.'
          )}{' '}
          <button type="button" className="textual" onClick={() => setWhere(true)}>
            Works in {ALL_PARTS}
          </button>
        </p>
      </header>
      {error && !data ? (
        <Note tone="stop">{error.message}</Note>
      ) : !data ? (
        <Loading />
      ) : (
        <Paged
          label="Plugins"
          items={mine}
          height={158}
          minWidth={320}
          maxColumns={4}
          gap={16}
          keyOf={(p) => p.id}
          empty={
            <Empty
              icon={<PuzzlePiece24Regular />}
              title="No plugins yet"
              action={<Button onClick={() => void navigate('/plugins/new')}>Make the first one</Button>}
            >
              Pick approved connections and the Studio drafts the skill for you.
            </Empty>
          }
          render={(p) => (
            <Link to={`/plugins/${p.id}`} className="card tap connection-card">
              <span className="row">
                <span className="tile plain">
                  <Box24Regular />
                </span>
                <span className="grow">
                  <h2 className="clip">{p.name}</h2>
                  <span className="small muted">Version {p.version}</span>
                </span>
              </span>
              <span className="clip-2 card-text">{p.summary}</span>
              <span className="row card-foot">
                <PluginPill plugin={p} />
                <span className="small muted clip">
                  {count(p.skills.length, 'skill')} · {count(p.connections.length, 'connection')} · {ago(p.updatedAt)}
                </span>
              </span>
            </Link>
          )}
        />
      )}
      {where ? <WherePluginsWork onClose={() => setWhere(false)} /> : null}
    </div>
  );
}

type View = 'about' | 'connections' | 'skills' | 'deploy' | 'try';

const START: PluginInput = {
  name: '',
  summary: '',
  description: '',
  version: '1.0.0',
  publisher: { name: '', website: '', privacy: '', terms: '' },
  skills: [],
  connections: [],
  audience: { kind: 'me', groups: [] },
};

export function PluginPage() {
  const { id = 'new' } = useParams();
  const [params] = useSearchParams();
  const fresh = id === 'new';
  const query = useQuery(fresh ? null : `plugin-${id}`, () => api.plugin(id));
  const connections = useQuery('connections', api.connections);
  const plugins = useQuery('plugins', api.plugins);
  if (!fresh && query.error && !query.data) {
    return (
      <div className="screen">
        <span />
        <Empty title={query.error.message} action={<Link to="/plugins">See all plugins</Link>} />
      </div>
    );
  }
  if ((!fresh && !query.data) || !connections.data || (fresh && !plugins.data)) return <Loading />;
  const first = connections.data.find((c) => c.id === params.get('connection'));
  const like = plugins.data?.find((p) => p.publisher.name)?.publisher;
  const start: PluginInput = fresh
    ? {
        ...START,
        ...(like ? { publisher: like } : {}),
        ...(first
          ? {
              name: nameParts(first.displayName).system.slice(0, 30),
              summary: shorten(first.description, 80),
              connections: [first.id],
              skills: [draftSkill([first], slugify(first.displayName))],
              audience: first.audience,
            }
          : {}),
      }
    : PluginInput.parse(query.data);
  return <Editor key={id} plugin={query.data ?? null} start={start} connections={connections.data} />;
}

function Editor({
  plugin,
  start,
  connections,
}: {
  plugin: Etag<Plugin> | null;
  start: PluginInput;
  connections: Etag<Connection>[];
}) {
  const { me } = useStudio();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View | null) ?? (plugin?.state === 'deployed' ? 'deploy' : 'about');
  const [draft, setDraft] = useState(start);
  const [dirty, setDirty] = useState(!plugin);
  useEffect(() => (dirty ? hold() : undefined), [dirty]);
  const navigate = useNavigate();
  const change = (patch: Partial<PluginInput>) => {
    setDirty(true);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const members = useMemo(
    () => draft.connections.flatMap((id) => connections.find((c) => c.id === id) ?? []),
    [draft.connections, connections],
  );
  const checks = useMemo(() => checkPlugin(draft, members), [draft, members]);
  const build = me.rights.includes('build');

  const store = async (): Promise<Etag<Plugin>> => {
    if (plugin && !dirty) return plugin;
    const moved =
      plugin?.state === 'deployed' && draft.version === plugin.deployedVersion
        ? { version: nextVersion(draft.version) }
        : {};
    const input = PluginInput.parse({ ...draft, ...moved });
    const next = plugin
      ? await api.updatePlugin(plugin.id, { ...input, ...(plugin.etag ? { etag: plugin.etag } : {}) })
      : await api.createPlugin(input);
    setDirty(false);
    setDraft(PluginInput.parse(next));
    setQuery(`plugin-${next.id}`, next, 'plugins', 'overview');
    return next;
  };
  const [keep, keeping] = useAction(async () => {
    const next = await store();
    if (!plugin) void navigate(`/plugins/${next.id}?view=${view}`, { replace: true });
  }, 'Saved.');
  const [run, running] = useAction(async (action: 'package' | 'deploy' | 'withdraw') => {
    const next = await store();
    await api.runPlugin(next.id, action);
    reload('jobs');
    if (!plugin) void navigate(`/plugins/${next.id}?view=deploy`, { replace: true });
    else setParams({ view: 'deploy' }, { replace: true });
  });
  const go = (v: View) => setParams((p) => (p.set('view', v), p), { replace: true });
  const stops = checks.filter((c) => c.level === 'stop').length;

  return (
    <div className="screen">
      <header className="head">
        <div className="row">
          <span className="tile plain">
            <Box24Regular />
          </span>
          <h1 className="clip">{draft.name || 'New plugin'}</h1>
          {plugin ? <PluginPill plugin={plugin} /> : null}
        </div>
        <Tabs
          label="View"
          value={view}
          onChange={go}
          options={[
            { id: 'about', label: 'About' },
            { id: 'connections', label: 'Connections', count: draft.connections.length },
            { id: 'skills', label: 'Skills', count: draft.skills.length },
            { id: 'deploy', label: 'Check and deploy' },
            // Copilot has to know it first.
            ...(plugin?.titleId && plugin.state === 'deployed' ? [{ id: 'try' as const, label: 'Try it' }] : []),
          ]}
        />
        {build ? (
          <span className="end">
            {dirty ? (
              <Button kind="ghost" busy={keeping} onClick={() => void keep()}>
                Save
              </Button>
            ) : null}
            {view !== 'deploy' && view !== 'try' ? (
              <Button onClick={() => go('deploy')}>Check and deploy</Button>
            ) : null}
            {plugin ? <PluginMenu plugin={plugin} onWithdraw={() => void run('withdraw')} /> : null}
          </span>
        ) : null}
      </header>
      {view === 'about' ? <About draft={draft} change={change} /> : null}
      {view === 'connections' ? <Members draft={draft} change={change} connections={connections} /> : null}
      {view === 'skills' ? <Skills draft={draft} change={change} members={members} /> : null}
      {view === 'try' && plugin ? <TryPlugin plugin={plugin} /> : null}
      {view === 'deploy' ? (
        <Deploy
          plugin={plugin}
          checks={checks}
          stops={stops}
          busy={running}
          dirty={dirty}
          onRun={(a) => void run(a)}
          onFix={(id) =>
            go(id.startsWith('skill') || id === 'no-skill' ? 'skills' : id === 'publisher' ? 'about' : 'connections')
          }
        />
      ) : null}
    </div>
  );
}

const nextVersion = (v: string) => {
  const [a = '1', b = '0'] = v.split('.');
  return `${a}.${Number(b) + 1}.0`;
};

function PluginMenu({ plugin, onWithdraw }: { plugin: Etag<Plugin>; onWithdraw: () => void }) {
  const navigate = useNavigate();
  const portable = async () => {
    try {
      const files = await api.portable(plugin.id);
      const zip = zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
      saveFile(new Blob([zip as BlobPart], { type: 'application/zip' }), `${plugin.slug}-open-plugin.zip`);
    } catch (error) {
      toast('stop', messageOf(error));
    }
  };
  const [remove] = useAction(async () => {
    await api.deletePlugin(plugin.id);
    setQuery(`plugin-${plugin.id}`, undefined, 'plugins', 'overview');
    void navigate('/plugins');
  }, 'Deleted.');
  return (
    <Menu label="More actions">
      <button
        type="button"
        disabled={!plugin.package}
        onClick={() =>
          void openFile(`/plugins/${plugin.id}/zip`, `${plugin.slug}-${plugin.version}.zip`).catch((e) =>
            toast('stop', messageOf(e)),
          )
        }
      >
        <ArrowDownload20Regular /> Download the package
      </button>
      <button type="button" onClick={() => void portable()}>
        <Share20Regular /> Export for other AI tools
      </button>
      {plugin.state === 'deployed' ? (
        <button type="button" onClick={onWithdraw}>
          <Delete20Regular /> Withdraw from Microsoft 365
        </button>
      ) : (
        <button type="button" onClick={() => void remove()}>
          <Delete20Regular /> Delete
        </button>
      )}
    </Menu>
  );
}

function About({ draft, change }: { draft: PluginInput; change: (p: Partial<PluginInput>) => void }) {
  const p = draft.publisher;
  const setPublisher = (patch: Partial<typeof p>) => change({ publisher: { ...p, ...patch } });
  return (
    <div className="split even">
      <section className="card pad fill form">
        <h2>What people see</h2>
        <Field label="Name" hint={`${30 - draft.name.length} characters left`}>
          <input
            className="input"
            maxLength={30}
            value={draft.name}
            placeholder="For example: Employee desk"
            onChange={(e) => change({ name: e.target.value })}
          />
        </Field>
        <Field label="In one line" hint={`${80 - draft.summary.length} characters left`}>
          <input
            className="input"
            maxLength={80}
            value={draft.summary}
            placeholder="For example: leave, cases and customer briefs"
            onChange={(e) => change({ summary: e.target.value })}
          />
        </Field>
        <label className="field stretch">
          <span>More detail</span>
          <textarea
            className="input"
            maxLength={4000}
            value={draft.description}
            onChange={(e) => change({ description: e.target.value })}
          />
        </label>
      </section>
      <section className="card pad fill form">
        <h2>Who it's from and who it's for</h2>
        <div className="two">
          <Field label="Publisher">
            <input
              className="input"
              maxLength={32}
              value={p.name}
              placeholder="Your organization"
              onChange={(e) => setPublisher({ name: e.target.value })}
            />
          </Field>
          <Field label="Website">
            <input
              className="input"
              value={p.website}
              placeholder="https://www.contoso.com"
              onChange={(e) => setPublisher({ website: e.target.value.trim() })}
            />
          </Field>
          <Field label="Privacy statement">
            <input
              className="input"
              value={p.privacy}
              placeholder="https://…/privacy"
              onChange={(e) => setPublisher({ privacy: e.target.value.trim() })}
            />
          </Field>
          <Field label="Terms of use">
            <input
              className="input"
              value={p.terms}
              placeholder="https://…/terms"
              onChange={(e) => setPublisher({ terms: e.target.value.trim() })}
            />
          </Field>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <span className="row">
            <span className="legend grow">People who get it</span>
            {draft.audience.kind === 'groups' ? (
              <span className="small muted">Up to 200 people. Deploy again when a group changes.</span>
            ) : null}
          </span>
          <Tabs
            pick
            fit
            label="People who get it"
            value={draft.audience.kind}
            onChange={(kind) => change({ audience: { ...draft.audience, kind } })}
            options={[
              { id: 'me', label: 'Just me' },
              { id: 'groups', label: 'Groups' },
              { id: 'everyone', label: 'Everyone' },
            ]}
          />
        </div>
        {draft.audience.kind === 'groups' ? (
          <GroupPicker
            chosen={draft.audience.groups}
            onChange={(groups) => change({ audience: { kind: 'groups', groups } })}
          />
        ) : null}
      </section>
    </div>
  );
}

function Members({
  draft,
  change,
  connections,
}: {
  draft: PluginInput;
  change: (p: Partial<PluginInput>) => void;
  connections: Connection[];
}) {
  const usable = connections.filter((c) => c.state !== 'retired');
  const ready = (c: Connection) => c.state === 'live';
  const sorted = [...usable].sort(
    (a, b) => Number(ready(b)) - Number(ready(a)) || a.displayName.localeCompare(b.displayName),
  );
  const toggle = (id: string) =>
    change({
      connections: draft.connections.includes(id)
        ? draft.connections.filter((x) => x !== id)
        : [...draft.connections, id].slice(0, 10),
    });
  return (
    <section className="card pad fill" style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 14 }}>
      <p className="muted">Approved connections can be reused in any plugin without another approval.</p>
      <Paged
        label="Connections"
        items={sorted}
        height={64}
        minWidth={360}
        maxColumns={3}
        keyOf={(c) => c.id}
        empty={<Empty title="No connections yet" action={<Link to="/connect">Connect a system</Link>} />}
        render={(c) => (
          <button
            type="button"
            className="item"
            aria-pressed={draft.connections.includes(c.id)}
            onClick={() => toggle(c.id)}
          >
            <PathTile path={c.path} size="s" />
            <span className="grow">
              <b className="clip" style={{ display: 'block' }} title={c.displayName}>
                <Name of={c.displayName} />
              </b>
              <span className="small muted clip" style={{ display: 'block' }}>
                {c.description}
              </span>
            </span>
            <Standing connection={c} />
          </button>
        )}
      />
    </section>
  );
}

function Skills({
  draft,
  change,
  members,
}: {
  draft: PluginInput;
  change: (p: Partial<PluginInput>) => void;
  members: Connection[];
}) {
  const [at, setAt] = useState(0);
  const skill = draft.skills[at];
  const set = (patch: Partial<Skill>) =>
    change({ skills: draft.skills.map((s, i) => (i === at ? { ...s, ...patch } : s)) });
  const add = (s: Skill) => {
    let name = s.name;
    for (let n = 2; draft.skills.some((x) => x.name === name); n++) name = `${s.name}-${n}`;
    change({ skills: [...draft.skills, { ...s, name }] });
    setAt(draft.skills.length);
  };
  const words = skill ? skill.body.split(/\s+/).filter(Boolean).length : 0;
  return (
    <div className="skills">
      <section className="card pad fill skills-list">
        <Paged
          label="Skills"
          items={draft.skills.map((s, i) => ({ ...s, i }))}
          height={52}
          gap={8}
          keyOf={(s) => s.i}
          render={(s) => (
            <button type="button" className="item" aria-current={s.i === at} onClick={() => setAt(s.i)}>
              <span className="grow">
                <b className="clip" style={{ display: 'block' }}>
                  {s.name}
                </b>
                <span className="small muted clip" style={{ display: 'block' }}>
                  {s.description}
                </span>
              </span>
            </button>
          )}
          empty={<Empty title="No skills yet">A skill tells Copilot when and how to use your connections.</Empty>}
        />
        <div className="stack" style={{ gap: 8 }}>
          {members.length ? (
            <Button
              icon={<Wand20Regular />}
              onClick={() => add(draftSkill(members, slugify(draft.name || members[0]!.displayName)))}
            >
              Draft one from my connections
            </Button>
          ) : null}
          <Button
            kind="ghost"
            icon={<Add20Regular />}
            disabled={draft.skills.length >= 20}
            onClick={() => add({ name: 'new-skill', description: 'Use when the user asks to ', body: '' })}
          >
            Blank skill
          </Button>
        </div>
      </section>
      <section className="card pad fill form">
        {skill ? (
          <>
            <div className="row end-row">
              <Field label="Skill name">
                <input
                  className="input"
                  maxLength={64}
                  value={skill.name}
                  onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                />
              </Field>
              <Button
                kind="quiet"
                icon={<Delete20Regular />}
                onClick={() => (
                  change({ skills: draft.skills.filter((_, i) => i !== at) }),
                  setAt(Math.max(0, at - 1))
                )}
              >
                Remove
              </Button>
            </div>
            <Field label="When should Copilot use it?" hint='Start with "Use when the user asks to".'>
              <input
                className="input"
                maxLength={1024}
                value={skill.description}
                onChange={(e) => set({ description: e.target.value })}
              />
            </Field>
            <label className="field stretch">
              <span className="row">
                <span className="grow">Instructions</span>
                <span className="small muted" style={{ fontWeight: 400 }}>
                  {count(words, 'word')}
                </span>
              </span>
              <textarea
                className="input mono"
                value={skill.body}
                spellCheck={false}
                onChange={(e) => set({ body: e.target.value })}
              />
            </label>
          </>
        ) : (
          <Empty title="Choose or add a skill">Skills stay the same whichever path the connection takes.</Empty>
        )}
      </section>
    </div>
  );
}

function Deploy({
  plugin,
  checks,
  stops,
  busy,
  dirty,
  onRun,
  onFix,
}: {
  plugin: Etag<Plugin> | null;
  checks: ReturnType<typeof checkPlugin>;
  stops: number;
  busy: boolean;
  dirty: boolean;
  onRun: (a: 'package' | 'deploy') => void;
  onFix: (id: string) => void;
}) {
  const jobs = useQuery('jobs', api.jobs, 3000);
  const overview = useQuery('overview', api.overview, 15_000);
  const job = plugin ? jobs.data?.find((j) => j.subjectId === plugin.id) : undefined;
  const working = job?.state === 'queued' || job?.state === 'running';
  const pc = overview.data?.helper;
  const online = isOpen(pc);
  useEffect(() => {
    if (plugin && job?.finishedAt) reload(`plugin-${plugin.id}`, 'plugins');
  }, [job?.finishedAt, plugin?.id]);
  return (
    <div className="split even">
      <section
        className="card pad fill"
        style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr) auto', gap: 12 }}
      >
        <h2>
          {stops
            ? `${count(stops, 'thing')} to fix first`
            : checks.some((c) => c.level === 'warn')
              ? 'Ready, with something to look at'
              : 'Ready to go'}
        </h2>
        <Paged
          label="Checks"
          items={checks}
          height={52}
          gap={8}
          keyOf={(c) => c.id}
          render={(c) => <CheckRow check={c} {...(c.level === 'ok' ? {} : { onFix: () => onFix(c.id) })} />}
        />
        <div className="row">
          <Button
            size="big"
            busy={busy || working}
            disabled={stops > 0}
            icon={<CloudArrowUp20Regular />}
            onClick={() => onRun('deploy')}
          >
            {plugin?.state === 'deployed' ? 'Deploy the update' : 'Deploy to Microsoft 365'}
          </Button>
          <Button kind="ghost" size="big" disabled={stops > 0 || working} onClick={() => onRun('package')}>
            Package only
          </Button>
          {dirty ? <span className="small muted">Saves first</span> : null}
        </div>
      </section>
      <section className="glass pad fill pipeline">
        <div className="row">
          <h2 className="grow">Deployment</h2>
          <Pill tone={online ? 'ok' : 'warn'}>
            {online ? (
              <>
                <DesktopCheckmark20Regular style={{ width: 14, height: 14 }} /> Ready on {pc?.machine}
              </>
            ) : (
              'Start-Studio is closed'
            )}
          </Pill>
        </div>
        {!online ? (
          <Note tone="warn">
            The upload needs the Start-Studio window on your PC. <StartTip />
          </Note>
        ) : (
          <p className="small muted">
            The Start-Studio window on {pc?.machine} does the upload, with the sign-in of {pc?.name} and WIQD,
            Microsoft's tool for plugins.
          </p>
        )}
        {job ? (
          <Pipeline job={job} />
        ) : (
          <Empty title="Nothing has run yet">
            WIQD creates the project, adds your skills and connections, validates the package, deploys it and shares it.
          </Empty>
        )}
        {plugin?.state === 'deployed' && !working ? (
          <div className="people-do">
            <h3>What people do now</h3>
            <ol className="how">
              <li>
                <b>Open</b>
                <small>Copilot, then Plugins</small>
              </li>
              <li>
                <b>Switch on</b>
                <small className="clip" title={plugin.name}>
                  {plugin.name}
                </small>
              </li>
              <li>
                <b>Connect</b>
                <small>once, as themselves</small>
              </li>
              <li>
                <b>Ask</b>
                <small>in plain words</small>
              </li>
            </ol>
            <div className="row">
              <Link className="btn" to="?view=try">
                Try it here
              </Link>
              <a
                className="btn ghost"
                href={plugin.shareLink || 'https://m365.cloud.microsoft/cowork'}
                target="_blank"
                rel="noreferrer"
              >
                <Open20Regular /> Open Copilot
              </a>
              <span className="small muted">
                Needs a Copilot license. Cowork, Autopilot and Code also need usage-based billing.
              </span>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

export function Pipeline({ job }: { job: Job }) {
  const waiting = job.state === 'queued';
  const [open, setOpen] = useState<string | null>(null);
  const detail = job.steps.find((s) => s.id === open);
  return (
    <div className="pipe">
      <p className="small muted">
        {waiting
          ? 'Waiting for the Start-Studio window'
          : job.state === 'running'
            ? `Running for ${job.runner}`
            : `${job.state === 'succeeded' ? 'Finished' : 'Stopped'} ${ago(job.finishedAt)}`}
      </p>
      {job.steps.length ? (
        <Paged
          label="Steps"
          items={job.steps}
          height={40}
          gap={0}
          keyOf={(s) => s.id}
          show={job.steps.find((s) => s.state === 'running' || s.state === 'failed')?.id ?? null}
          render={(s) => (
            <button type="button" className={`pipe-step ${s.state}`} onClick={() => setOpen(s.id)}>
              <i>{s.state === 'running' ? <span className="spin" /> : null}</i>
              <span className="grow clip">{s.title}</span>
              <small className="muted clip">{s.state === 'failed' ? 'See why' : s.detail}</small>
            </button>
          )}
        />
      ) : (
        <Loading label={waiting ? 'In the queue' : 'Starting'} />
      )}
      {job.state === 'failed' && job.error ? <Note tone="stop">{job.error}</Note> : null}
      {detail ? (
        <Dialog wide title={detail.title} onClose={() => setOpen(null)}>
          {detail.command ? <pre className="code short">{detail.command}</pre> : null}
          <p>{detail.detail || 'No further detail.'}</p>
        </Dialog>
      ) : null}
    </div>
  );
}
