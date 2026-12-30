// The Studio, a small demo business system, and the stand-ins for well-known systems such as Workday and SAP. Both demos
// run twice: on the internet, and with no public address. Setup deploys this after building the images.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
param tags object = {}

param registryServer string
param pullIdentityId string
param appIdentityId string
param appIdentityClientId string
param demoIdentityId string
param demoIdentityClientId string
param environmentId string
param environmentDomain string
param privateEnvironmentId string = ''
param privateEnvironmentDomain string = ''

param studioImage string
param demoImage string

@description('What the demo system calls itself, and what its private copy does.')
param demoName string
param demoPrivateName string

param tenantId string = tenant().tenantId
param studioClientId string
param demoClientId string
param exchangeClientId string
param gatewayIdentityClientId string
param copilotClientId string
param cosmosEndpoint string
param vaultUrl string
param logWorkspaceId string
param gatewayId string
@description('Where the demo systems send their side of each call. Empty until the call log is ready.')
param tracesEndpoint string = ''
@description('For a private path with no gateway: the policy that joins the network to Cowork\'s own environment, and that environment.')
param extensionPolicyId string = ''
param coworkEnvironmentId string = ''
param coworkRegion string = ''
@description('The Power Platform environment that holds the servers which people build in Agent 365.')
param agentEnvironmentId string = ''
@description('Whether WIQD may create connections in Agent 365, which go through Microsoft\'s gateway.')
param managed bool = false
@description('Two gateways of other vendors in front of the demo systems: the image of each, and its settings. Empty for none.')
param kongImage string = ''
param kongConfig string = ''
param litellmImage string = ''
@secure()
param litellmConfig string = ''
@secure()
param litellmKey string = ''
param version string = 'dev'

var registries = [ { server: registryServer, identity: pullIdentityId } ]
var demoIdentities = {
  type: 'UserAssigned'
  userAssignedIdentities: { '${pullIdentityId}': {}, '${demoIdentityId}': {} }
}
// The demo systems tell the call log and Microsoft Purview about each call, and by which program it came.
var programs = {
  '${copilotClientId}': 'Microsoft 365 Copilot'
  '${exchangeClientId}': 'Your gateway in Azure'
  '${studioClientId}': 'Copilot Connector Studio'
}
var reporting = [
  { name: 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', value: tracesEndpoint }
  { name: 'AZURE_CLIENT_ID', value: demoIdentityClientId }
  { name: 'PURVIEW_REPORTS', value: 'true' }
  { name: 'KNOWN_PROGRAMS', value: string(programs) }
]

func probes(path string, port int) array => [
  {
    type: 'Liveness'
    httpGet: { path: path, port: port }
    periodSeconds: 30
  }
  {
    type: 'Readiness'
    httpGet: { path: path, port: port }
    periodSeconds: 10
  }
]

func signInSettings(tenantId string, clientId string, url string) array => [
  { name: 'AUTH_MODE', value: 'entra' }
  { name: 'ENTRA_TENANT_ID', value: tenantId }
  { name: 'ENTRA_AUDIENCE', value: 'api://${clientId},${clientId}' }
  { name: 'ENTRA_REQUIRED_SCOPES', value: 'Tools.Access' }
  { name: 'PUBLIC_BASE_URL', value: url }
]

func demoSettings(name string, tenantId string, clientId string, url string, region string) array => concat(signInSettings(tenantId, clientId, url), [
  { name: 'DISPLAY_NAME', value: name }
  { name: 'CONTOSO_REGION', value: region }
])

// The stand-ins for well-known systems come in one app, each at a path of its own: /workday/mcp, /s4hana/mcp and so on.
// Both copies share their records, so a change on one path shows on the other.
var systemsCommand = [ '/usr/bin/python3', '-m', 'demo_systems' ]
var systemsUrl = 'https://ca-demo-systems.${environmentDomain}'
var systemsPrivateUrl = empty(privateEnvironmentId) ? '' : 'https://ca-demo-systems-private.${privateEnvironmentDomain}'
var records = [ { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint } ]

resource studio 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-studio'
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${pullIdentityId}': {}, '${appIdentityId}': {} }
  }
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      registries: registries
      ingress: {
        external: true
        targetPort: 8080
        transport: 'http'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'studio'
          image: studioImage
          // WIQD needs most of this while it deploys a plugin.
          resources: { cpu: json('1.0'), memory: '2Gi' }
          env: [
            { name: 'STUDIO_MODE', value: 'azure' }
            { name: 'STUDIO_VERSION', value: version }
            { name: 'STUDIO_TENANT_ID', value: tenantId }
            { name: 'STUDIO_CLIENT_ID', value: studioClientId }
            { name: 'STUDIO_IDENTITY_CLIENT_ID', value: appIdentityClientId }
            { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint }
            { name: 'VAULT_URL', value: vaultUrl }
            { name: 'LOG_WORKSPACE_ID', value: logWorkspaceId }
            { name: 'EXCHANGE_CLIENT_ID', value: exchangeClientId }
            { name: 'GATEWAY_IDENTITY_CLIENT_ID', value: gatewayIdentityClientId }
            { name: 'COPILOT_CLIENT_ID', value: copilotClientId }
            { name: 'DEFAULT_GATEWAY_ID', value: gatewayId }
            { name: 'EXTENSION_POLICY_ID', value: extensionPolicyId }
            { name: 'COWORK_ENVIRONMENT_ID', value: coworkEnvironmentId }
            { name: 'COWORK_REGION', value: coworkRegion }
            { name: 'AGENT_ENVIRONMENT_ID', value: agentEnvironmentId }
            { name: 'DEMO_SYSTEMS_URL', value: systemsUrl }
            { name: 'DEMO_SYSTEMS_PRIVATE_URL', value: systemsPrivateUrl }
            { name: 'DEMO_SYSTEMS_SCOPE', value: 'api://${demoClientId}/Tools.Access' }
            { name: 'EXAMPLE_URL', value: 'https://ca-contoso-hr-and-crm.${environmentDomain}/mcp' }
            { name: 'EXAMPLE_PRIVATE_URL', value: empty(privateEnvironmentId) ? '' : 'https://ca-contoso-hr-and-crm-private.${privateEnvironmentDomain}/mcp' }
            { name: 'MANAGED', value: managed ? 'true' : '' }
            { name: 'KONG_URL', value: empty(kongImage) ? '' : 'https://ca-kong.${environmentDomain}' }
            { name: 'LITELLM_URL', value: empty(litellmImage) ? '' : 'https://ca-litellm.${environmentDomain}' }
          ]
          probes: probes('/healthz', 8080)
        }
      ]
      // Exactly one copy, because it works on one deployment at a time. It has two minutes to finish when it is replaced.
      terminationGracePeriodSeconds: 120
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource demo 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-contoso-hr-and-crm'
  location: location
  tags: tags
  identity: demoIdentities
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      registries: registries
      ingress: { external: true, targetPort: 8080, transport: 'http', allowInsecure: false }
    }
    template: {
      containers: [
        {
          name: 'contoso-hr-and-crm'
          image: demoImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(demoSettings(demoName, tenantId, demoClientId, 'https://ca-contoso-hr-and-crm.${environmentDomain}', location), reporting)
          probes: probes('/healthz', 8080)
        }
      ]
      // One copy stays warm, because Cowork gives up on a tool after 30 seconds.
      scale: { minReplicas: 1, maxReplicas: 2 }
    }
  }
}

resource demoPrivate 'Microsoft.App/containerApps@2024-03-01' = if (!empty(privateEnvironmentId)) {
  name: 'ca-contoso-hr-and-crm-private'
  location: location
  tags: tags
  identity: demoIdentities
  properties: {
    managedEnvironmentId: privateEnvironmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      registries: registries
      // In an internal environment, "external" means "from the network". There is still no public address.
      ingress: { external: true, targetPort: 8080, transport: 'http', allowInsecure: false }
    }
    template: {
      containers: [
        {
          name: 'contoso-hr-and-crm'
          image: demoImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(demoSettings(demoPrivateName, tenantId, demoClientId, 'https://ca-contoso-hr-and-crm-private.${privateEnvironmentDomain}', location), reporting)
          probes: probes('/healthz', 8080)
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource systems 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-demo-systems'
  location: location
  tags: tags
  identity: demoIdentities
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      registries: registries
      ingress: { external: true, targetPort: 8080, transport: 'http', allowInsecure: false }
    }
    template: {
      containers: [
        {
          name: 'demo-systems'
          image: demoImage
          command: systemsCommand
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(signInSettings(tenantId, demoClientId, systemsUrl), records, reporting)
          probes: probes('/healthz', 8080)
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 2 }
    }
  }
}

resource systemsPrivate 'Microsoft.App/containerApps@2024-03-01' = if (!empty(privateEnvironmentId)) {
  name: 'ca-demo-systems-private'
  location: location
  tags: tags
  identity: demoIdentities
  properties: {
    managedEnvironmentId: privateEnvironmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      registries: registries
      // "External" means "from the network" here too. There is no public address.
      ingress: { external: true, targetPort: 8080, transport: 'http', allowInsecure: false }
    }
    template: {
      containers: [
        {
          name: 'demo-systems'
          image: demoImage
          command: systemsCommand
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(signInSettings(tenantId, demoClientId, systemsPrivateUrl), records, reporting)
          probes: probes('/healthz', 8080)
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

// Kong passes each call on with the person's own token, limits how often somebody may call, and logs the tool's name.
resource kong 'Microsoft.App/containerApps@2024-03-01' = if (!empty(kongImage)) {
  name: 'ca-kong'
  location: location
  tags: tags
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 8000, transport: 'http', allowInsecure: false }
    }
    template: {
      containers: [
        {
          name: 'kong'
          image: kongImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'KONG_DATABASE', value: 'off' }
            { name: 'KONG_DECLARATIVE_CONFIG_STRING', value: kongConfig }
            { name: 'KONG_PROXY_LISTEN', value: '0.0.0.0:8000' }
            { name: 'KONG_STATUS_LISTEN', value: '0.0.0.0:8100' }
            { name: 'KONG_ADMIN_LISTEN', value: 'off' }
            { name: 'KONG_PROXY_ACCESS_LOG', value: 'off' }
            { name: 'KONG_PROXY_ERROR_LOG', value: '/dev/stderr' }
            { name: 'KONG_NGINX_WORKER_PROCESSES', value: '1' }
            { name: 'KONG_ANONYMOUS_REPORTS', value: 'off' }
            { name: 'KONG_UNTRUSTED_LUA', value: 'sandbox' }
          ]
          probes: probes('/status', 8100)
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

// LiteLLM does the same, and Agent 365 can take it in. It needs half a minute to start, so one copy always runs.
resource litellm 'Microsoft.App/containerApps@2024-03-01' = if (!empty(litellmImage)) {
  name: 'ca-litellm'
  location: location
  tags: tags
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: [
        { name: 'key', value: litellmKey }
        { name: 'config', value: litellmConfig }
      ]
      ingress: { external: true, targetPort: 4000, transport: 'http', allowInsecure: false }
    }
    template: {
      volumes: [ { name: 'config', storageType: 'Secret', secrets: [ { secretRef: 'config', path: 'config.yaml' } ] } ]
      containers: [
        {
          name: 'litellm'
          image: litellmImage
          args: [ '--config', '/etc/litellm/config.yaml', '--port', '4000' ]
          resources: { cpu: json('0.75'), memory: '1.5Gi' }
          volumeMounts: [ { volumeName: 'config', mountPath: '/etc/litellm' } ]
          env: [
            { name: 'LITELLM_MASTER_KEY', secretRef: 'key' }
            { name: 'NO_DOCS', value: 'True' }
            { name: 'NO_REDOC', value: 'True' }
            { name: 'NO_OPENAPI', value: 'True' }
            { name: 'DISABLE_ADMIN_UI', value: 'True' }
          ]
          probes: concat(probes('/health/liveliness', 4000), [
            {
              type: 'Startup'
              httpGet: { path: '/health/liveliness', port: 4000 }
              periodSeconds: 10
              failureThreshold: 30
            }
          ])
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output studioUrl string = 'https://${studio.properties.configuration.ingress.fqdn}'
output demoUrl string = 'https://${demo.properties.configuration.ingress.fqdn}/mcp'
output demoPrivateUrl string = empty(privateEnvironmentId) ? '' : 'https://${demoPrivate!.properties.configuration.ingress.fqdn}/mcp'
