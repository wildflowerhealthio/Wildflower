/**
 * `app-catalog-core-js/registration` — adding a catalog app to a server and
 * removing it, at the server's client registration endpoint (RFC 7591 and
 * 7592): the registration an app's entry asks for, what adding it trusts it
 * with, where it stands with the server, why an add or remove failed, and the
 * endpoint's `HttpApi` and client. The composing app provides the
 * `HttpClient` that carries its session.
 */

export { addCatalogApp, readCatalogAppStanding, removeCatalogApp } from './catalog-app-changes.ts'
export { addFailureReasonOf, removeFailureReasonOf } from './change-failure-reasons.ts'
export type { ChangeFailureReason } from './change-failure-reasons.ts'
export {
  CatalogAppStanding,
  standingOfStoredClient,
  startsFromItsOwnApp,
} from './catalog-app-standing.ts'
export { ClientRegistrationApi } from './client-registration-api.ts'
export { ClientRegistrationHttpApiClient } from './client-registration-http-api-client.ts'
export * as ClientRegistration from './client-registration.ts'
export { RequestedRegistration, requestedRegistrationOf } from './requested-registration.ts'
export { catalogAppStandingAmong } from './standing-among-clients.ts'
export type { ListedClient } from './standing-among-clients.ts'
export { whatAddingTrustsOf } from './what-adding-trusts.ts'
export type { WhatAddingTrusts } from './what-adding-trusts.ts'
