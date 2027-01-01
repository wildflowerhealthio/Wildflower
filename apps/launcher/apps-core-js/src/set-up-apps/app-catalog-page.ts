/**
 * The App Catalog's own address, opened for the signed-in server: where
 * apps are added to it when the App Catalog isn't set up there to launch.
 * Opened with `?iss=`, the App Catalog signs in to that server itself.
 */

import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { Effect } from 'effect'

import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'

/** The App Catalog's public page, opened for the server at `fhirBaseUrl`. */
const appCatalogPageFor = (fhirBaseUrl: string): string => {
  const page = new URL(sectionUrl('appCatalog'))
  page.search = new URLSearchParams({ iss: fhirBaseUrl }).toString()
  return page.href
}

/** The App Catalog's public page, opened for the signed-in server. */
const signedInAppCatalogPage: Effect.Effect<string, never, SignedInFhirBase> = Effect.map(
  signedInFhirBaseUrl,
  appCatalogPageFor
)

export { appCatalogPageFor, signedInAppCatalogPage }
