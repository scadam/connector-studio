import { ArrowUpload20Regular, Checkmark20Regular } from '@fluentui/react-icons';
import {
  ConnectionInput,
  type ImportedServer,
  type ImportResult,
  PluginInput,
  readImport,
  slugify,
} from '@studio/core';
import { strFromU8, unzipSync } from 'fflate';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from '../components/toast.tsx';
import { Button, Dialog, Note, Paged, Pill, type Tone } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { count } from '../lib/format.ts';
import { messageOf, reload } from '../lib/query.ts';

const VERDICT: Record<ImportedServer['verdict'], { label: string; tone: Tone }> = {
  ready: { label: 'Ready', tone: 'ok' },
  attention: { label: 'Needs a look', tone: 'warn' },
  unsupported: { label: "Can't connect", tone: 'stop' },
};

const MAX_FILE = 8_000_000;

async function readFiles(list: FileList): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const file of list) {
    if (file.size > MAX_FILE) throw new Error(`${file.name} is larger than 8 MB.`);
    if (/\.zip$/i.test(file.name)) {
      const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (f) => /(\.json|\.csv|skill\.md)$/i.test(f.name) && f.originalSize < 1_000_000,
      });
      for (const [name, data] of Object.entries(entries).slice(0, 500)) files[name] = strFromU8(data);
    } else {
      files[file.webkitRelativePath || file.name] = await file.text();
    }
  }
  return files;
}

/** Brings in what people already have, sorted by what each item needs. Keys are dropped on the way in. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [result, setResult] = useState<ImportResult | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [progress, setProgress] = useState(-1);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const take = async (list: FileList | null) => {
    if (!list?.length) return;
    try {
      const read = readImport(await readFiles(list));
      setResult(read);
      setChosen(new Set(read.servers.flatMap((s, i) => (s.verdict === 'ready' ? [i] : []))));
    } catch (error) {
      toast('stop', messageOf(error));
    }
  };

  const bring = async () => {
    if (!result) return;
    const servers = [...chosen].map((i) => result.servers[i]!);
    const known = (await api.gateways().catch(() => [])).some((g) => g.registered);
    let done = 0;
    let failed = 0;
    for (const s of servers) {
      setProgress(done++);
      try {
        const found = s.verdict === 'ready' ? await api.discover(s.url) : null;
        const system = { kind: 'mcp', url: s.url, source: 'import', reachable: 'internet' as const };
        await api.createConnection(
          ConnectionInput.parse({
            displayName: s.name.slice(0, 60).padEnd(3, '.'),
            description: s.description,
            system: found?.server
              ? { ...system, serverName: found.server.name, protocolVersion: found.server.protocolVersion }
              : system,
            path: found?.signIn.kind === 'none' ? 'direct' : known ? 'registered' : 'gateway',
            signIn: found?.signIn ?? {},
            tools: found?.tools ?? [],
          }),
        );
      } catch {
        failed++;
      }
    }
    if (result.skills.length) {
      const name = slugify(result.source.replace(/\.\w+$/, ''), 30).replace(/-/g, ' ');
      await api
        .createPlugin(
          PluginInput.parse({
            name: name[0]!.toUpperCase() + name.slice(1),
            summary: `Imported from ${result.source}`.slice(0, 80),
            skills: result.skills.slice(0, 20).map((s) => ({ ...s, description: s.description.padEnd(20, ' .') })),
          }),
        )
        .catch(() => failed++);
    }
    reload('overview', 'connections', 'plugins');
    toast(
      failed ? 'info' : 'ok',
      failed
        ? `${failed} could not be imported. The rest are drafts.`
        : 'Imported as drafts. Finish each one when you are ready.',
    );
    onClose();
    void navigate('/connections');
  };

  return (
    <Dialog
      wide
      title={result ? `Found in ${result.source}` : 'Import a list'}
      onClose={onClose}
      foot={
        result ? (
          <>
            <Button kind="quiet" onClick={() => setResult(null)}>
              Choose another file
            </Button>
            <span className="end">
              <Button
                busy={progress >= 0}
                disabled={!chosen.size && !result.skills.length}
                onClick={() => void bring()}
              >
                {progress >= 0
                  ? `Importing ${progress + 1} of ${chosen.size}`
                  : `Import ${count(chosen.size + result.skills.length, 'item')}`}
              </Button>
            </span>
          </>
        ) : undefined
      }
    >
      {!result ? (
        <>
          <button
            type="button"
            className={`drop ${over ? 'over' : ''}`}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void take(e.dataTransfer.files);
            }}
          >
            <ArrowUpload20Regular style={{ width: 32, height: 32 }} />
            <b>Drop a file here, or choose one</b>
            <span className="muted">
              Editor MCP settings, a plugin made for another AI tool (ZIP), a marketplace list, or a CSV
            </span>
          </button>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept=".json,.csv,.zip,.md"
            onChange={(e) => void take(e.target.files)}
          />
          <Note>Keys and tokens in a file are recognized and dropped. They never leave this page.</Note>
        </>
      ) : (
        <>
          {result.secretsDropped ? (
            <Note tone="warn">
              This file held at least one key. The Studio dropped it. Replace that key, because files like this get
              shared.
            </Note>
          ) : null}
          {result.problems.map((p) => (
            <Note key={p} tone="stop">
              {p}
            </Note>
          ))}
          {result.servers.length ? (
            <div style={{ height: 300, display: 'grid' }}>
              <Paged
                label="Servers found"
                items={result.servers.map((s, i) => ({ ...s, i }))}
                height={56}
                keyOf={(s) => s.i}
                render={(s) => {
                  const on = chosen.has(s.i);
                  const allowed = s.verdict !== 'unsupported';
                  return (
                    <button
                      type="button"
                      className="item"
                      aria-pressed={on}
                      disabled={!allowed}
                      onClick={() =>
                        setChosen((c) => (c.has(s.i) ? new Set([...c].filter((x) => x !== s.i)) : new Set([...c, s.i])))
                      }
                    >
                      <span className={`tick ${on ? 'on' : ''}`}>{on ? <Checkmark20Regular /> : null}</span>
                      <span className="grow">
                        <b className="clip" style={{ display: 'block' }}>
                          {s.name}
                        </b>
                        <span className="small muted clip" style={{ display: 'block' }}>
                          {s.reason}
                        </span>
                      </span>
                      <Pill tone={VERDICT[s.verdict].tone}>{VERDICT[s.verdict].label}</Pill>
                    </button>
                  );
                }}
              />
            </div>
          ) : null}
          {result.skills.length ? (
            <Note tone="ok">{count(result.skills.length, 'skill')} will become a draft plugin.</Note>
          ) : null}
          {result.references.length ? (
            <Note>
              This list points to {count(result.references.length, 'plugin')} stored elsewhere. Download each plugin and
              import its ZIP.
            </Note>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
