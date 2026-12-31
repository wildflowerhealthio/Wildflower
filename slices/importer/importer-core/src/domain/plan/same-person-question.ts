/**
 * SKETCH (#1470). Same-person questions: the records of an import that may
 * be one person, asked about once for all of them.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { Array as Arr, Option } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import type * as RecordKey from '../records/record-key.ts'
import type * as ImportPlan from './import-plan.ts'
import type * as PlanEntry from './plan-entry.ts'

/**
 * A record of a question, and why it is in it: `matches`, its matches with
 * the question's other records, best grade first. The first is the reason
 * its line on the card gives.
 */
interface RecordAskedAbout {
  readonly entry: PlanEntry.Type
  readonly matches: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord>
}

/**
 * Whether several records of an import are one person, or one doctor.
 *
 * - `records`: the records that match each other, straight or through
 *   others, in merge order. At least one has no server match
 *   (`Suggestion.MatchesIncomingRecords`); those that have one are listed
 *   when they match one that has none.
 * - `tickedAtFirst`: those presumed to be one ({@link tickedAtFirstOf}).
 * - `existingRecordsOffered`: the server records that records of the
 *   question go to because they have the same identifier
 *   (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`), each once. Such a record
 *   is in no combination, so the others join it there: the card offers
 *   "Use the existing record" for the ticked ones, in place of combining
 *   them.
 *
 * @remarks
 * It is read off the plan's suggestions, which no choice changes, so a
 * question keeps its card and its records once it is answered. Nothing
 * holds an answer: it is the choices the records have
 * ({@link stillUndecidedOf}).
 */
interface Type {
  readonly records: Arr.NonEmptyReadonlyArray<RecordAskedAbout>
  readonly tickedAtFirst: readonly RecordKey.Type[]
  readonly existingRecordsOffered: readonly FhirResourceWithId[]
}

/** The questions of `plan`, in the merge order of their first record. Each record is in one at most. */
declare const questionsOf: (plan: ImportPlan.Type) => readonly Type[]

/**
 * The records ticked when the question is first shown: the first record, in
 * merge order, that has a presumed match (`MatchGrade.isPresumedMatch`:
 * certain or probable) among those that can be combined, and every record
 * tied to it by presumed matches, straight or through others.
 *
 * For Practitioners every match is presumed here, one by family name with an
 * initial or alone among them ("Dr. Smith", "J. Smith", "John Smith"): among
 * the doctors of one person's records, a family name in common is most
 * likely one doctor. It is this question's reading of the match, not its
 * grade: fhir-r4 still grades it `possible`, for the server too. Two with
 * different first names ("Anna Lee", "Ben Lee") are no match, and are not
 * asked about.
 *
 * None when any two of those are evidently different entities
 * (`EvidenceOfDifferentEntities.betweenResources`: born on different days,
 * or no name in common), whatever number they share: the card then says
 * which two and why, and the reviewer ticks. None too when every match is
 * only `possible`.
 */
declare const tickedAtFirstOf: (
  records: Type['records']
) => readonly RecordKey.Type[]

/**
 * The records of `question` that wait for its answer: those suggested by it
 * (`Suggestion.MatchesIncomingRecords`) with no choice yet. The question is
 * open while there is one. A record listed with an uncertain server match
 * is not among them: its own card asks about it, as today.
 */
declare const stillUndecidedOf: (
  plan: ImportPlan.Type,
  question: Type
) => readonly PlanEntry.Type[]

/**
 * The records of `question` that "Combine" with `ticked` also answers for,
 * as saved as new: each one still undecided that was left unticked and
 * matches no other left so. The reviewer saw it beside the ticked ones and
 * left it out. Two left unticked that match each other may still be one
 * person, so they stay undecided, and the card asks about them alone.
 */
declare const savedAsNewBesideTicked: (
  plan: ImportPlan.Type,
  question: Type,
  ticked: readonly RecordKey.Type[]
) => readonly RecordKey.Type[]

/** The question of `plan` that the record under `key` is in, if any. */
declare const questionAskingAbout: (
  plan: ImportPlan.Type,
  key: RecordKey.Type
) => Option.Option<Type>

export {
  questionAskingAbout,
  questionsOf,
  savedAsNewBesideTicked,
  stillUndecidedOf,
  tickedAtFirstOf,
}
export type { RecordAskedAbout, Type }
