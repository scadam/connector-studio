// Everything the Studio and its scenarios share: network, registry, identities, data, logs, gateways and the two
// Container Apps environments. The apps come later (apps.bicep), once their images have been built.
//
// Setup (Start-Studio) deploys this file. To do it by hand:
//   az deployment group create -g <resource group> -f studio/infra/base.bicep -p suffix=<6 letters or digits>
targetScope = 'resourceGroup'

@description('Region for every resource. Azure AI Gateway must be available there.')
param location string = resourceGroup().location

@description('Makes names unique. Setup derives it from the subscription and resource group, so running it again changes nothing.')
@minLength(4)
@maxLength(8)
param suffix string

@description('Creates an API Management instance (Basic v2, billed by the hour) for the "existing API gateway" scenario.')
param apiManagement bool = false

@description('Contact address that API Management requires.')
param contactEmail string = 'studio@example.com'

@description('Creates a second, internal-only environment for systems on a private path.')
param privateSystem bool = true

@description('Brings back the key vault of a Studio that was deleted a short time ago, where Azure still holds its name.')
param recoverVault bool = false

param tags object = {}

var acrPullRole = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var logReaderRole = '73c42c96-874c-492b-b04d-ab87d138a893'
var cosmosContributorRole = '00000000-0000-0000-0000-000000000002'
var secretsOfficerRole = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
var appsDelegation = [
  {
    name: 'apps'
    properties: { serviceName: 'Microsoft.App/environments' }
  }
]
var appLogs = [
  { category: 'ContainerAppConsoleLogs', enabled: true }
  { category: 'ContainerAppSystemLogs', enabled: true }
]

// ---- Logs --------------------------------------------------------------------------------------------------------

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-studio-${suffix}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    features: { enableLogAccessUsingOnlyResourcePermissions: true, disableLocalAuth: true }
  }
}

// OTLP ingestion lets the AI Gateway send one trace per tool call. The property isn't in the Bicep types yet.
resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-studio-${suffix}'
  location: location
  kind: 'web'
  tags: tags
  properties: union(
    {
      Application_Type: 'web'
      WorkspaceResourceId: logs.id
    },
    { AzureMonitorWorkspaceIngestionMode: 'Enabled' }
  )
}

// ---- Identities. No passwords or keys anywhere. --------------------------------------------------------------------

// The Studio itself: reads its data and the logs, and vouches for its app registration.
resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-studio-app-${suffix}'
  location: location
  tags: tags
}

// Only fetches images. The demo systems can't reach the Studio's data with it.
resource pullIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-studio-pull-${suffix}'
  location: location
  tags: tags
}

// Lets the demo systems keep their own records and report each call, to the call log and to Microsoft Purview.
resource demoIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-studio-demo-${suffix}'
  location: location
  tags: tags
}

resource gatewayIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-studio-gateway-${suffix}'
  location: location
  tags: tags
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'acrstudio${suffix}'
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource pullImages 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, pullIdentity.id, acrPullRole)
  properties: {
    principalId: pullIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRole)
  }
}

resource readLogs 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: logs
  name: guid(logs.id, appIdentity.id, logReaderRole)
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', logReaderRole)
  }
}

// ---- Network -------------------------------------------------------------------------------------------------------

// The default rules already refuse traffic from the internet. They are attached so each subnet can be tightened later.
resource nsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'nsg-studio-${suffix}'
  location: location
  tags: tags
  properties: { securityRules: [] }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'vnet-studio-${suffix}'
  location: location
  tags: tags
  properties: {
    addressSpace: { addressPrefixes: [ '10.50.0.0/16' ] }
    subnets: [
      {
        name: 'snet-apps'
        properties: {
          addressPrefix: '10.50.0.0/26'
          networkSecurityGroup: { id: nsg.id }
          delegations: appsDelegation
          defaultOutboundAccess: true
        }
      }
      {
        name: 'snet-private'
        properties: {
          addressPrefix: '10.50.1.0/26'
          networkSecurityGroup: { id: nsg.id }
          delegations: appsDelegation
          defaultOutboundAccess: true
        }
      }
      {
        // The gateway calls every system through this subnet, public ones included, so it needs a way out. For a
        // fixed address or a firewall, attach a NAT gateway or a route table and turn default access off.
        name: 'snet-gateway'
        properties: {
          addressPrefix: '10.50.2.0/24'
          networkSecurityGroup: { id: nsg.id }
          delegations: appsDelegation
          defaultOutboundAccess: true
        }
      }
      {
        name: 'snet-endpoints'
        properties: {
          addressPrefix: '10.50.3.0/27'
          networkSecurityGroup: { id: nsg.id }
          // Private endpoints ignore network rules unless this is on. Setup adds a rule that keeps joined networks out.
          privateEndpointNetworkPolicies: 'NetworkSecurityGroupEnabled'
        }
      }
    ]
  }
}

// ---- Data: Entra sign-in only, reachable only from the network ------------------------------------------------------

resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: 'cosmos-studio-${suffix}'
  location: location
  tags: tags
  kind: 'GlobalDocumentDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    capabilities: [ { name: 'EnableServerless' } ]
    locations: [ { locationName: location, failoverPriority: 0, isZoneRedundant: false } ]
    consistencyPolicy: { defaultConsistencyLevel: 'Session' }
    disableLocalAuth: true
    publicNetworkAccess: 'Disabled'
    minimalTlsVersion: 'Tls12'
  }

  resource database 'sqlDatabases' = {
    name: 'studio'
    properties: { resource: { id: 'studio' } }

    resource items 'containers' = {
      name: 'items'
      properties: {
        resource: {
          id: 'items'
          partitionKey: { paths: [ '/kind' ], kind: 'Hash' }
          indexingPolicy: {
            indexingMode: 'consistent'
            includedPaths: [ { path: '/*' } ]
            excludedPaths: [ { path: '/content/?' }, { path: '/base64/?' }, { path: '/tools/*' }, { path: '/entries/*' }, { path: '/"_etag"/?' } ]
          }
        }
      }
    }
  }

  resource access 'sqlRoleAssignments' = {
    name: guid(cosmos.id, appIdentity.id, cosmosContributorRole)
    properties: {
      principalId: appIdentity.properties.principalId
      roleDefinitionId: '${cosmos.id}/sqlRoleDefinitions/${cosmosContributorRole}'
      scope: cosmos.id
    }
  }

  // The made-up records of the demo systems. Their identity can open this database and no other.
  resource demos 'sqlDatabases' = {
    name: 'demos'
    properties: { resource: { id: 'demos' } }

    resource systems 'containers' = {
      name: 'systems'
      properties: {
        resource: {
          id: 'systems'
          partitionKey: { paths: [ '/id' ], kind: 'Hash' }
          // Each system is one document that is always read whole.
          indexingPolicy: { indexingMode: 'none', automatic: false }
        }
      }
    }
  }

  resource demoAccess 'sqlRoleAssignments' = {
    name: guid(cosmos.id, demoIdentity.id, cosmosContributorRole)
    properties: {
      principalId: demoIdentity.properties.principalId
      roleDefinitionId: '${cosmos.id}/sqlRoleDefinitions/${cosmosContributorRole}'
      scope: '${cosmos.id}/dbs/demos'
    }
    dependsOn: [ demos ]
  }
}

resource cosmosZone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: 'privatelink.documents.azure.com'
  location: 'global'
  tags: tags

  resource link 'virtualNetworkLinks' = {
    name: 'studio'
    location: 'global'
    properties: {
      registrationEnabled: false
      virtualNetwork: { id: vnet.id }
    }
  }
}

resource cosmosEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'pe-cosmos-${suffix}'
  location: location
  tags: tags
  properties: {
    subnet: { id: '${vnet.id}/subnets/snet-endpoints' }
    privateLinkServiceConnections: [
      {
        name: 'cosmos'
        properties: {
          privateLinkServiceId: cosmos.id
          groupIds: [ 'Sql' ]
        }
      }
    ]
  }

  resource dns 'privateDnsZoneGroups' = {
    name: 'default'
    properties: {
      privateDnsZoneConfigs: [
        {
          name: 'documents'
          properties: { privateDnsZoneId: cosmosZone.id }
        }
      ]
    }
  }
}

// ---- The one secret: WIQD's own sign-in. Only the Studio can read it, and only from the network. ----------------------

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-studio-${suffix}'
  location: location
  tags: tags
  properties: {
    createMode: recoverVault ? 'recover' : 'default'
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: 'Disabled'
    networkAcls: { defaultAction: 'Deny', bypass: 'None' }
  }
}

resource keepSignIn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, appIdentity.id, secretsOfficerRole)
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsOfficerRole)
  }
}

resource vaultLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: vault
  name: 'studio'
  properties: { workspaceId: logs.id, logs: [ { category: 'AuditEvent', enabled: true } ] }
}

resource vaultZone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: 'privatelink.vaultcore.azure.net'
  location: 'global'
  tags: tags

  resource link 'virtualNetworkLinks' = {
    name: 'studio'
    location: 'global'
    properties: {
      registrationEnabled: false
      virtualNetwork: { id: vnet.id }
    }
  }
}

resource vaultEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'pe-vault-${suffix}'
  location: location
  tags: tags
  properties: {
    subnet: { id: '${vnet.id}/subnets/snet-endpoints' }
    privateLinkServiceConnections: [
      {
        name: 'vault'
        properties: {
          privateLinkServiceId: vault.id
          groupIds: [ 'vault' ]
        }
      }
    ]
  }

  resource dns 'privateDnsZoneGroups' = {
    name: 'default'
    properties: {
      privateDnsZoneConfigs: [
        {
          name: 'vault'
          properties: { privateDnsZoneId: vaultZone.id }
        }
      ]
    }
  }
}

// ---- Where the apps run ---------------------------------------------------------------------------------------------

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-studio-${suffix}'
  location: location
  tags: tags
  properties: {
    vnetConfiguration: {
      infrastructureSubnetId: '${vnet.id}/subnets/snet-apps'
      internal: false
    }
    workloadProfiles: [ { name: 'Consumption', workloadProfileType: 'Consumption' } ]
    appLogsConfiguration: { destination: 'azure-monitor' }
  }
}

resource environmentLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: environment
  name: 'studio'
  properties: { workspaceId: logs.id, logs: appLogs }
}

// Has no public address at all. Only the network can reach what runs here.
resource privateEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' = if (privateSystem) {
  name: 'cae-private-${suffix}'
  location: location
  tags: tags
  properties: {
    vnetConfiguration: {
      infrastructureSubnetId: '${vnet.id}/subnets/snet-private'
      internal: true
    }
    workloadProfiles: [ { name: 'Consumption', workloadProfileType: 'Consumption' } ]
    appLogsConfiguration: { destination: 'azure-monitor' }
  }
}

resource privateEnvironmentLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (privateSystem) {
  scope: privateEnvironment
  name: 'studio'
  properties: { workspaceId: logs.id, logs: appLogs }
}

module privateNames 'private-dns.bicep' = if (privateSystem) {
  name: 'studio-private-names'
  params: {
    zoneName: privateEnvironment!.properties.defaultDomain
    address: privateEnvironment!.properties.staticIp
    vnetId: vnet.id
    tags: tags
  }
}

// ---- Gateways --------------------------------------------------------------------------------------------------------

// Outbound network integration is still a preview. The gateway is free for the first 10,000 requests a month in a
// subscription, then costs 500 USD a month (billing starts on January 1, 2027).
#disable-next-line BCP081
resource gateway 'Microsoft.ApiManagement/aigateways@2026-11-01' = {
  name: 'aigw-studio-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Standard' }
  identity: {
    type: 'SystemAssigned, UserAssigned'
    userAssignedIdentities: { '${gatewayIdentity.id}': {} }
  }
  properties: {
    backend: { subnet: { id: '${vnet.id}/subnets/snet-gateway' } }
  }
}

// A second gateway that Agent 365 can't take in, for the path that shows what a gateway does by itself. The first million
// calls a month are free. Sweden Central is the only region of the AI Gateway without this tier.
resource apim 'Microsoft.ApiManagement/service@2024-05-01' = if (apiManagement) {
  name: 'apim-classic-${suffix}'
  location: location == 'swedencentral' ? 'northeurope' : location
  tags: tags
  sku: { name: 'Consumption', capacity: 0 }
  // With this identity it signs in to a system as each person, without a stored secret.
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${gatewayIdentity.id}': {} }
  }
  properties: {
    publisherName: 'Copilot Connector Studio'
    publisherEmail: contactEmail
  }
}

output registryName string = registry.name
output registryServer string = registry.properties.loginServer
output pullIdentityId string = pullIdentity.id
output appIdentityId string = appIdentity.id
output appIdentityClientId string = appIdentity.properties.clientId
output appIdentityPrincipalId string = appIdentity.properties.principalId
output demoIdentityId string = demoIdentity.id
output demoIdentityClientId string = demoIdentity.properties.clientId
output demoIdentityPrincipalId string = demoIdentity.properties.principalId
output gatewayIdentityClientId string = gatewayIdentity.properties.clientId
output gatewayIdentityPrincipalId string = gatewayIdentity.properties.principalId
output cosmosEndpoint string = cosmos.properties.documentEndpoint
output vaultUrl string = vault.properties.vaultUri
output logWorkspaceId string = logs.properties.customerId
output insightsId string = insights.id
output environmentId string = environment.id
output environmentDomain string = environment.properties.defaultDomain
output privateEnvironmentId string = privateSystem ? privateEnvironment.id : ''
output privateEnvironmentDomain string = privateSystem ? privateEnvironment!.properties.defaultDomain : ''
output gatewayId string = gateway.id
output gatewayName string = gateway.name
output gatewayPrincipalId string = gateway.identity.principalId
output gatewayHost string = gateway.properties.frontend.defaultHostname
