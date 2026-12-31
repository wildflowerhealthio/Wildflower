import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { AppCatalog } from '../index.ts'

import { RequestedRegistration, requestedRegistrationOf, whatAddingTrustsOf } from './index.ts'

// Wildflower's own catalog, as published.
import publishedCatalogJson from '../../../../apps/app-catalog/app-catalog-web/public/apps.json' with { type: 'json' }

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(publishedCatalogJson)

const trustsOf = (name: string): ReturnType<typeof whatAddingTrustsOf> => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return RequestedRegistration.$match(requestedRegistrationOf(app), {
    NoneInAdvance: () => {
      throw new Error(`${name} asks for no registration`)
    },
    Incomplete: () => {
      throw new Error(`${name}'s entry is incomplete`)
    },
    Requested: ({ clientMetadata }) => whatAddingTrustsOf(clientMetadata),
  })
}

describe('whatAddingTrustsOf', () => {
  it('names where an app returns the Owner, and what it may ask for, in words', () => {
    expect(trustsOf('Wildflower Medications')).toEqual({
      returnHosts: ['medications.wildflowerhealth.io'],
      launchHostIfElsewhere: Option.none(),
      scopePhrases: [
        'know how the app was launched',
        'confirm who you are',
        'link to your patient record',
        'read and search Medication requests, for everyone on your server',
        'read and search Medication, for everyone on your server',
        'read and search Patient demographics, for everyone on your server',
      ],
    })
  })

  it('names no launch host for an app that also returns the Owner there', () => {
    expect(trustsOf('Medication Viewer')).toEqual({
      returnHosts: ['mitre.github.io'],
      launchHostIfElsewhere: Option.none(),
      scopePhrases: [
        'know how the app was launched',
        'confirm who you are',
        'link to your patient record',
        'read all medical record types, for one person',
      ],
    })
  })

  it('says what two scopes both let the app do once', () => {
    expect(
      whatAddingTrustsOf({
        client_id: 'id',
        redirect_uris: ['https://app.example/'],
        grant_types: ['authorization_code'],
        token_endpoint_auth_method: 'none',
        client_name: 'An app',
        scope: Option.some('patient/Observation.rs system/Observation.rs patient/Observation.rs'),
        software_id: 'entry',
        initiate_login_uri: Option.none(),
        logo_uri: 'https://app.example/logo.png',
      }).scopePhrases
    ).toEqual([
      'read and search Observations, for one person',
      'read and search Observations, for everyone on your server',
    ])
  })

  it('lists each return host once, and the launch host when it is none of them', () => {
    expect(
      whatAddingTrustsOf({
        client_id: 'id',
        redirect_uris: [
          'https://elsewhere.example/a',
          'https://elsewhere.example/b',
          'https://other.example:8443/c',
        ],
        grant_types: ['authorization_code'],
        token_endpoint_auth_method: 'none',
        client_name: 'An app',
        scope: Option.none(),
        software_id: 'entry',
        initiate_login_uri: Option.some('https://app.example/launch'),
        logo_uri: 'https://app.example/logo.png',
      })
    ).toEqual({
      returnHosts: ['elsewhere.example', 'other.example:8443'],
      launchHostIfElsewhere: Option.some('app.example'),
      scopePhrases: [],
    })
  })
})
