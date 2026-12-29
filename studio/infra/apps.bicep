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
param logWorkspaceId string
param gatewayId string
@description('Where the demo systems send their side of each call. Empty until the call log is ready.')
param tracesEndpoint string = ''
@description('For a private path with no gateway: the policy that joins the network to Cowork\'s own environment, and that environment.')
param extensionPolicyId string = ''
param coworkEnvironmentId string = ''
param coworkRegion string = ''
@description('Whether WIQD may create connections in Agent 365, which go through Microsoft\'s gateway.')
param managed bool = false
param version string = 'dev'

var registries = [ { server: registryServer, identity: pullIdentityId } ]
var demoIdentities = {
  type: 'UserAssigned'
  userAssignedIdentities: { '${pullIdentityId}': {}, '${demoIdentityId}': {} }
}
var tracing = [
  { name: 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', value: tracesEndpoint }
  { name: 'AZURE_CLIENT_ID', value: demoIdentityClientId }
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
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'STUDIO_MODE', value: 'azure' }
            { name: 'STUDIO_VERSION', value: version }
            { name: 'STUDIO_TENANT_ID', value: tenantId }
            { name: 'STUDIO_CLIENT_ID', value: studioClientId }
            { name: 'STUDIO_IDENTITY_CLIENT_ID', value: appIdentityClientId }
            { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint }
            { name: 'LOG_WORKSPACE_ID', value: logWorkspaceId }
            { name: 'EXCHANGE_CLIENT_ID', value: exchangeClientId }
            { name: 'GATEWAY_IDENTITY_CLIENT_ID', value: gatewayIdentityClientId }
            { name: 'COPILOT_CLIENT_ID', value: copilotClientId }
            { name: 'DEFAULT_GATEWAY_ID', value: gatewayId }
            { name: 'EXTENSION_POLICY_ID', value: extensionPolicyId }
            { name: 'COWORK_ENVIRONMENT_ID', value: coworkEnvironmentId }
            { name: 'COWORK_REGION', value: coworkRegion }
            { name: 'DEMO_SYSTEMS_URL', value: systemsUrl }
            { name: 'DEMO_SYSTEMS_PRIVATE_URL', value: systemsPrivateUrl }
            { name: 'DEMO_SYSTEMS_SCOPE', value: 'api://${demoClientId}/Tools.Access' }
            { name: 'EXAMPLE_URL', value: 'https://ca-contoso-hr-and-crm.${environmentDomain}/mcp' }
            { name: 'EXAMPLE_PRIVATE_URL', value: empty(privateEnvironmentId) ? '' : 'https://ca-contoso-hr-and-crm-private.${privateEnvironmentDomain}/mcp' }
            { name: 'MANAGED', value: managed ? 'true' : '' }
          ]
          probes: probes('/healthz', 8080)
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
        rules: [ { name: 'http', http: { metadata: { concurrentRequests: '50' } } } ]
      }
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
          env: concat(demoSettings(demoName, tenantId, demoClientId, 'https://ca-contoso-hr-and-crm.${environmentDomain}', location), tracing)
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
          env: concat(demoSettings(demoPrivateName, tenantId, demoClientId, 'https://ca-contoso-hr-and-crm-private.${privateEnvironmentDomain}', location), tracing)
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
          env: concat(signInSettings(tenantId, demoClientId, systemsUrl), records, tracing)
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
          env: concat(signInSettings(tenantId, demoClientId, systemsPrivateUrl), records, tracing)
          probes: probes('/healthz', 8080)
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output studioUrl string = 'https://${studio.properties.configuration.ingress.fqdn}'
output demoUrl string = 'https://${demo.properties.configuration.ingress.fqdn}/mcp'
output demoPrivateUrl string = empty(privateEnvironmentId) ? '' : 'https://${demoPrivate!.properties.configuration.ingress.fqdn}/mcp'
