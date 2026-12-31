import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { AppCatalog } from '../index.ts'
import {
  CatalogAppStanding,
  catalogAppStandingAmong,
  RequestedRegistration,
  requestedRegistrationOf,
} from './index.ts'

// Wildflower's own catalog, as published.
import publishedCatalogJson from '../../../../apps/app-catalog/app-catalog-web/public/apps.json' with { type: 'json' }

const publishedApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(publishedCatalogJson)

const appNamed = (name: string): AppCatalog.App => {
  const app = publishedApps.find((publishedApp) => publishedApp.name === name)
  if (app === undefined) throw new Error(`the catalog has no ${name}`)
  return app
}

const medications = appNamed('Wildflower Medications')
const pebble = appNamed('FHIR Sync for Pebble')
const { preassignedCredentials, ...withoutCredentials } = medications
const clientId = preassignedCredentials?.clientId ?? ''

describe('catalogAppStandingAmong', () => {
  it('finds the app’s client by its client id, and reads which entry it was registered for', () => {
    const { clientMetadata } = Option.getOrThrow(
      Option.liftPredicate(RequestedRegistration.$is('Requested'))(
        requestedRegistrationOf(medications)
      )
    )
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
      catalogAppStandingAmong(held, { ...withoutCredentials, registrationModes: [] }),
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
