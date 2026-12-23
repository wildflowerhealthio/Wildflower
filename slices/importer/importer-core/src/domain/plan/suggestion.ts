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
 * Why a record is suggested what it is: one reason per rule of
 * `suggestRecord`, in the order the rules are tried.
 *
 * @remarks
 * - `OneIdentityMatch`: one server record is an identity match of the
 *   record, graded `certain` and not filed under another patient, and the
 *   record merges into it. It holds what that merge
 *   changes of the server record, found as the record is suggested: the
 *   `differences` of the record's resource from it, and the
 *   `identifiersAdded` that the resource carries and it lacks
 *   (`IdentifierUnion.missingFrom`), each with what has accumulated into it
 *   by then applied. A choice or an edit the reviewer makes since changes
 *   neither.
 * - `IdentityMatchNotCertain`: the record has identity matches, and it is
 *   not certain that any is a record of the same thing. The matcher grades
 *   none `certain`: several server records are identity matches of it
 *   (several carry its identifiers, or one does and another sits under the
 *   id Place derived for it), or its one is a Patient born another day. Or
 *   the matcher grades its one `certain`, and the plan finds it filed under
 *   another patient (`isFiledUnderAnotherPatient`), which the matcher cannot
 *   see.
 * - `NamesNoPatient`: the record has no identity match, is missing its
 *   patient (`isMissingPatient`), and is not a source file.
 * - `NoMatch`: the record has no identity match, and no fuzzy match but
 *   `possible` ones.
 * - `NameMatchReferenced`: server records match it by name, and other
 *   incoming records reference it.
 * - `NameMatchNotReferenced`: server records match it by name, and no other
 *   incoming record references it.
 *
 * An identity match (`RecordWithCandidates.identityMatchesOf`) is a server
 * record found by identifier, or sitting under the id Place derived for the
 * record. A fuzzy match is never one.
 */
type Reason = Data.TaggedEnum<{
  OneIdentityMatch: {
    readonly differences: readonly Difference.Type[]
    readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentityMatchNotCertain: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchReferenced: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchNotReferenced: Record<never, never>
}>

const {
  OneIdentityMatch,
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
  OneIdentityMatch,
}
export type { Reason, Type }
