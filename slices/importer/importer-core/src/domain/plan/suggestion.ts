/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type Array as Arr, Data, type Option } from 'effect'

import type * as Difference from '../differences/difference.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * Why a record is suggested what it is. Every record has exactly one
 * reason, by what its matches' grades say and nothing else of them. The
 * reason holds the matches it was reached on, and nothing else of a plan
 * entry does ({@link matchesOf}).
 *
 * @remarks
 * The record has matches, which both of these hold as `matches`: every
 * server record matched to it, each once, best grade first, as Grade gave
 * them (`RecordWithMatches.Parts`' `matches`). Is exactly one of them
 * certain (`RecordWithMatches.certainMatchOf`)?
 * - `MatchCertain`: yes, and the record merges into it. It holds what
 *   that merge changes of the server record, found as the record is
 *   suggested: the `differences` of the record's resource from it, and the
 *   `identifiersAdded` that the resource carries and it lacks
 *   (`IdentifierUnion.missingFrom`), each with what has accumulated into it
 *   by then applied. A choice or an edit the reviewer makes since changes
 *   neither.
 * - `MatchNotCertain`: no, and the reviewer is asked. Why none is certain
 *   is each match's basis to say (`MatchBasis.Type`).
 *
 * The record has no match. Is it missing its patient (`isMissingPatient`),
 * and not a source file?
 * - `NamesNoPatient`: yes.
 * - `NoMatch`: no.
 */
type Reason = Data.TaggedEnum<{
  MatchCertain: {
    readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
    readonly differences: readonly Difference.Type[]
    readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
  }
  MatchNotCertain: { readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const { MatchCertain, MatchNotCertain, NamesNoPatient, NoMatch, $match } = Data.taggedEnum<Reason>()

/** The matches a record suggested for `reason` has: those the reason holds, none for a record with no match. */
const matchesOf: (reason: Reason) => readonly ResourceMatch.Type[] = $match({
  MatchCertain: ({ matches }) => matches,
  MatchNotCertain: ({ matches }) => matches,
  NamesNoPatient: () => [],
  NoMatch: () => [],
})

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
  reason._tag === 'MatchNotCertain' || reason._tag === 'NamesNoPatient'

export {
  isAskedOfReviewer,
  make,
  MatchCertain,
  matchesOf,
  MatchNotCertain,
  NamesNoPatient,
  NoMatch,
}
export type { Reason, Type }
