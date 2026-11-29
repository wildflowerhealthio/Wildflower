/**
 * Suggest a record: the five rules that choose the suggestion one record of
 * an import plan defaults to.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as MatchedRecord from '../5-match/matched-record.ts'
import type * as Difference from '../merging/difference.ts'
import type * as ComparableReferences from '../merging/differences-of/comparable-references.ts'
import { differencesOf } from '../merging/differences-of/differences-of.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Suggestion from '../plan/suggestion.ts'

/** The facts a record's suggestion is read from. */
interface SuggestionFacts {
  /** The record beside what the server holds of it. */
  readonly matchedRecord: MatchedRecord.Type
  /** Whether another incoming record references it. */
  readonly isReferenced: boolean
  /**
   * Each kept record the records ahead of this one in merge order merge
   * into, with their merges, by the kept record's literal reference.
   */
  readonly mergedSoFar: KeptRecords.Type
  /** How the import's and the server records' references are compared. */
  readonly comparableReferences: ComparableReferences.Type
}

/**
 * The differences of the record's resource (`IncomingRecord.resourceOf`)
 * from `existing` as merged once the records ahead of it merged into it
 * (`KeptRecords.asMergedIn`).
 */
const differencesFor = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  differencesOf(
    IncomingRecord.resourceOf(facts.matchedRecord.record),
    KeptRecords.asMergedIn(facts.mergedSoFar, existing),
    facts.comparableReferences
  )

/** Merge into `existing`, the server record that is the record, taking only the fields that fill a gap. */
const suggestIdentifierMatch = (
  facts: SuggestionFacts,
  existing: FhirResourceWithId
): Suggestion.Type =>
  Suggestion.make(
    Option.some(RecordChoice.mergeFillingGaps(existing, differencesFor(facts, existing))),
    Suggestion.OneIdentifierMatch()
  )

/** Needs a decision: the one look-alike pre-selected, taking only gap-filling fields; several leave it undecided. */
const suggestNameMatchReferenced = (
  facts: SuggestionFacts,
  probableLookAlikes: readonly FhirResourceWithId[]
): Suggestion.Type =>
  Suggestion.make(
    Option.map(onlyElement(probableLookAlikes), (existing) =>
      RecordChoice.mergeFillingGaps(existing, differencesFor(facts, existing))
    ),
    Suggestion.NameMatchReferenced()
  )

/** Save the record as a new one, for `reason`. */
const saveAsNew = (reason: Suggestion.Reason): Suggestion.Type =>
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), reason)

/**
 * The suggestion for one record, from its server copies
 * (`MatchedRecord.serverCopiesOf`):
 *
 * 1. Several server copies: Needs a decision, undecided, whether or not
 *    anything references it. That is several server records found by
 *    identifier, or one found by identifier and another under the id Place derived for it.
 * 2. One server copy: merge into it, taking the fields that fill a gap (none
 *    when no difference fills one).
 * 3. No look-alike that may not need more review: save as new (no match).
 *    Only `possible` matches count as none.
 * 4. Look-alikes, and another incoming record references it: Needs a
 *    decision, the one match pre-selected, undecided when there are several.
 * 5. Look-alikes, and nothing references it: save as new (look-alike not
 *    referenced).
 */
const suggestRecord = (facts: SuggestionFacts): Suggestion.Type => {
  const serverCopies = MatchedRecord.serverCopiesOf(facts.matchedRecord)
  if (serverCopies.length > 1) {
    return Suggestion.make(Option.none(), Suggestion.SeveralIdentifierMatches())
  }
  const serverCopy = onlyElement(serverCopies)
  if (Option.isSome(serverCopy)) return suggestIdentifierMatch(facts, serverCopy.value)
  const probableLookAlikes = MatchedRecord.probableLookAlikesOf(facts.matchedRecord)
  if (probableLookAlikes.length === 0) return saveAsNew(Suggestion.NoMatch())
  return facts.isReferenced
    ? suggestNameMatchReferenced(facts, probableLookAlikes)
    : saveAsNew(Suggestion.NameMatchNotReferenced())
}

export { suggestRecord }
export type { SuggestionFacts }
