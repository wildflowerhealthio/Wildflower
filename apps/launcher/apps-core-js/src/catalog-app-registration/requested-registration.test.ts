import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ClientRegistration } from '../http-api-definition/index.ts'
import { clientMetadataIfPreassigned, WILDFLOWER_CATALOG_SOURCE } from '../index.ts'

/** The catalog this build carries: every entry is a real one. */
const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

const encodeClientMetadata = Schema.encodeSync(ClientRegistration.ClientMetadataSchema)

/**
 * A catalog entry, from the bundled catalog, with its scopes and redirect
 * URIs each kept, trimmed or left out, and sometimes without credentials.
 */
const anyApp: fc.Arbitrary<AppCatalog.App> = fc
  .record({
    app: fc.constantFrom(...bundledApps),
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

describe('clientMetadataIfPreassigned', () => {
  it('asks for the registration a catalog entry carries, as RFC 7591 metadata', () => {
    const medications = bundledApps.find(({ name }) => name === 'Wildflower Medications')
    expect(medications).toBeDefined()
    if (medications === undefined) return

    expect(clientMetadataIfPreassigned(medications).pipe(Option.map(encodeClientMetadata))).toEqual(
      Option.some({
        client_id: '9769f8b274370708d0d3ebb2e3e59b7c',
        redirect_uris: ['https://medications.wildflowerhealth.io/'],
        grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'none',
        client_name: 'Wildflower Medications',
        scope:
          'launch openid fhirUser system/MedicationRequest.rs system/Medication.rs system/Patient.rs',
        software_id: medications.id,
      })
    )
  })

  it('copies every field from the entry, and asks for nothing when it carries no credentials', () => {
    fc.assert(
      fc.property(anyApp, (app) => {
        const expected = Option.fromNullable(app.preassignedCredentials).pipe(
          Option.map((credentials) => ({
            client_id: credentials.clientId,
            ...(credentials.redirectUris === undefined
              ? {}
              : { redirect_uris: credentials.redirectUris }),
            grant_types: credentials.grantTypes,
            token_endpoint_auth_method: credentials.tokenEndpointAuthMethod,
            client_name: app.name,
            ...(app.scopes === undefined ? {} : { scope: app.scopes.join(' ') }),
            software_id: app.id,
          }))
        )
        expect(clientMetadataIfPreassigned(app).pipe(Option.map(encodeClientMetadata))).toEqual(
          expected
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('keeps every scope apart, so splitting the scope string gives the entry’s scopes back', () => {
    fc.assert(
      fc.property(anyApp, (app) => {
        const scopes = clientMetadataIfPreassigned(app).pipe(
          Option.flatMap(({ scope }) => scope),
          Option.map((scope) => (scope === '' ? [] : scope.split(' ')))
        )
        expect(scopes).toEqual(
          app.preassignedCredentials === undefined ? Option.none() : Option.fromNullable(app.scopes)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
