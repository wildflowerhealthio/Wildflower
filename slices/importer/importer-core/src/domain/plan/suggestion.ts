/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Data, type Option } from 'effect'

import type * as Difference from '../differences/difference.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * Why a record is suggested what it is. Every record has exactly one
 * reason: the strongest kind of match it has, then one question within
 * that kind.
 *
 * @remarks
 * The record has identity matches. Is one of them certain
 * (`RecordWithCandidates.certainIdentityMatchOf`)?
 * - `IdentityMatchCertain`: yes, and the record merges into it. It holds what
 *   that merge changes of the server record, found as the record is
 *   suggested: the `differences` of the record's resource from it, and the
 *   `identifiersAdded` that the resource carries and it lacks
 *   (`IdentifierUnion.missingFrom`), each with what has accumulated into it
 *   by then applied. A choice or an edit the reviewer makes since changes
 *   neither.
 * - `IdentityMatchNotCertain`: no. Why not is each identity match's basis
 *   to say (`MatchBasis.Type`): several server records are identity matches
 *   of it, or its one is a record of another patient, or is a Patient born
 *   on another day.
 *
 * The record has no identity match, and server records match it by name
 * (fuzzy matches that may not need more review). Do other incoming records
 * reference it?
 * - `NameMatchReferenced`: yes.
 * - `NameMatchNotReferenced`: no.
 *
 * The record has neither: no identity match, and no fuzzy match but
 * `possible` ones. Is it missing its patient (`isMissingPatient`), and not
 * a source file?
 * - `NamesNoPatient`: yes. A type matched by name is never missing a
 *   patient, so such a record has no fuzzy match.
 * - `NoMatch`: no.
 *
 * An identity match (`RecordWithCandidates.identityMatchesOf`) is a server
 * record found by identifier, or sitting under the id Place derived for the
 * record. A fuzzy match is never one.
 */
type Reason = Data.TaggedEnum<{
  IdentityMatchCertain: {
    readonly differences: readonly Difference.Type[]
    readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentityMatchNotCertain: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchReferenced: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchNotReferenced: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const {
  IdentityMatchCertain,
  IdentityMatchNotCertain,
  NamesNoPatient,
  NoMatch,
  NameMatchReferenced,
  NameMatchNotReferenced,
} = Data.taggedEnum<Reason>()

/** The choice a record defaults to, `None` when it is left undecided, and why. */
interface Type {
  readonly choice: Option.Option<RecordChoice.Type>
  readonly reason: Reason
}

/** The suggestion of `choice`, `None` to leave the record undecided, for `reason`. */
const make = (choice: Option.Option<RecordChoice.Type>, reason: Reason): Type => ({
  choice,
  reason,
})

/**
 * Whether the reviewer is asked about a record suggested for `reason`, which
 * lists it under Needs a decision.
 */
const isAskedOfReviewer = (reason: Reason): boolean =>
  reason._tag === 'IdentityMatchNotCertain' ||
  reason._tag === 'NamesNoPatient' ||
  reason._tag === 'NameMatchReferenced'

export {
  IdentityMatchNotCertain,
  isAskedOfReviewer,
  make,
  NameMatchNotReferenced,
  NameMatchReferenced,
  NamesNoPatient,
  NoMatch,
  IdentityMatchCertain,
}
export type { Reason, Type }
