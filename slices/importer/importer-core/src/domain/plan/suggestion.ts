/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Data, type Option } from 'effect'

import type * as Difference from '../differences/difference.ts'
import type * as RecordChoice from './record-choice.ts'

/** What tells a record from one that shares an identifier with it: their patients, or the birth dates or names of two people. */
type ToldApartBy = 'patient' | 'birth date' | 'name'

/**
 * Why a record is suggested what it is: one reason per rule of
 * `suggestRecord`, in the order the rules are tried.
 *
 * @remarks
 * - `SeveralIdentityMatches`: several server records are identity matches of the record:
 *   several carry its identifiers, or one does and another sits under the id
 *   Place derived for it.
 * - `IdentityMatchOfAnotherPerson`: one server record is an identity match of
 *   the record, and the two are about different people
 *   (`isAboutAnotherPerson`, `isUnderAnotherName`); or another incoming record
 *   shares an identifier with it, and the birth dates known of those who
 *   share it differ, or one of them has no name in common with it. It holds
 *   what tells the two apart ({@link ToldApartBy}).
 * - `OneIdentityMatch`: one server record is an identity match of the record, and the record
 *   merges into it. It holds what that merge changes of the server record,
 *   found as the record is suggested: the `differences` of the record's
 *   resource from it, and the `identifiersAdded` that the resource carries
 *   and it lacks (`IdentifierUnion.missingFrom`), each with what has
 *   accumulated into it by then applied. A choice or an edit the reviewer
 *   makes since changes neither.
 * - `NamesNoPatient`: the record has no identity match, is missing its
 *   patient (`isMissingPatient`), and is not a source file.
 * - `SharesIdentifierWithIncomingRecord`: other incoming records share an
 *   identifier with it, and it merges into the one record they all go into.
 * - `NameMatch`: server records or other incoming records match it by name,
 *   whether or not anything references it. Nothing is chosen for it: a name is
 *   the reviewer's to confirm.
 * - `NoMatch`: nothing on the server or in the import matches it.
 *
 * An identity match (`RecordWithCandidates.identityMatchesOf`) is a server
 * record found by identifier, or sitting under the id Place derived for the
 * record. A fuzzy match is never one.
 */
type Reason = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SeveralIdentityMatches: Record<never, never>
  IdentityMatchOfAnotherPerson: { readonly toldApartBy: ToldApartBy }
  OneIdentityMatch: {
    readonly differences: readonly Difference.Type[]
    readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SharesIdentifierWithIncomingRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatch: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const {
  SeveralIdentityMatches,
  IdentityMatchOfAnotherPerson,
  OneIdentityMatch,
  NamesNoPatient,
  SharesIdentifierWithIncomingRecord,
  NameMatch,
  NoMatch,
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
  reason._tag === 'SeveralIdentityMatches' ||
  reason._tag === 'IdentityMatchOfAnotherPerson' ||
  reason._tag === 'NamesNoPatient' ||
  reason._tag === 'NameMatch'

export {
  IdentityMatchOfAnotherPerson,
  isAskedOfReviewer,
  make,
  NameMatch,
  NamesNoPatient,
  NoMatch,
  OneIdentityMatch,
  SeveralIdentityMatches,
  SharesIdentifierWithIncomingRecord,
}
export type { Reason, ToldApartBy, Type }
