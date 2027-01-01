import { describe, expect, it } from 'vite-plus/test'

import {
  medications,
  metadataOf,
  pebble,
  withoutCredentials,
} from './catalog-entries.test-helpers.ts'
import { CatalogAppStanding, catalogAppStandingAmong } from './index.ts'

const clientMetadata = metadataOf(medications)
const { client_id: clientId } = clientMetadata

describe('catalogAppStandingAmong', () => {
  it('finds the app’s client by its client id, and reads which entry it was registered for', () => {
    const another = { clientId: 'another-app', softwareId: medications.id }
    expect([
      catalogAppStandingAmong([another], medications),
      catalogAppStandingAmong([another, { clientId, softwareId: medications.id }], medications),
      catalogAppStandingAmong([{ clientId, softwareId: null }], medications),
      catalogAppStandingAmong([{ clientId, softwareId: pebble.id }], medications),
    ]).toEqual([
      CatalogAppStanding.NotAdded({ clientMetadata }),
      CatalogAppStanding.Added({ clientMetadata }),
      CatalogAppStanding.AddedOutsideCatalog({ clientMetadata }),
      CatalogAppStanding.HeldByAnotherApp({ softwareId: pebble.id }),
    ])
  })

  it('says why an app isn’t added in advance, whatever the server holds', () => {
    const held = [{ clientId, softwareId: medications.id }]
    expect([
      catalogAppStandingAmong(held, pebble),
      catalogAppStandingAmong(held, { ...withoutCredentials, id: medications.id }),
      catalogAppStandingAmong(held, {
        ...medications,
        preassignedCredentials: {
          clientId,
          grantTypes: ['authorization_code'],
          tokenEndpointAuthMethod: 'none',
        },
      }),
    ]).toEqual([
      CatalogAppStanding.StartsFromItsOwnApp(),
      CatalogAppStanding.ConfirmedAtFirstSignIn(),
      CatalogAppStanding.IncompleteEntry(),
    ])
  })
})
