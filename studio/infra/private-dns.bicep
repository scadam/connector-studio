// Names for apps that have no public address. A private zone called exactly like the environment's domain makes every
// app in it resolve for this network, and for nobody else. It is a module because a resource can't be named after a
// value that Azure only knows once the environment exists.
param zoneName string
param address string
param vnetId string
param tags object = {}

resource zone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: zoneName
  location: 'global'
  tags: tags

  resource apps 'A' = {
    name: '*'
    properties: {
      ttl: 300
      aRecords: [ { ipv4Address: address } ]
    }
  }

  resource link 'virtualNetworkLinks' = {
    name: 'studio'
    location: 'global'
    properties: {
      registrationEnabled: false
      virtualNetwork: { id: vnetId }
    }
  }
}
