/**
 * How FHIR R4 uses HTTP, as plain values: what the specification's RESTful
 * API page says of a status line and an entity tag, for a client and a server
 * alike. Nothing here sends or receives a request, so it imports no
 * `@effect/platform`.
 *
 * @packageDocumentation
 */
export * as ETag from './e-tag.ts'
export * as HttpStatus from './http-status.ts'
