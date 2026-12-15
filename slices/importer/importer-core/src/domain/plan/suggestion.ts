/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import { Data, type Option } from 'effect'

import type * as RecordChoice from './record-choice.ts'

/**
 * Why a record is suggested what it is: one reason per rule of
 * `suggestRecord`, in the order the rules are tried.
 *
 * @remarks
 * - `SeveralIdentityMatches`: several server records are identity matches of the record:
 *   several carry its identifiers, or one does and another sits under the id
 *   Place derived for it.
 * - `OneIdentityMatch`: one server record is an identity match of the record, and the record
 *   merges into it.
 * - `NoMatch`: the record has no identity match, and no fuzzy match but
 *   `possible` ones.
 * - `NameMatchReferenced`: server records match it by name, and other
 *   incoming records reference it.
 * - `NameMatchNotReferenced`: server records match it by name, and no other
 *   incoming record references it.
 *
 * An identity match (`RecordWithCandidates.identityMatchesOf`) is a server
 * record found by identifier, or sitting under the id Place derived for the
 * record. A fuzzy match is never one. Whether
 * the import's fields differ from the server record's is no part of the
 * reason: it is read from `differencesOf`.
 */
type Reason = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SeveralIdentityMatches: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OneIdentityMatch: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchReferenced: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NameMatchNotReferenced: Record<never, never>
}>

const {
  SeveralIdentityMatches,
  OneIdentityMatch,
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
  reason._tag === 'NameMatchReferenced' || reason._tag === 'SeveralIdentityMatches'

export {
  isAskedOfReviewer,
  make,
  NameMatchNotReferenced,
  NameMatchReferenced,
  NoMatch,
  OneIdentityMatch,
  SeveralIdentityMatches,
}
export type { Reason, Type }
