// For a tenant whose network doesn't reach into Cowork's environment yet: a network in each Azure region that the
// environment can run in, each with a subnet that is delegated to Microsoft, and the policy that offers those subnets
// to the environment. Setup connects them to the Studio's network and then joins the environment (apps/local/src/cowork.ts).
targetScope = 'resourceGroup'

param suffix string
param tags object = {}

@description('Where the policy lives. This is a Power Platform geography, such as unitedstates, not an Azure region.')
param geography string

@description('The Azure regions that Microsoft uses for that geography.')
@minLength(1)
@maxLength(2)
param regions array

var subnetName = 'snet-cowork'

// The default rules already refuse traffic from the internet. What may leave can be tightened here later.
resource rules 'Microsoft.Network/networkSecurityGroups@2024-05-01' = [
  for region in regions: {
    name: 'nsg-cowork-${suffix}-${region}'
    location: region
    tags: tags
    properties: { securityRules: [] }
  }
]

resource networks 'Microsoft.Network/virtualNetworks@2024-05-01' = [
  for (region, i) in regions: {
    name: 'vnet-cowork-${suffix}-${region}'
    location: region
    tags: tags
    properties: {
      addressSpace: { addressPrefixes: [ '10.${51 + i}.0.0/22' ] }
      subnets: [
        {
          // One environment needs 25 to 30 addresses. The range can't change once the environment uses it. Every
          // connection in the environment leaves from here, public ones included, so it needs a way out.
          name: subnetName
          properties: {
            addressPrefix: '10.${51 + i}.0.0/24'
            networkSecurityGroup: { id: rules[i].id }
            delegations: [
              { name: 'cowork', properties: { serviceName: 'Microsoft.PowerPlatform/enterprisePolicies' } }
            ]
            defaultOutboundAccess: true
          }
        }
      ]
    }
  }
]

resource policy 'Microsoft.PowerPlatform/enterprisePolicies@2020-10-30-preview' = {
  name: 'ep-studio-${suffix}'
  location: geography
  kind: 'NetworkInjection'
  tags: tags
  properties: {
    networkInjection: {
      virtualNetworks: [for (region, i) in regions: { id: networks[i].id, subnet: { name: subnetName } }]
    }
  }
}

output policyId string = policy.id
