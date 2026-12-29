import { icon } from './icons.js';

const root = document.getElementById('root');

// The start file puts a secret in the address. It proves that requests come from this page.
const secret = location.hash.slice(1) || sessionStorage.getItem('secret') || '';
sessionStorage.setItem('secret', secret);
history.replaceState(null, '', location.pathname);

/**
 * Monthly list prices in USD for East US 2, December 2026, rounded. Joined networks pay only for the data they move, and
 * the first million calls through API Management are free.
 */
const PRICE = { base: 60, privateSystem: 30, extended: 0, managed: 0, apiManagement: 0 };
/** Says how to get what the option for a private gateway needs. */
const MODULE_GUIDE = 'https://github.com/scadam/connector-studio/blob/main/vendor/README.md';
/** What each option is called on the resource group. */
const OPTIONS = { privateSystem: 'private', extended: 'extended', managed: 'managed', apiManagement: 'apim' };
const STAGES = [
  ['prepare', 'Get ready'],
  ['sign-in', 'Sign in'],
  ['choose', 'Choose'],
  ['build', 'Build'],
];
const TONES = {
  services: 'plain',
  apps: 'plain',
  network: 'private',
  logs: 'plain',
  data: 'direct',
  registry: 'direct',
  hosting: 'direct',
  'private-hosting': 'private',
  extension: 'extended',
  gateway: 'gateway',
  apim: 'gateway',
  remove: 'gateway',
  studio: 'gateway',
  system: 'managed',
  running: 'managed',
  examples: 'managed',
  plugin: 'managed',
  plugins: 'managed',
  azure: 'direct',
};

let view = null;
let drawn = '';
let dialog = '';
/** What a person has typed but not yet sent. */
const typed = {};

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'disabled' || key === 'selected') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(9).filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

const tile = (name, tone = TONES[name], size = '') =>
  h('span', { class: `tile ${tone} ${size}` }, icon(name, size === 's' ? 18 : 22));
const spin = () => h('span', { class: 'spin', role: 'img', 'aria-label': 'Working' });
const yes = (text) => h('span', { class: 'yes' }, icon('check', 18), text);

function button(label, onclick, { kind = '', name = '', busy = false, disabled = false, id = '' } = {}) {
  const mark = busy ? spin() : name ? icon(name) : null;
  return h(
    'button',
    { type: 'button', class: `btn ${kind}`, onclick, disabled: disabled || busy, id: id || `b-${label}` },
    mark,
    label,
  );
}

async function request(method, path, body) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { 'x-setup-secret': secret, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error((await response.json()).message);
  return response.json();
}

async function send(action, body = {}) {
  dialog = '';
  try {
    show(await request('POST', action, body));
  } catch (error) {
    lost(error);
  }
}

// ---- Left: where you are ----------------------------------------------------------------------------------------------

const point = (name, tone, title, text) =>
  h('li', {}, tile(name, tone, 's'), h('span', {}, h('b', {}, title), ' ', h('span', { class: 'muted' }, text)));

const heading = (text, emphasis) => h('h1', {}, `${text} `, h('em', {}, emphasis));

/** The part after # tells the Studio which account to sign in with. It never leaves the browser. */
const studioLink = (path = '/') =>
  `${view.studioUrl}${path}${view.azure ? `#as=${encodeURIComponent(view.azure.upn)}` : ''}`;

function story() {
  const { stage } = view;
  if (stage === 'build' || stage === 'remove') {
    const failed = view.error && !view.busy;
    const title = failed
      ? heading('One thing needs your', 'attention')
      : stage === 'build'
        ? heading('Building your', 'Studio')
        : heading('Removing your', 'Studio');
    return [
      title,
      ring(),
      h('p', { class: 'lead', id: 'now', 'aria-live': 'polite' }, failed ? 'What is finished stays finished.' : ''),
    ];
  }
  if (stage === 'ready') {
    return [
      heading('Your Studio is', 'ready'),
      h(
        'p',
        { class: 'lead' },
        view.choice.standard
          ? 'Everything runs in your tenant, and the standard demo is live. More demos are one click away.'
          : 'Everything runs in your tenant. Create your first demo there, with one click.',
      ),
      h(
        'p',
        {},
        button('Open the Studio', () => send('open'), { kind: 'big', name: 'open' }),
      ),
      h(
        'a',
        { class: 'address small', href: studioLink(), target: '_blank', rel: 'noreferrer' },
        view.studioUrl.replace('https://', ''),
      ),
    ];
  }
  return [
    heading('Set up your', 'Studio'),
    h(
      'p',
      { class: 'lead' },
      'Press a few buttons. Everything appears in your demo tenant, with a standard demo and six more that take one click each.',
    ),
    h(
      'ul',
      { class: 'points' },
      point('examples', 'direct', 'Demos that work right away.', 'Each with a story, its systems and what to ask.'),
      point('gateway', 'gateway', 'Your own gateway.', 'Tools are approved, limited and checked.'),
      point('remove', 'private', 'Easy to undo.', 'One button removes everything again.'),
    ),
    look(),
  ];
}

/** A way in for people who first want to see what they would get. */
function look() {
  const { busy, url } = view.sample;
  return h(
    'div',
    { class: 'look' },
    button('Look around first', () => send('look-around'), { kind: 'ghost', name: 'open', busy }),
    h(
      'span',
      { class: 'small muted' },
      busy
        ? 'Getting it ready. The first time can take five minutes.'
        : url
          ? [
              'It is open at ',
              h('a', { href: url, target: '_blank', rel: 'noreferrer' }, url.replace('http://', '')),
              '.',
            ]
          : 'With made-up data, on this PC only. Nobody signs in and nothing is created.',
    ),
  );
}

function ring() {
  const length = 2 * Math.PI * 52;
  const holder = h('div', { class: 'ring', role: 'progressbar', 'aria-label': 'Progress', id: 'ring' });
  holder.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true">
    <defs><linearGradient id="arc"><stop offset="0" stop-color="#38b6ff"/><stop offset="1" stop-color="#5b3fd1"/></linearGradient></defs>
    <circle cx="60" cy="60" r="52"/><circle class="arc" cx="60" cy="60" r="52" stroke-dasharray="${length}" stroke-dashoffset="${length}"/>
  </svg>`;
  holder.append(h('div', {}, h('b', { id: 'count' }), h('span', { class: 'small muted', id: 'clock' })));
  return holder;
}

// ---- Right: the one thing to do now ---------------------------------------------------------------------------------------

function stages() {
  const at = STAGES.findIndex(([id]) => id === view.stage);
  return h(
    'ol',
    { class: 'stages', 'aria-label': 'Steps' },
    STAGES.map(([, title], i) =>
      h(
        'li',
        { class: i < at ? 'done' : '', 'aria-current': i === at && 'step' },
        h('i', {}, i < at ? icon('check', 13) : String(i + 1)),
        title,
      ),
    ),
  );
}

const line = (name, tone, title, text, ...end) =>
  h(
    'div',
    { class: 'line' },
    tile(name, tone),
    h('span', { class: 'grow' }, h('b', {}, title), h('span', { class: 'small muted' }, text)),
    h('span', { class: 'end' }, ...end),
  );

function prepare() {
  const { pc, wiqd, busy } = view;
  if (!pc.checked)
    return { main: h('div', { class: 'empty' }, spin(), h('p', { class: 'muted' }, 'Looking at this PC')), foot: [] };
  const missing = !pc.az || (!pc.wiqd && !wiqd.skipped);
  const state = (version, needed = true) =>
    version ? yes(version) : h('span', { class: `pill ${needed ? 'warn' : ''}` }, 'Not installed');
  return {
    main: h(
      'div',
      { class: 'step' },
      h('h2', {}, 'Two tools on this PC'),
      line('hosting', 'direct', 'Azure CLI', 'Creates everything in Azure.', state(pc.az)),
      line(
        'plugin',
        'managed',
        'WIQD',
        "Microsoft's tool for packaging and deploying plugins.",
        state(pc.wiqd, !wiqd.skipped),
      ),
      line(
        'pc',
        'plain',
        'WIQD license',
        h(
          'span',
          {},
          'Read the ',
          h('a', { href: 'https://aka.ms/wiqd/eula', target: '_blank', rel: 'noreferrer' }, 'terms'),
          ' before you agree.',
        ),
        pc.terms
          ? yes('Agreed')
          : button('I agree', () => send('terms'), {
              kind: 'ghost',
              busy: busy === 'terms',
              disabled: !pc.wiqd || Boolean(busy),
            }),
      ),
    ),
    foot: [
      pc.wiqd && pc.terms
        ? null
        : button('Go on without WIQD', () => send('skip'), { kind: 'quiet', disabled: !pc.az || Boolean(busy) }),
      missing
        ? button("Install what's missing", () => send('install'), { busy: busy === 'install', disabled: Boolean(busy) })
        : null,
    ],
  };
}

function signIn() {
  const { azure, administrator, wiqd, busy } = view;
  const tenant = h('input', {
    class: 'input',
    id: 'tenant',
    'aria-label': 'Your demo tenant',
    placeholder: 'contoso.onmicrosoft.com',
    value: typed.tenant ?? view.choice.tenant,
    oninput: (e) => (typed.tenant = e.target.value),
    onkeydown: (e) => e.key === 'Enter' && send('sign-in', { tenant: e.target.value }),
  });
  return {
    main: h(
      'div',
      { class: 'step' },
      h('h2', {}, 'Sign in to your demo tenant'),
      line(
        'hosting',
        'direct',
        'Azure and Microsoft Entra',
        azure ? azure.upn : 'Which tenant?',
        azure
          ? [
              administrator === false
                ? h('span', { class: 'pill stop' }, 'Not a Global Administrator')
                : yes('Signed in'),
              button('Change', () => send('sign-out'), { kind: 'quiet compact', disabled: Boolean(busy) }),
            ]
          : [
              tenant,
              button('Sign in', () => send('sign-in', { tenant: tenant.value }), {
                busy: busy === 'azure',
                disabled: Boolean(busy),
                id: 'b-azure',
              }),
            ],
      ),
      wiqd.skipped
        ? null
        : line(
            'plugin',
            'managed',
            'Microsoft 365, for WIQD',
            wiqd.account || (busy === 'wiqd' ? 'Finish in the window that opened.' : 'Use the same account.'),
            wiqd.account
              ? yes('Signed in')
              : button('Sign in', () => send('sign-in-wiqd'), {
                  kind: 'ghost',
                  busy: busy === 'wiqd',
                  disabled: !azure || Boolean(busy),
                  id: 'b-wiqd',
                }),
          ),
      h(
        'p',
        { class: 'note' },
        h(
          'span',
          {},
          'Use a Global Administrator who owns an Azure subscription. Setup keeps this sign-in apart from any other Azure account on this PC.',
        ),
      ),
    ),
    foot: [],
  };
}

/** An option stays once it is there. `missing` is what this PC lacks for it, and `guide` says how to get that. */
function option(id, name, tone, title, text, { missing = '', guide = '' } = {}) {
  const on = view.choice[id];
  const added = view.added.includes(OPTIONS[id]);
  const price = PRICE[id] ? `$${PRICE[id]} a month` : 'No cost';
  if (missing && !added) {
    const link = h('a', { href: guide, target: '_blank', rel: 'noreferrer' }, missing);
    const words = h('span', { class: 'small muted clip-2' }, 'A private preview. It needs ', link, '.');
    return h(
      'div',
      { class: `option ${tone}`, id: `o-${id}` },
      tile(name, tone, 's'),
      h('span', { class: 'about' }, h('b', {}, title), words),
    );
  }
  return h(
    'button',
    {
      type: 'button',
      role: 'switch',
      id: `o-${id}`,
      class: `option ${tone}`,
      'aria-checked': String(on),
      'aria-label': title,
      disabled: added,
      onclick: () => send('choose', { [id]: !on }),
    },
    tile(name, tone, 's'),
    h('span', { class: 'about' }, h('b', {}, title), h('span', { class: 'small muted clip-2', title: text }, text)),
    h(
      'span',
      { class: 'side small' },
      added ? h('span', { class: 'pill' }, 'Added') : h('span', { class: 'knob' }),
      price,
    ),
  );
}

function choose() {
  const { choice, subscriptions, regions, busy } = view;
  const select = (id, label, items) =>
    h(
      'label',
      { class: 'field' },
      h('span', {}, label),
      h(
        'select',
        {
          class: 'input',
          id,
          onchange: (e) => send('choose', { [id]: e.target.value }),
          disabled: Boolean(view.studioUrl),
        },
        items.map((i) => h('option', { value: i.id, selected: i.id === choice[id] }, i.name)),
      ),
    );
  const total = PRICE.base + Object.keys(OPTIONS).reduce((sum, id) => sum + (choice[id] ? PRICE[id] : 0), 0);
  const group = h('input', {
    class: 'input',
    id: 'resourceGroup',
    value: typed.resourceGroup ?? choice.resourceGroup,
    disabled: Boolean(view.studioUrl),
    oninput: (e) => (typed.resourceGroup = e.target.value),
    onchange: (e) => send('choose', { resourceGroup: e.target.value }),
  });
  return {
    main: h(
      'div',
      { class: 'step' },
      h(
        'h2',
        {},
        view.studioUrl
          ? 'Add options, or bring everything up to date'
          : view.unfinished
            ? 'Setup stopped half way. Carry on?'
            : 'What should it create?',
      ),
      h(
        'div',
        { class: 'fields' },
        select(
          'subscriptionId',
          'Subscription',
          subscriptions.map((s) => ({ id: s.id, name: s.owner ? s.name : `${s.name} (not an owner)` })),
        ),
        select('region', 'Region', regions),
        h('label', { class: 'field' }, h('span', {}, 'Resource group'), group),
      ),
      h(
        'div',
        { class: 'options' },
        option(
          'apiManagement',
          'apim',
          'gateway',
          'API Management',
          "A second gateway, which Agent 365 doesn't know. Free for a million calls.",
        ),
        option(
          'managed',
          'examples',
          'managed',
          "Microsoft's gateway",
          'The Agent 365 Tooling Gateway calls the system. A preview.',
        ),
        option(
          'privateSystem',
          'private-hosting',
          'private',
          'Private system',
          'No public address. Only your gateway gets in.',
        ),
        option(
          'extended',
          'extension',
          'extended',
          "Microsoft's gateway, private",
          'Your network reaches into Cowork, so nothing faces the internet.',
          { missing: view.missingForExtended, guide: MODULE_GUIDE },
        ),
      ),
      h(
        'div',
        { class: 'row standard' },
        h('button', {
          type: 'button',
          role: 'switch',
          class: 'switch',
          id: 'o-standard',
          'aria-checked': String(choice.standard),
          'aria-label': view.studioUrl ? 'Keep the standard demo complete' : 'Create the standard demo',
          onclick: () => send('choose', { standard: !choice.standard }),
        }),
        h(
          'span',
          { class: 'small' },
          h('b', {}, view.studioUrl ? 'Keep the standard demo complete. ' : 'Create the standard demo. '),
          h(
            'span',
            { class: 'muted' },
            view.studioUrl
              ? 'It gets what the options above make possible.'
              : 'It shows every path side by side. You can also create it later, in the Studio.',
          ),
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        'Your AI Gateway is free for up to 10,000 requests a month. Above that it costs $500, ',
        h(
          'a',
          {
            href: 'https://techcommunity.microsoft.com/blog/IntegrationsonAzureBlog/azure-ai-gateway-is-now-generally-available-ship-faster-stay-in-control/4572644',
            target: '_blank',
            rel: 'noreferrer',
          },
          'from January 1, 2027',
        ),
        '.',
      ),
    ),
    foot: [
      h('span', {}, h('span', { class: 'price' }, `About $${total}`), ' ', h('span', { class: 'muted' }, 'a month')),
      h(
        'span',
        { class: 'end' },
        view.studioUrl ? button('Back', () => send('settle'), { kind: 'quiet' }) : null,
        view.unfinished && !view.studioUrl
          ? button('Remove everything', () => ask('remove'), { kind: 'quiet', name: 'remove', disabled: Boolean(busy) })
          : button('What changes in my tenant', () => ask('changes'), { kind: 'quiet' }),
        button(
          view.studioUrl ? 'Update everything' : view.unfinished ? 'Carry on' : 'Set up everything',
          () => send('build'),
          {
            kind: 'big',
            busy: busy === 'build',
            disabled: Boolean(busy) || !subscriptions.length,
          },
        ),
      ),
    ],
  };
}

function pieces() {
  return h(
    'ul',
    {
      class: `pieces ${view.tiles.length < 6 ? 'few' : view.tiles.length > 15 ? 'many' : ''}`,
      id: 'pieces',
      'aria-label': 'What is being built',
    },
    view.tiles.map((t) =>
      h(
        'li',
        { class: `piece ${TONES[t.id] ?? 'plain'}`, id: `t-${t.id}` },
        tile(t.id),
        h('b', {}, t.title),
        h('small', { class: 'clip-2' }),
      ),
    ),
  );
}

function building() {
  const stopped = !view.busy && view.error;
  return {
    main: pieces(),
    foot: stopped
      ? [
          view.stage === 'build' ? button('Change the choices', () => send('reconsider'), { kind: 'quiet' }) : null,
          button('Try again', () => (view.stage === 'build' ? send('build') : ask('remove')), { name: 'sync' }),
        ]
      : [],
  };
}

const STATES = {
  off: 'Not running',
  ready: 'Ready for work from the Studio',
  working: 'Working',
  offline: 'Trying to reach the Studio',
};
const KINDS = {
  'plugin.package': 'Packaged',
  'plugin.deploy': 'Deployed',
  'plugin.withdraw': 'Withdrew',
  'connector.create': 'Created',
  'network.test': 'Tested',
  'catalog.sync': 'Read',
};

const attempt = (path, name, tone, title, text) =>
  h(
    'a',
    { class: `attempt ${tone}`, href: studioLink(path), target: '_blank', rel: 'noreferrer' },
    tile(name, tone, 's'),
    h('span', {}, h('b', {}, title), h('small', { class: 'muted clip-2' }, text)),
  );

function ready() {
  const { runner, wiqd, azure, choice, problems, busy } = view;
  const region = view.regions.find((r) => r.id === choice.region)?.name ?? choice.region;
  const recent = runner.recent.slice(0, 3);
  const now = runner.steps.findIndex((s) => s.state === 'running');
  const work = runner.steps.length
    ? runner.steps
        .slice(Math.max(0, now - 1), Math.max(0, now - 1) + 3)
        .map((s) =>
          h(
            'li',
            {},
            s.state === 'running' ? spin() : h('span', { class: `dot ${s.state === 'done' ? 'ready' : ''}` }),
            h('span', { class: 'clip' }, s.title),
          ),
        )
    : recent.map((r) =>
        h(
          'li',
          { title: r.error || null },
          h('span', { class: `dot ${r.ok ? 'ready' : 'offline'}` }),
          h('span', { class: 'clip' }, `${r.ok ? KINDS[r.kind] : 'Failed'}: ${r.name}`),
        ),
      );
  return {
    main: h(
      'div',
      { class: 'cards' },
      h(
        'section',
        {},
        h('div', { class: 'row' }, tile('plugin', 'managed', 's'), h('h2', { class: 'grow' }, 'WIQD on this PC')),
        wiqd.account
          ? h(
              'p',
              { class: 'row' },
              h('span', { class: `dot ${runner.state}` }),
              h('span', { class: 'clip' }, runner.state === 'working' ? runner.detail : STATES[runner.state]),
            )
          : button('Sign in to WIQD', () => send('sign-in-wiqd'), {
              kind: 'ghost',
              busy: busy === 'wiqd',
              disabled: Boolean(busy),
            }),
        work.length ? h('ul', { class: 'list' }, work) : null,
        h('p', { class: 'small muted' }, 'This window packages the plugins you deploy. Leave it open for that.'),
      ),
      h(
        'section',
        {},
        h('div', { class: 'row' }, tile('hosting', 'direct', 's'), h('h2', { class: 'grow' }, 'In your tenant')),
        h(
          'dl',
          { class: 'where' },
          h('div', {}, h('dt', {}, 'Signed in as'), h('dd', { class: 'clip', title: azure?.upn }, azure?.upn ?? '')),
          h(
            'div',
            {},
            h('dt', {}, 'Resource group'),
            h('dd', { class: 'clip', title: choice.resourceGroup }, `${choice.resourceGroup}, ${region}`),
          ),
        ),
        problems.length
          ? h(
              'div',
              { class: 'note warn' },
              h(
                'span',
                { class: 'grow' },
                h('span', { class: 'clip-3', title: problems.join('\n') }, problems.join(' ')),
              ),
              button('Try again', () => send('build'), {
                kind: 'quiet compact',
                busy: busy === 'build',
                disabled: Boolean(busy),
                id: 'b-retry',
              }),
            )
          : null,
        h('span', { style: 'flex:1' }),
      ),
      h(
        'nav',
        { class: 'tries', 'aria-label': 'Try these first' },
        attempt(
          '/purview?view=checks&try=unapproved',
          'private-hosting',
          'direct',
          'See a call get stopped',
          'Run a tool nobody approved, and follow the call.',
        ),
        attempt(
          '/workspaces',
          'plugin',
          'managed',
          'Choose a demo',
          'A new colleague, a stuck invoice, a customer call.',
        ),
        attempt(
          '/connect',
          'examples',
          'gateway',
          'Connect your own system',
          'Paste an address and follow five steps.',
        ),
      ),
    ),
    foot: [
      button('Remove everything', () => ask('remove'), { kind: 'quiet', name: 'remove', disabled: Boolean(busy) }),
      button('Add or update', () => send('reconsider'), { kind: 'ghost', name: 'sync', disabled: Boolean(busy) }),
    ],
  };
}

// ---- Dialogs ----------------------------------------------------------------------------------------------------------

function ask(name) {
  dialog = name;
  typed.confirmation = '';
  draw(true);
  root.querySelector('.dialog input, .dialog button')?.focus();
}

function close() {
  dialog = '';
  draw(true);
}

function changes() {
  const { choice, wiqd } = view;
  const item = (name, tone, title, text) =>
    h('li', {}, tile(name, tone, 's'), h('span', {}, h('b', {}, title), h('span', { class: 'small muted' }, text)));
  return [
    h('h2', { id: 'dialog-title' }, 'What changes in your tenant'),
    h(
      'ul',
      { class: 'changes' },
      item(
        'hosting',
        'direct',
        `One resource group, ${choice.resourceGroup}`,
        'It holds every Azure resource. Azure services that this subscription has never used are switched on.',
      ),
      item(
        'person',
        'plain',
        'Four app registrations',
        'They sign people in. One gets a client secret when a plugin is first deployed, and only Microsoft 365 keeps it.',
      ),
      item(
        'running',
        'managed',
        'Permissions, agreed for everyone',
        'The Studio can read profiles, group members, sensitivity labels, the audit log and the plugin list, and act in Azure. It always acts as the person using it, so nobody gains access they lack.',
      ),
      choice.extended
        ? item(
            'extension',
            'extended',
            "Cowork's environment joins your network",
            "An environment that already has a network keeps it, and setup connects the two. Otherwise setup makes one, and joining can interrupt Cowork's connections for up to 30 minutes. Only the private demo systems can be reached from there.",
          )
        : null,
      (choice.managed || choice.extended) && wiqd.account
        ? item('examples', 'managed', 'WIQD may create connections in Agent 365', 'Again only as the person using it.')
        : null,
      wiqd.account && choice.standard
        ? item('plugin', 'gateway', 'Plugins for the standard demo', 'They are shared only with you.')
        : null,
    ),
    h('div', { class: 'foot' }, h('span', { class: 'end' }, button('Close', close))),
  ];
}

function removal() {
  const { resourceGroup } = view.choice;
  const go = () => send('remove', { confirmation: typed.confirmation });
  return [
    h('h2', { id: 'dialog-title' }, 'Remove everything?'),
    h(
      'p',
      {},
      'This withdraws the plugins, then deletes the resource group and the app registrations. Connections, approvals and history are gone for good.',
      view.added.includes('extended')
        ? " Cowork's environment leaves your network first, unless it was joined to one before."
        : null,
      view.added.includes('managed') || view.added.includes('extended')
        ? " Connections that Microsoft runs stay there with nothing using them, because WIQD can't delete one yet."
        : null,
    ),
    h(
      'label',
      { class: 'field' },
      h('span', {}, `Enter ${resourceGroup} to confirm`),
      h('input', {
        class: 'input',
        id: 'confirmation',
        autocomplete: 'off',
        oninput: (e) => {
          typed.confirmation = e.target.value;
          document.getElementById('b-remove').disabled = typed.confirmation.trim() !== resourceGroup;
        },
        onkeydown: (e) => e.key === 'Enter' && typed.confirmation.trim() === resourceGroup && go(),
      }),
    ),
    h(
      'div',
      { class: 'foot' },
      h(
        'span',
        { class: 'end' },
        button('Keep it', close, { kind: 'quiet' }),
        button('Remove everything', go, { kind: 'danger', disabled: true, id: 'b-remove' }),
      ),
    ),
  ];
}

// ---- Drawing ----------------------------------------------------------------------------------------------------------

const PANELS = { prepare, 'sign-in': signIn, choose, build: building, ready, remove: building };

function brand() {
  const mark = h('img', { src: '/favicon.svg', alt: '', width: 34, height: 34 });
  return h('span', { class: 'brand' }, mark, h('b', {}, 'Copilot Connector Studio'));
}

function draw(force = false) {
  // Progress changes every second, so it is written into the page instead of drawing everything again.
  const { runner, tiles, ...rest } = view;
  const steady = view.stage === 'ready' ? { ...rest, runner } : rest;
  const signature = JSON.stringify([steady, tiles.map((t) => t.id), dialog]);
  if (signature !== drawn || force) {
    const { activeElement: active } = document;
    const at = active?.id ? { id: active.id, from: active.selectionStart, to: active.selectionEnd } : null;
    const moved = root.dataset.stage !== view.stage;
    root.dataset.stage = view.stage;
    drawn = signature;

    const { main, foot } = PANELS[view.stage]();
    const dialogs = { changes, remove: removal };
    const top = STAGES.some(([id]) => id === view.stage)
      ? stages()
      : h('h2', {}, view.stage === 'ready' ? 'What runs where' : 'What is being removed');
    root.replaceChildren(
      h(
        'div',
        { class: 'app' },
        h('header', { class: 'bar' }, brand(), h('span', { class: 'end' }, h('span', { class: 'pill' }, 'Setup'))),
        h(
          'main',
          { class: 'setup' },
          h('section', { class: `story ${moved ? 'rise' : ''}` }, story()),
          h(
            'section',
            { class: `glass panel-card ${moved ? 'rise' : ''}` },
            top,
            main,
            problem(),
            foot.length ? h('div', { class: 'foot' }, foot) : null,
          ),
        ),
      ),
      ...(dialog
        ? [
            h(
              'div',
              { class: 'veil', onclick: (e) => e.target === e.currentTarget && close() },
              h(
                'div',
                { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dialog-title' },
                dialogs[dialog](),
              ),
            ),
          ]
        : []),
    );
    const again = at && document.getElementById(at.id);
    if (again) {
      again.focus();
      if (typeof at.from === 'number') again.setSelectionRange?.(at.from, at.to);
    }
  }
  if (view.stage === 'build' || view.stage === 'remove') progress();
}

function problem() {
  if (!view.error) return null;
  const { message, fix } = view.error;
  const link = fix.startsWith('https:');
  // What to do comes first, so a long reason can never push it out of sight.
  return h(
    'div',
    { class: 'note stop', role: 'alert', title: message },
    icon('warning'),
    h(
      'span',
      { class: 'clip-2' },
      fix && !link ? [h('b', {}, fix), ' ', message] : h('b', {}, message),
      ' ',
      link && h('a', { href: fix, target: '_blank', rel: 'noreferrer' }, 'How to do it'),
    ),
  );
}

function progress() {
  const counted = view.tiles.filter((t) => t.state === 'done' || t.state === 'warning').length;
  for (const t of view.tiles) {
    const node = document.getElementById(`t-${t.id}`);
    if (!node) continue;
    if (!node.classList.contains(t.state)) {
      node.classList.remove('waiting', 'working', 'done', 'warning', 'failed');
      node.classList.add(t.state);
      node.querySelector('.mark')?.remove();
      if (t.state === 'done') node.append(h('span', { class: 'mark' }, icon('check', 12)));
      if (t.state === 'failed' || t.state === 'warning') node.append(h('span', { class: 'mark' }, icon('warning', 12)));
    }
    const text =
      t.state === 'working' ? t.detail || 'Working' : t.state === 'failed' || t.state === 'warning' ? t.detail : '';
    const small = node.querySelector('small');
    if (small.textContent !== text) small.textContent = text;
    small.title = text;
  }
  const arc = document.querySelector('.arc');
  const length = 2 * Math.PI * 52;
  // Half a step for each piece in progress, so the ring always moves.
  const half = view.tiles.filter((t) => t.state === 'working').length * 0.35;
  arc.style.strokeDashoffset = length * (1 - Math.min(1, (counted + half) / Math.max(1, view.tiles.length)));
  const holder = document.getElementById('ring');
  holder.setAttribute('aria-valuemax', view.tiles.length);
  holder.setAttribute('aria-valuenow', counted);
  document.getElementById('count').textContent = `${counted}/${view.tiles.length}`;
  const seconds = Math.max(0, Math.round((Date.now() - view.startedAt) / 1000));
  document.getElementById('clock').textContent =
    `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
  if (view.error && !view.busy) return;
  const ended = (t) => t.state === 'done' || t.state === 'warning';
  const now = document.getElementById('now');
  const text =
    view.stage === 'remove' && view.tiles.every((t) => t.id === 'azure' || ended(t))
      ? 'You can close this window now. Azure finishes by itself, which can take half an hour.'
      : 'Keep this window open. You can use your PC as usual.';
  if (now.textContent !== text) now.textContent = text;
}

function lost(error) {
  view = null;
  drawn = '';
  root.replaceChildren(
    h(
      'div',
      { class: 'empty', style: 'height:100dvh' },
      h('h1', {}, 'Setup has stopped'),
      h(
        'p',
        { class: 'muted' },
        /start file/.test(error.message)
          ? error.message
          : 'Start it again with Start-Studio, and this page opens by itself.',
      ),
    ),
  );
}

function show(next) {
  view = next;
  const names = { build: 'Building', ready: 'Ready', remove: 'Removing' };
  document.title = `${names[view.stage] ? `${names[view.stage]} | ` : ''}Copilot Connector Studio setup`;
  draw();
}

async function follow() {
  try {
    show(await request('GET', 'state'));
  } catch (error) {
    lost(error);
  }
  setTimeout(follow, view?.busy ? 1000 : 2500);
}

document.addEventListener('keydown', (e) => e.key === 'Escape' && dialog && close());
follow();
