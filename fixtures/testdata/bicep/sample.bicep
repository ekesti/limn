// Azure Bicep infrastructure template
targetScope = 'resourceGroup'

/* Multi-line comment describing parameters */
metadata description = 'Storage and web app stack'

type storageSku = 'Standard_LRS' | 'Standard_GRS'

@description('Deployment region')
@allowed([
  'eastus'
  'westeurope'
])
param location string = resourceGroup().location

@minLength(3)
@maxLength(24)
param appName string

param enableHttps bool = true
param instanceCount int = 2
param tags object = {
  env: 'prod'
  managedBy: 'bicep'
}

var prefix = '${appName}-${location}'
var notes = '''
Multiline raw string
with 'quotes' and ${not_interpolated}
'''

func makeStorageName(base string, suffix int) string => '${base}${suffix}'

resource existingVnet 'Microsoft.Network/virtualNetworks@2023-05-01' existing = {
  name: '${prefix}-vnet'
}

resource storage 'Microsoft.Storage/storageAccounts@2023-01-01' = [
  for i in range(0, instanceCount): if (enableHttps) {
    name: makeStorageName(appName, i)
    location: location
    sku: {
      name: 'Standard_LRS'
    }
    kind: 'StorageV2'
    properties: {
      supportsHttpsTrafficOnly: enableHttps
      minimumTlsVersion: 'TLS1_2'
    }
    tags: tags
  }
]

output primaryEndpoint string = storage[0].properties.primaryEndpoints.blob
output emptyVal object = null
