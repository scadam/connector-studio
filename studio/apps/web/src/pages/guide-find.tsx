import { Add20Regular, ArrowReset20Regular, Checkmark16Filled } from '@fluentui/react-icons';
import { betweenOf, nameParts, numberOf, type Ranked, rankOptions, sayFit, type Wish, WISHES } from '@studio/core';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Mark } from '../components/controls.tsx';
import { Button, Paged, PathTile, StatusPill } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { aboutOption, bestOf, pluginOf, startOf } from '../lib/examples.ts';
import { useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';

const ABOUT: Record<Wish['about'], string> = {
  fit: 'What you have',
  observe: 'What you want to see',
  secure: 'What you want to protect',
  govern: 'What you want to decide',
};

/** Somebody says what matters to them, and the way that fits best comes first. The address keeps it, to share it. */
export function Find() {
  const [params, setParams] = useSearchParams();
  const wanted = (params.get('want') ?? '').split(',').filter((id) => WISHES.some((w) => w.id === id));
  const [picked, setPicked] = useState('');
  const ranked = rankOptions(wanted);
  const at = ranked.find((r) => r.option.id === picked) ?? ranked[0]!;
  const set = (ids: string[]) => {
    setPicked('');
    setParams(ids.length ? { want: ids.join(',') } : {}, { replace: true });
  };
  const toggle = (id: string) => set(wanted.includes(id) ? wanted.filter((w) => w !== id) : [...wanted, id]);
  return (
    <div className="wishes fill">
      <section className="card pad fill wish-list" aria-label="What matters to you?">
        <div className="row">
          <h2 className="grow">What matters to you?</h2>
          {wanted.length ? (
            <Button kind="quiet" size="compact" icon={<ArrowReset20Regular />} onClick={() => set([])}>
              Start again
            </Button>
          ) : null}
        </div>
        {(Object.keys(ABOUT) as Wish['about'][]).map((about) => (
          <div key={about} role="group" aria-label={ABOUT[about]} className="wish-group">
            <h3>{ABOUT[about]}</h3>
            <div>
              {WISHES.filter((w) => w.about === about).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className="wish"
                  aria-pressed={wanted.includes(w.id)}
                  onClick={() => toggle(w.id)}
                >
                  <i>{wanted.includes(w.id) ? <Checkmark16Filled /> : null}</i>
                  {w.title}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <div className="wish-answer fill">
        <Best key={at.option.id} of={at} first={at === ranked[0]} />
        <section className="card fill wish-others" aria-label="All ways, the best one first">
          <Paged
            label="Ways"
            items={ranked}
            height={40}
            gap={0}
            keyOf={(r) => r.option.id}
            render={(r) => (
              <button
                type="button"
                className={`wish-row ${r.possible ? '' : 'not'}`}
                aria-current={r === at}
                onClick={() => setPicked(r.option.id)}
              >
                <PathTile path={r.option.path} size="xs" />
                <b className="grow clip">{r.option.title}</b>
                {r.fits.map(({ wish, fit }) => (
                  <span key={wish.id} title={sayFit(wish, fit)}>
                    <Mark control={{ has: fit }} />
                  </span>
                ))}
              </button>
            )}
          />
        </section>
      </div>
    </div>
  );
}

/** The way that somebody looks at, and how it does with each wish. */
function Best({ of: { option, fits, possible }, first }: { of: Ranked; first: boolean }) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const { shows } = useWorkspace();
  const { connections: all = [], plugins = [] } = useQuery('overview', api.overview).data ?? {};
  const example = bestOf(option, all.filter(shows), plugins) ?? bestOf(option, all, plugins);
  const plugin = example?.state === 'live' ? pluginOf(example, plugins) : undefined;
  const { takes, cost, status, line } = aboutOption(option);
  const yes = fits.filter((f) => f.fit === 'yes').length;
  const said = !fits.length
    ? 'The simplest way. Choose what matters, and the best one comes first.'
    : yes === fits.length
      ? `${first ? 'Fits best' : 'Fits'}: ${fits.length === 1 ? 'your wish' : `all ${fits.length} wishes`}`
      : possible
        ? `${first ? 'Comes closest' : 'Fits'}: ${yes} of ${fits.length}, and the rest in part`
        : `${first ? 'Nothing fits them all. This comes closest' : 'Fits'}: ${yes} of ${fits.length}`;
  return (
    <section className={`card pad fits-best ${option.path}`} aria-live="polite">
      <div className="row">
        <PathTile path={option.path} />
        <span className="grow">
          <small className="best-said">{said}</small>
          <h2>{option.title}</h2>
          <small className="muted">
            Path {numberOf(option.path)}: {betweenOf(option.path, option.method).title}
          </small>
        </span>
        <StatusPill status={status} />
      </div>
      {fits.length ? (
        <ul className={`best-fits ${fits.length > 8 ? 'many' : ''}`}>
          {fits.map(({ wish, fit }) => (
            <li key={wish.id} className={fit}>
              <Mark control={{ has: fit }} />
              <span className="clip">{sayFit(wish, fit)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>{line}</p>
      )}
      <dl className="control-proof small">
        <div>
          <dt>You set up</dt>
          <dd className="clip-2">{takes}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd className="clip-2">{cost}</dd>
        </div>
      </dl>
      <div className="foot">
        <Link className="small" to={`?topic=options&id=${option.id}`}>
          Everything about it
        </Link>
        {plugin ? (
          <Link className="small clip" to={`/show?${new URLSearchParams({ with: plugin.name })}`}>
            See it work: {nameParts(example!.displayName).system}
          </Link>
        ) : example ? (
          <Link className="small clip" to={`/connections/${example.id}`}>
            Look at it: {nameParts(example.displayName).system}
          </Link>
        ) : null}
        {me.rights.includes('build') ? (
          <span className="end">
            <Button size="compact" icon={<Add20Regular />} onClick={() => void navigate(startOf(option))}>
              Connect
            </Button>
          </span>
        ) : null}
      </div>
    </section>
  );
}
