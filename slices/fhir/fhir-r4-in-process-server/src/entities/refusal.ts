import type { Data } from 'effect'

import type * as StoredResource from './stored-resource.ts'

/**
 * Why the server did not do what a request asked. Each is answered as an
 * `OperationOutcome` under its HTTP status, never as an empty or partial
 * success.
 *
 * @packageDocumentation
 */

type Refusal = Data.TaggedEnum<{
  /** Nothing is stored at the address read. `404`. */
  NotFound: { readonly literalReference: StoredResource.LiteralReference }
  /** The method and target name no interaction the server has. `404` for an unknown target, `405` for a method it lacks. */
  UnsupportedInteraction: { readonly method: string; readonly target: string }
  /** The body is not the resource, Bundle or form the interaction takes. `400`. */
  MalformedBody: { readonly diagnostics: string }
  /** An update's body names another type or id than its address. `400`. */
  AddressMismatch: {
    readonly literalReference: StoredResource.LiteralReference
    readonly resourceType: string
    readonly id: string | null
  }
  /** `If-Match` named a version the stored resource is no longer at. `412`. */
  VersionConflict: {
    readonly literalReference: StoredResource.LiteralReference
    readonly expected: StoredResource.VersionId
    readonly stored: StoredResource.VersionId
  }
  /** The search names a parameter (or sort key) the type's table lacks. `400`. */
  UnsupportedSearchParameter: { readonly resourceType: string; readonly name: string }
  /** A search parameter's value is not one its kind can read. `400`. */
  MalformedSearchValue: { readonly name: string; readonly value: string }
  /** A transaction's entry was refused, so none of its entries were applied. `400`. */
  TransactionEntryRefused: { readonly entryIndex: number; readonly refusal: Refusal }
}>

declare const Refusal: Data.TaggedEnum.Constructor<Refusal>

/** The HTTP status `refusal` is answered under. */
declare const statusOf: (refusal: Refusal) => number

/** `refusal` as the `OperationOutcome` the client reads: one `error` issue, its code and diagnostics. */
declare const operationOutcomeOf: (refusal: Refusal) => unknown

export { operationOutcomeOf, Refusal, statusOf, type Refusal as Type }
