import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
  defaultHomeScreenOf,
  HomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

describe('defaultAppsOf', () => {
  it('is every bundled app the launcher can launch, in the catalog’s order', () => {
    expect(defaultAppsOf(bundledApps).map(({ app }) => app.name)).toEqual([
      'Wildflower Medications',
      'Wildflower Plots',
      'Wildflower Assistant',
      'Wildflower Derivation',
      'Wildflower Strength',
      'Wildflower Importer',
      'Wildflower Synthetic Data Loader',
      'Wildflower Imaging (OHIF)',
      'SMART - PreciseHBR calculator',
      'Medication Viewer',
    ])
  })

  it('leaves out an app with no credentials, or ones it can’t send', () => {
    const [medications] = bundledApps
    if (medications === undefined) throw new Error('the bundled catalog is empty')
    const { preassignedCredentials: _credentials, ...withoutCredentials } = medications
    expect(
      defaultAppsOf([
        { ...withoutCredentials, registrationModes: [] },
        {
          ...medications,
          preassignedCredentials: {
            clientId: '..',
            grantTypes: ['authorization_code'],
            tokenEndpointAuthMethod: 'none',
            redirectUris: ['https://medications.wildflowerhealth.io/'],
          },
        },
      ])
    ).toEqual([])
  })
})

describe('defaultHomeScreenOf', () => {
  it('shows each default app as an app of its catalog', () => {
    const defaultApps = defaultAppsOf(bundledApps)
    expect(defaultHomeScreenOf(WILDFLOWER_CATALOG_SOURCE.baseUrl, defaultApps)).toEqual(
      HomeScreen.make(
        defaultApps.map(({ app }) => ({
          type: 'catalog-app',
          catalog: 'https://app-catalog.wildflowerhealth.io/',
          id: app.id,
        }))
      )
    )
  })
})
