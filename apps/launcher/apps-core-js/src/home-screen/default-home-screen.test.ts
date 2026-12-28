import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
  makeDefaultHomeScreen,
  HomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

describe('defaultAppsOf', () => {
  it('is every bundled app of Wildflower’s the launcher can launch, in the catalog’s order', () => {
    expect(defaultAppsOf(bundledApps).map(({ app }) => app.name)).toEqual([
      'Wildflower Medications',
      'Wildflower Plots',
      'Wildflower Assistant',
      'Wildflower Derivation',
      'Wildflower Strength',
      'Wildflower Importer',
      'Wildflower Synthetic Data Loader',
      'Wildflower Imaging (OHIF)',
    ])
  })

  it('leaves out another publisher’s app, however launchable', () => {
    const [medications] = bundledApps
    if (medications === undefined) throw new Error('the bundled catalog is empty')
    expect(
      defaultAppsOf([
        {
          ...medications,
          publisher: { id: 'e875df0c-0b0d-4279-88db-099ce6e4c059', name: 'Wildflower Health' },
        },
      ])
    ).toEqual([])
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

describe('makeDefaultHomeScreen', () => {
  it('shows each default app as an app of its catalog, with its name', () => {
    const defaultApps = defaultAppsOf(bundledApps)
    expect(makeDefaultHomeScreen(WILDFLOWER_CATALOG_SOURCE.baseUrl, defaultApps)).toEqual(
      HomeScreen.make(
        defaultApps.map(({ app }) => ({
          type: 'catalog-app',
          catalog: 'https://app-catalog.wildflowerhealth.io/',
          id: app.id,
          name: Option.some(app.name),
        }))
      )
    )
  })
})
