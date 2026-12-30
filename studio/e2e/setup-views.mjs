// Made-up states of the setup page, one for each stage, so the screen test can draw them without a tenant.
const ID = '30000000-0000-4000-8000-000000000001';

const base = {
  stage: 'prepare',
  busy: '',
  error: null,
  pc: { az: '2.94.1', wiqd: '1.4.0', terms: true, checked: true },
  azure: { upn: 'admin@contoso.onmicrosoft.com', tenantId: ID, tenant: 'contoso.onmicrosoft.com' },
  administrator: true,
  wiqd: { account: 'admin@contoso.onmicrosoft.com', until: '2027-03-30T10:00:00Z', skipped: false },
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
    extended: true,
    apiManagement: true,
    vendors: true,
    managed: true,
    standard: true,
  },
  missingForExtended: '',
  tiles: [],
  added: [],
  startedAt: 0,
  finishedAt: 0,
  problems: [],
  studioUrl: '',
  workspace: '',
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
  ['extension', "Cowork's environment", 'working', 'Joining it to your network'],
  ['gateway', 'AI Gateway', 'done', ''],
  ['apim', 'API Management', 'working', ''],
  ['vendors', 'Kong and LiteLLM', 'working', ''],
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
    error: { message: "The Azure CLI didn't install. The network blocked the download.", fix: 'https://example.com' },
  },
  'setup-2-sign-in': {
    ...base,
    stage: 'sign-in',
    azure: null,
    pc: { ...base.pc, wiqd: '', terms: false },
    wiqd: { account: '', until: '', skipped: false },
  },
  'setup-2-terms': {
    ...base,
    stage: 'sign-in',
    pc: { ...base.pc, wiqd: '', terms: false },
    wiqd: { account: '', until: '', skipped: false },
  },
  'setup-2-paste': {
    ...base,
    stage: 'sign-in',
    administrator: false,
    wiqd: { account: '', until: '', skipped: false },
    error: { message: "WIQD doesn't accept this sign-in.", fix: 'Open the window and make a new one.' },
  },
  'setup-3-choose': { ...base, stage: 'choose', error: { message: long, fix: 'Choose another region.' } },
  'setup-3-unfinished': {
    ...base,
    stage: 'choose',
    unfinished: true,
    choice: { ...base.choice, extended: false },
    missingForExtended: 'a module from Microsoft',
  },
  'setup-3-update': {
    ...base,
    stage: 'choose',
    studioUrl: 'https://ca-studio.contoso-1a2b3c4d.eastus2.azurecontainerapps.io',
    added: ['private', 'extended', 'apim', 'managed', 'studio'],
    choice: { ...base.choice },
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
    added: ['private', 'extended', 'apim', 'managed', 'studio'],
    studioUrl: 'https://ca-studio.contoso-1a2b3c4d.eastus2.azurecontainerapps.io',
    problems: [`Salesforce (demo, via API Management): ${long}`],
  },
  'setup-6-remove': {
    ...base,
    stage: 'remove',
    busy: 'remove',
    startedAt: Date.now() - 95_000,
    tiles: [
      { id: 'microsoft', title: 'Plugins, and systems in Agent 365', state: 'done', detail: '' },
      { id: 'azure', title: 'Everything in Azure', state: 'working', detail: 'Azure is deleting the resource group' },
      { id: 'apps', title: 'Sign-in apps', state: 'done', detail: '' },
    ],
  },
};
