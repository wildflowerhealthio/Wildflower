/**
 * The catalog's registration of each app this repository builds, held to the
 * app itself: a server registers the app from its entry, so a scope or
 * client id changed in one place alone would send its sign-in to the Owner
 * with a warning. No entry, of this catalog or of the one a server publishes
 * of its own apps, is one that adding isn't offered for.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  RequestedRegistration,
  requestedRegistrationOf,
  startsFromItsOwnApp,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { Array, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import serverCatalogJson from '../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }
import catalogJson from '../public/apps.json' with { type: 'json' }

// Static `?raw` imports, so CI runs this test when any of these files changes.
/* oxlint-disable import/default -- `?raw` gives a module's text as its default export */
import assistantConfig from '../../../assistant/assistant-web/src/config.ts?raw'
import derivationConfig from '../../../derivation/derivation-web/src/config.ts?raw'
import pebbleConfig from '../../../fhir-sync-pebble/fhir-sync-pebble-web/src/config.ts?raw'
import importerConfig from '../../../importer-web/src/config.ts?raw'
import medicationsConfig from '../../../medications/medications-web/src/config.ts?raw'
import ohifConfig from '../../../ohif-viewer-web/config/app-config.js?raw'
import plotsConfig from '../../../plots/plots-web/src/config.ts?raw'
import strengthConfig from '../../../strength/strength-web/src/config.ts?raw'
import syntheticDataConfig from '../../../synthetic-data/synthetic-data-web/src/config.ts?raw'
/* oxlint-enable import/default */

/** The source text that names each app's client id and scopes, by the app's name in the catalog. */
const CONFIG_BY_APP_NAME: Readonly<Record<string, string>> = {
  'Wildflower Medications': medicationsConfig,
  'Wildflower Plots': plotsConfig,
  'Wildflower Assistant': assistantConfig,
  'Wildflower Derivation': derivationConfig,
  'FHIR Sync for Pebble': pebbleConfig,
  'Wildflower Strength': strengthConfig,
  'Wildflower Importer': importerConfig,
  'Wildflower Synthetic Data Loader': syntheticDataConfig,
  'Wildflower Imaging (OHIF)': ohifConfig,
}

const catalog = Schema.decodeUnknownSync(AppCatalog.Catalog)(catalogJson)

const wildflowerApps = Array.filter(
  catalog,
  ({ publisher }) => publisher.id === AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID
)

describe('the registration of each Wildflower app', () => {
  it('should cover every Wildflower app in the catalog', () => {
    expect(wildflowerApps.map(({ name }) => name).toSorted()).toEqual(
      Object.keys(CONFIG_BY_APP_NAME).toSorted()
    )
  })

  it.each(wildflowerApps.map((app) => [app.name, app] as const))(
    'should name the client id and the scopes %s signs in with',
    (name, { preassignedCredentials, scopes }) => {
      const config = CONFIG_BY_APP_NAME[name]
      expect(config).toContain(`'${preassignedCredentials?.clientId}'`)
      expect(config).toContain(`'${scopes?.join(' ')}'`)
    }
  )
})

const serverCatalog = Schema.decodeUnknownSync(AppCatalog.Catalog, {
  onExcessProperty: 'error',
})(serverCatalogJson)

describe('the registration each entry asks a server for', () => {
  it.each([
    ['this catalog', catalog],
    ['the catalog a server publishes of its own apps', serverCatalog],
  ])('should never be one adding isn’t offered for, in %s', (_which, apps) => {
    expect(
      apps
        .filter((app) => RequestedRegistration.$is('Incomplete')(requestedRegistrationOf(app)))
        .map(({ name }) => name)
    ).toEqual([])
  })

  it('should name the apps that start from their own app', () => {
    expect(catalog.filter(startsFromItsOwnApp).map(({ name }) => name)).toEqual([
      'FHIR Sync for Pebble',
    ])
  })
})

describe('the catalog a Wildflower server publishes of its own apps', () => {
  it('should be a HALO catalog with nothing the schema doesn’t know', () => {
    expect(serverCatalog.map(({ name }) => name)).toEqual([
      'Wildflower App Catalog',
      'Wildflower Server Docs',
    ])
  })
})
