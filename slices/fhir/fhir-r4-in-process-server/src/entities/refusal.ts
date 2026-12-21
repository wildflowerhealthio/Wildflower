import type { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { Data, Option } from 'effect'

import { bodyOnlyResponse, type FhirResponse } from './fhir-exchange.ts'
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
  /** The target names no resource type, or no interaction under one: `Foo/1`, `Patient/1/_history`. `404`. */
  UnknownTarget: { readonly method: string; readonly target: string }
  /** The target is one the server has, but not under this method: `DELETE Patient/1`. `405`. */
  UnsupportedMethod: { readonly method: string; readonly target: string }
  /** The body is not the resource, Bundle or form the interaction takes. `400`. */
  MalformedBody: { readonly diagnostics: string }
  /** An update's body names another type or id than its address. `400`. */
  AddressMismatch: {
    readonly literalReference: StoredResource.LiteralReference
    readonly resourceType: string
    readonly id: string | null
  }
  /** `If-Match` is not the entity tag of a version: `W/"3"` or `"3"`. `400`. */
  MalformedIfMatch: { readonly ifMatch: string }
  /** `If-Match` named a version the stored resource is not at, or nothing is stored. `412`. */
  VersionConflict: {
    readonly literalReference: StoredResource.LiteralReference
    readonly expected: StoredResource.VersionId
    readonly stored: Option.Option<StoredResource.VersionId>
  }
  /** The search names a parameter (or sort key) the type's table lacks. `400`. */
  UnsupportedSearchParameter: { readonly resourceType: string; readonly name: string }
  /** A search parameter's value is not one its kind can read. `400`. */
  MalformedSearchValue: { readonly name: string; readonly value: string }
  /** A transaction's entry was refused, so none of its entries were applied. The entry's own status. */
  TransactionEntryRefused: { readonly entryIndex: number; readonly refusal: Refusal }
}>

const {
  NotFound,
  UnknownTarget,
  UnsupportedMethod,
  MalformedBody,
  AddressMismatch,
  MalformedIfMatch,
  VersionConflict,
  UnsupportedSearchParameter,
  MalformedSearchValue,
  TransactionEntryRefused,
  $match: match,
} = Data.taggedEnum<Refusal>()

/** An OperationOutcome as the client reads it. */
type OperationOutcome = typeof Bundle.OperationOutcomeSchema.Encoded

/** What a refusal is answered with: its status, and its one issue's code (R4 `IssueType`) and diagnostics. */
interface Answer {
  readonly status: number
  readonly code: string
  readonly diagnostics: string
}

/** The base, which a target names as the empty string, as a diagnostic names it. */
const targetNamed = (target: string): string => (target === '' ? 'the base' : target)

const answerOf = (refusal: Refusal): Answer =>
  match(refusal, {
    NotFound: ({ literalReference }) => ({
      status: 404,
      code: 'not-found',
      diagnostics: `Nothing is stored at ${literalReference}`,
    }),
    UnknownTarget: ({ method, target }) => ({
      status: 404,
      code: 'not-found',
      diagnostics: `${method} ${targetNamed(target)} names no resource type or interaction this server has`,
    }),
    UnsupportedMethod: ({ method, target }) => ({
      status: 405,
      code: 'not-supported',
      diagnostics: `This server takes no ${method} at ${targetNamed(target)}`,
    }),
    MalformedBody: ({ diagnostics }) => ({ status: 400, code: 'structure', diagnostics }),
    AddressMismatch: ({ literalReference, resourceType, id }) => ({
      status: 400,
      code: 'invalid',
      diagnostics: `The body is ${resourceType}/${id ?? '(no id)'}, not the ${literalReference} it was sent to`,
    }),
    MalformedIfMatch: ({ ifMatch }) => ({
      status: 400,
      code: 'invalid',
      diagnostics: `If-Match ${ifMatch} is not the entity tag of a version`,
    }),
    VersionConflict: ({ literalReference, expected, stored }) => ({
      status: 412,
      code: 'conflict',
      diagnostics: Option.match(stored, {
        onNone: () =>
          `If-Match names version ${expected}, and nothing is stored at ${literalReference}`,
        onSome: (version) =>
          `If-Match names version ${expected}, and ${literalReference} is at version ${version}`,
      }),
    }),
    UnsupportedSearchParameter: ({ resourceType, name }) => ({
      status: 400,
      code: 'not-supported',
      diagnostics: `${resourceType} has no search parameter ${name} on this server`,
    }),
    MalformedSearchValue: ({ name, value }) => ({
      status: 400,
      code: 'invalid',
      diagnostics: `${value} is not a value ${name} is searched by`,
    }),
    TransactionEntryRefused: ({ entryIndex, refusal: entryRefusal }) => {
      const entryAnswer = answerOf(entryRefusal)
      return {
        ...entryAnswer,
        diagnostics: `Entry ${entryIndex}: ${entryAnswer.diagnostics}. No entry of the transaction was applied`,
      }
    },
  })

/** The HTTP status `refusal` is answered under. */
const statusOf = (refusal: Refusal): number => answerOf(refusal).status

/** `refusal` as the `OperationOutcome` the client reads: one `error` issue, its code and diagnostics. */
const operationOutcomeOf = (refusal: Refusal): OperationOutcome => {
  const { code, diagnostics } = answerOf(refusal)
  return { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code, diagnostics }] }
}

/** `refusal` as the server answers it: its `OperationOutcome` under its status. */
const responseOf = (refusal: Refusal): FhirResponse =>
  bodyOnlyResponse(statusOf(refusal), operationOutcomeOf(refusal))

export {
  AddressMismatch,
  MalformedBody,
  MalformedIfMatch,
  MalformedSearchValue,
  match,
  NotFound,
  type OperationOutcome,
  operationOutcomeOf,
  responseOf,
  statusOf,
  TransactionEntryRefused,
  type Refusal as Type,
  UnknownTarget,
  UnsupportedMethod,
  UnsupportedSearchParameter,
  VersionConflict,
}
