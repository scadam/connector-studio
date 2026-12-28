// Made-up states of the setup page, one for each stage, so the screen test can draw them without a tenant.
const ID = '30000000-0000-4000-8000-000000000001';

const base = {
  stage: 'prepare',
  busy: '',
  error: null,
  pc: { node: '24.23.0', az: '2.94.1', wiqd: '1.4.0', terms: true, checked: true },
  azure: { upn: 'admin@contoso.onmicrosoft.com', tenantId: ID, tenant: 'contoso.onmicrosoft.com' },
  administrator: true,
  wiqd: { account: 'admin@contoso.onmicrosoft.com', skipped: false },
  subscriptions: [{ id: ID, name: 'Contoso demo subscription with a long name', owner: true }],
  regions: [
    { id: 'eastus2', name: 'East US 2' },
    { id: 'westeurope', name: 'West Europe' },
  ],
  choice: {
    tenant: 'contoso.onmicrosoft.com',
    subscriptionId: ID,
    region: 'eastus2',
    resourceGroup: 'rg-connector-studio',
    privateSystem: true,
    apiManagement: true,
    managed: true,
    standard: true,
  },
  tiles: [],
  added: [],
  startedAt: 0,
  finishedAt: 0,
  problems: [],
  studioUrl: '',
  workspace: '',
  sample: { busy: false, url: '' },
  runner: { state: 'off', detail: '', steps: [], recent: [] },
  log: 'setup.log',
};

const tiles = [
  ['services', 'Azure services', 'done', ''],
  ['apps', 'Sign-in apps', 'done', ''],
  ['network', 'Private network', 'done', ''],
  ['logs', 'Call log', 'working', 'Preparing the call log'],
  ['data', 'Database', 'done', ''],
  ['registry', 'Image store', 'done', ''],
  ['hosting', 'App hosting', 'working', ''],
  ['private-hosting', 'Private hosting', 'working', ''],
  ['gateway', 'AI Gateway', 'done', ''],
  ['apim', 'API Management', 'working', ''],
  ['studio', 'The Studio', 'working', 'Building in Azure'],
  ['system', 'Demo systems', 'done', ''],
  ['running', 'Apps and access', 'waiting', ''],
  ['examples', 'Standard demo', 'waiting', ''],
].map(([id, title, state, detail]) => ({ id, title, state, detail }));

const long =
  'Azure has no more room for this in the region you chose. Another program in the subscription may be using the same quota, or the region may be full for new customers.';

export const SETUP_VIEWS = {
  'setup-1-checking': { ...base, pc: { ...base.pc, checked: false } },
  'setup-1-missing': {
    ...base,
    pc: { ...base.pc, az: '', wiqd: '', terms: false },
    error: { message: "WIQD didn't install. The network blocked the download.", fix: 'https://example.com' },
  },
  'setup-2-sign-in': {
    ...base,
    stage: 'sign-in',
    azure: null,
    wiqd: { account: '', skipped: false },
    sample: { busy: false, url: 'http://127.0.0.1:58123' },
  },
  'setup-2-half': {
    ...base,
    stage: 'sign-in',
    busy: 'wiqd',
    administrator: false,
    wiqd: { account: '', skipped: false },
    sample: { busy: true, url: '' },
  },
  'setup-3-choose': { ...base, stage: 'choose', error: { message: long, fix: 'Choose another region.' } },
  'setup-3-unfinished': {
    ...base,
    stage: 'choose',
    unfinished: true,
  },
  'setup-3-update': {
    ...base,
    stage: 'choose',
    studioUrl: 'https://ca-studio.contoso-1a2b3c4d.eastus2.azurecontainerapps.io',
    added: ['private', 'apim', 'managed', 'studio'],
    choice: { ...base.choice, apiManagement: false },
  },
  'setup-4-build': { ...base, stage: 'build', busy: 'build', tiles, startedAt: Date.now() - 342_000 },
  'setup-4-failed': {
    ...base,
    stage: 'build',
    tiles: tiles.map((t) => (t.id === 'gateway' ? { ...t, state: 'failed', detail: long } : t)),
    startedAt: Date.now() - 342_000,
    error: { message: long, fix: 'Go back and choose another region.' },
  },
  'setup-5-ready': {
    ...base,
    stage: 'ready',
    added: ['private', 'apim', 'managed', 'studio'],
    studioUrl: 'https://ca-studio.contoso-1a2b3c4d.eastus2.azurecontainerapps.io',
    problems: [`Azure prices (via API Management): ${long}`],
    runner: {
      state: 'ready',
      detail: '',
      steps: [],
      recent: [
        { name: 'Contoso Employee Help', kind: 'plugin.deploy', ok: true, at: '', error: '' },
        { name: 'Field Service', kind: 'plugin.package', ok: true, at: '', error: '' },
        { name: 'Travel', kind: 'plugin.deploy', ok: false, at: '', error: 'No sign-in' },
        { name: 'Microsoft Learn (via Microsoft)', kind: 'connector.create', ok: true, at: '', error: '' },
      ],
    },
  },
  'setup-5-working': {
    ...base,
    stage: 'ready',
    studioUrl: 'https://ca-studio.contoso-1a2b3c4d.eastus2.azurecontainerapps.io',
    runner: {
      state: 'working',
      detail: 'Contoso Employee Help',
      steps: [
        'Create the project',
        'Add skills',
        'Add connections',
        'Check it',
        'Set up sign-in',
        'Deploy it',
        'Share it',
      ].map((title, i) => ({ id: title, title, state: i < 3 ? 'done' : i === 3 ? 'running' : 'waiting' })),
      recent: [],
    },
  },
  'setup-6-remove': {
    ...base,
    stage: 'remove',
    busy: 'remove',
    startedAt: Date.now() - 95_000,
    tiles: [
      { id: 'plugins', title: 'Plugins in Microsoft 365', state: 'done', detail: '' },
      { id: 'azure', title: 'Everything in Azure', state: 'working', detail: 'Azure is deleting the resource group' },
      { id: 'apps', title: 'Sign-in apps', state: 'done', detail: '' },
    ],
  },
};
