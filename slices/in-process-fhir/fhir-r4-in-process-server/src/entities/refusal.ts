import type { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { Data, Option } from 'effect'

import { bodyOnlyResponse, type FhirResponse } from './fhir-exchange.ts'
import { ExpectedVersion } from './interaction.ts'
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
  /** The body is not the resource, Bundle or form the interaction takes, or a form's address has parameters too. `400`. */
  MalformedBody: { readonly diagnostics: string }
  /** An update's body names no id, where it must carry the one its address names. `400`. */
  UnidentifiedUpdate: { readonly literalReference: StoredResource.LiteralReference }
  /** An update's body names another type than its address, or another id. `400`. */
  AddressMismatch: {
    readonly literalReference: StoredResource.LiteralReference
    readonly resourceType: string
    readonly id: string
  }
  /** `If-Match` is neither the entity tag of a version, `W/"3"` or `"3"`, nor `*`. `412`. */
  MalformedIfMatch: { readonly ifMatch: string }
  /** `If-Match` named a version the stored resource is not at, or nothing is stored. `412`. */
  VersionConflict: {
    readonly literalReference: StoredResource.LiteralReference
    readonly expected: ExpectedVersion
    readonly stored: Option.Option<StoredResource.VersionId>
  }
  /** The search names a parameter (or sort key) the type's table lacks. `400`. */
  UnsupportedSearchParameter: { readonly resourceType: string; readonly name: string }
  /** A search parameter's value is not one its kind can read. `400`. */
  MalformedSearchValue: { readonly name: string; readonly value: string }
  /** A Bundle's entry names no address, as one submitting another Bundle does not. `400`. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  UnaddressedEntry: Record<never, never>
  /** A transaction writes one resource twice. Its second write is refused, and so the transaction. */
  WrittenTwice: { readonly literalReference: StoredResource.LiteralReference }
  /** A transaction's entry asks nothing the server has, so none of its entries were applied. The entry's own status and code. */
  TransactionEntryUnreadable: { readonly entryIndex: number; readonly refusal: Refusal }
  /** A transaction's entry was refused as it was applied, so none of its entries were. `400`, whatever the entry's own status. */
  TransactionEntryRefused: { readonly entryIndex: number; readonly refusal: Refusal }
}>

const {
  NotFound,
  UnknownTarget,
  UnsupportedMethod,
  MalformedBody,
  UnidentifiedUpdate,
  AddressMismatch,
  MalformedIfMatch,
  VersionConflict,
  UnsupportedSearchParameter,
  MalformedSearchValue,
  UnaddressedEntry,
  WrittenTwice,
  TransactionEntryUnreadable,
  TransactionEntryRefused,
  $is: is,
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

/** The version an `If-Match` names, as a diagnostic names it. */
const expectedVersionNamed: (expected: ExpectedVersion) => string = ExpectedVersion.$match({
  AnyStored: () => 'any stored version',
  Exactly: ({ versionId }) => `version ${versionId}`,
})

const answerOf = (refusal: Refusal): Answer =>
  match(refusal, {
    NotFound: ({ literalReference }) => ({
      status: 404,
      code: 'not-found',
      diagnostics: `Nothing is stored at ${literalReference}`,
    }),
    UnknownTarget: ({ method, target }) => ({
      status: 404,
      code: 'not-supported',
      diagnostics: `${method} ${targetNamed(target)} names no resource type or interaction this server has`,
    }),
    UnsupportedMethod: ({ method, target }) => ({
      status: 405,
      code: 'not-supported',
      diagnostics: `This server takes no ${method} at ${targetNamed(target)}`,
    }),
    MalformedBody: ({ diagnostics }) => ({ status: 400, code: 'invalid', diagnostics }),
    UnidentifiedUpdate: ({ literalReference }) => ({
      status: 400,
      code: 'required',
      diagnostics: `An update of ${literalReference} carries that id in its body, and this body names none`,
    }),
    AddressMismatch: ({ literalReference, resourceType, id }) => ({
      status: 400,
      code: 'invalid',
      diagnostics: `The body is ${resourceType}/${id}, not the ${literalReference} it was sent to`,
    }),
    MalformedIfMatch: ({ ifMatch }) => ({
      status: 412,
      code: 'conflict',
      diagnostics: `If-Match ${ifMatch} is not the entity tag of a version`,
    }),
    VersionConflict: ({ literalReference, expected, stored }) => ({
      status: 412,
      code: 'conflict',
      diagnostics: Option.match(stored, {
        onNone: () =>
          `If-Match names ${expectedVersionNamed(expected)}, and nothing is stored at ${literalReference}`,
        onSome: (version) =>
          `If-Match names ${expectedVersionNamed(expected)}, and ${literalReference} is at version ${version}`,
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
    UnaddressedEntry: () => ({
      status: 400,
      code: 'value',
      diagnostics: 'The entry has an empty request.url',
    }),
    WrittenTwice: ({ literalReference }) => ({
      status: 400,
      code: 'processing',
      diagnostics: `An entry before it writes ${literalReference} too`,
    }),
    TransactionEntryUnreadable: ({ entryIndex, refusal: entryRefusal }) => {
      const { status, code, diagnostics } = answerOf(entryRefusal)
      return { status, code, diagnostics: `Entry ${entryIndex}: ${diagnostics}` }
    },
    TransactionEntryRefused: ({ entryIndex, refusal: entryRefusal }) => ({
      status: 400,
      code: 'processing',
      diagnostics: `Transaction failed at entry ${entryIndex}: ${answerOf(entryRefusal).diagnostics}`,
    }),
  })

/** The HTTP status `refusal` is answered under. */
const statusOf = (refusal: Refusal): number => answerOf(refusal).status

/** `refusal` as the `OperationOutcome` the client reads: one `error` issue, its code, and why in `details`, where HFS says it. */
const operationOutcomeOf = (refusal: Refusal): OperationOutcome => {
  const { code, diagnostics } = answerOf(refusal)
  return {
    resourceType: 'OperationOutcome',
    issue: [{ severity: 'error', code, details: { text: diagnostics } }],
  }
}

/** `refusal` as the server answers it: its `OperationOutcome` under its status. */
const responseOf = (refusal: Refusal): FhirResponse =>
  bodyOnlyResponse(statusOf(refusal), operationOutcomeOf(refusal))

export {
  AddressMismatch,
  is,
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
  TransactionEntryUnreadable,
  type Refusal as Type,
  UnaddressedEntry,
  UnidentifiedUpdate,
  UnknownTarget,
  UnsupportedMethod,
  UnsupportedSearchParameter,
  VersionConflict,
  WrittenTwice,
}
