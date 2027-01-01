import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array, FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { AppCatalog } from '../index.ts'

import { catalogEntries, medications, withoutLaunchUrl } from './catalog-entries.test-helpers.ts'
import * as ClientRegistration from './client-registration.ts'
import { RequestedRegistration, requestedRegistrationOf } from './index.ts'

const encodeClientMetadata = Schema.encodeSync(ClientRegistration.ClientMetadataSchema)

/**
 * A catalog entry, from the sample entries, with its scopes and redirect
 * URIs each kept, trimmed or left out, and sometimes without credentials.
 */
const anyApp: fc.Arbitrary<AppCatalog.App> = fc
  .record({
    app: fc.constantFrom(...catalogEntries),
    keepsCredentials: fc.boolean(),
    keptScopes: fc.option(fc.nat(), { nil: undefined }),
    keepsRedirectUris: fc.boolean(),
  })
  .map(({ app, keepsCredentials, keptScopes, keepsRedirectUris }) => {
    const { preassignedCredentials, scopes, ...rest } = app
    const credentials =
      preassignedCredentials === undefined || keepsRedirectUris
        ? preassignedCredentials
        : { ...preassignedCredentials, redirectUris: undefined }
    return {
      ...rest,
      ...(keptScopes === undefined ? {} : { scopes: Array.take(scopes ?? [], keptScopes) }),
      ...(keepsCredentials && credentials !== undefined
        ? { preassignedCredentials: credentials }
        : {}),
    }
  })

/** What `requestedRegistrationOf` gives, with the metadata as it goes on the wire. */
const encodedRequestOf = (app: AppCatalog.App): unknown =>
  RequestedRegistration.$match(requestedRegistrationOf(app), {
    NoneInAdvance: () => 'NoneInAdvance',
    Incomplete: () => 'Incomplete',
    Requested: ({ clientMetadata }) => encodeClientMetadata(clientMetadata),
  })

/** What an entry asks for, written out from its fields as the server reads them. */
const expectedRequestOf = (app: AppCatalog.App): unknown => {
  const credentials = app.preassignedCredentials
  if (credentials === undefined) return 'NoneInAdvance'
  if (credentials.redirectUris === undefined) return 'Incomplete'
  return {
    client_id: credentials.clientId,
    redirect_uris: credentials.redirectUris,
    grant_types: credentials.grantTypes,
    token_endpoint_auth_method: credentials.tokenEndpointAuthMethod,
    client_name: app.name,
    ...(app.scopes === undefined ? {} : { scope: app.scopes.join(' ') }),
    software_id: app.id,
    ...(app.launchUrl === undefined ? {} : { initiate_login_uri: app.launchUrl }),
    logo_uri: app.iconUrl,
  }
}

describe('requestedRegistrationOf', () => {
  it('asks for the registration a catalog entry carries, as RFC 7591 metadata', () => {
    expect(encodedRequestOf(medications)).toEqual({
      client_id: '9769f8b274370708d0d3ebb2e3e59b7c',
      redirect_uris: ['https://medications.wildflowerhealth.io/'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
      client_name: 'Wildflower Medications',
      scope:
        'launch openid fhirUser system/MedicationRequest.rs system/Medication.rs system/Patient.rs',
      software_id: medications.id,
      initiate_login_uri: 'https://medications.wildflowerhealth.io/',
      logo_uri: 'https://app-catalog.wildflowerhealth.io/images/icons/medications.png',
    })
  })

  it('copies every field from the entry, and asks for nothing it can’t send', () => {
    fc.assert(
      fc.property(anyApp, (app) => {
        expect(encodedRequestOf(app)).toEqual(expectedRequestOf(app))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it.each(['.', '..'])(
    'reads a client id of %j, which would rewrite the endpoint’s path, as incomplete',
    (clientId) => {
      const { preassignedCredentials } = medications
      if (preassignedCredentials === undefined) throw new Error('Medications has no credentials')
      expect(
        encodedRequestOf({
          ...medications,
          preassignedCredentials: { ...preassignedCredentials, clientId },
        })
      ).toBe('Incomplete')
    }
  )

  it.each(['\t', '\n', ' ', '\u0085', '\u00a0'])(
    'reads a scope holding %j, which the server would split into two scopes, as incomplete',
    (whitespace) => {
      expect(
        encodedRequestOf({
          ...medications,
          scopes: [`patient/Observation.rs?x${whitespace}system/*.cruds`],
        })
      ).toBe('Incomplete')
    }
  )

  it('leaves initiate_login_uri out for an entry with no launchUrl', () => {
    expect(encodedRequestOf(withoutLaunchUrl)).toEqual({
      client_id: 'nightly-summary',
      redirect_uris: ['https://summary.example/callback'],
      grant_types: ['authorization_code'],
      token_endpoint_auth_method: 'none',
      client_name: 'Nightly Summary',
      scope: 'launch openid system/Observation.rs',
      software_id: withoutLaunchUrl.id,
      logo_uri: withoutLaunchUrl.iconUrl,
    })
  })

  it.each(['https://app.example/launch#/start', 'https://app.example/launch#'])(
    'reads a launchUrl of %j, whose fragment the server refuses, as incomplete',
    (launchUrl) => {
      expect(
        encodedRequestOf({
          ...medications,
          launchUrl: Schema.decodeSync(AppCatalog.LaunchUrl)(launchUrl),
        })
      ).toBe('Incomplete')
    }
  )

  it('sends a launchUrl whose query holds an escaped #, which is no fragment', () => {
    const app = {
      ...medications,
      launchUrl: Schema.decodeSync(AppCatalog.LaunchUrl)('https://app.example/launch?at=%23top'),
    }
    expect(encodedRequestOf(app)).toEqual(expectedRequestOf(app))
  })
})
