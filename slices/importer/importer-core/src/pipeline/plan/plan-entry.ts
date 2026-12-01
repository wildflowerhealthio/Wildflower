/**
 * A plan entry: the import plan's entry for one incoming record. It holds
 * every copy of the record, what the server holds of it, what is suggested
 * for it, and what the reviewer chose.
 *
 * @packageDocumentation
 */
import { type FhirResource, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Match, Option, Schema } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as ExistingRecord from '../5-match/existing-record.ts'
import type * as MatchedRecord from '../5-match/matched-record.ts'
import * as Suggestion from '../6-suggest/suggestion.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * The plan's entry for one incoming record: the matched record, its
 * suggestion, and what the reviewer made of it.
 *
 * @remarks
 * `record` is the incoming record whole, every copy of it, matched, suggested
 * and written by its resource (`IncomingRecord.resourceOf`).
 * `idIfSavedAsNew` is the id the record is written under if it is saved as
 * new (`MatchedRecord.withIdIfSavedAsNew`). `chosen` is the reviewer's choice,
 * over the suggestion's. `edit` is the reviewer's edit of the record's
 * resource, which replaces that resource as it stands.
 */
interface Type extends MatchedRecord.WithIdIfSavedAsNew {
  readonly suggestion: Suggestion.Type
  readonly chosen: Option.Option<RecordChoice.Type>
  readonly edit: Option.Option<FhirResource>
}

/**
 * An entry's label by its choice: `Create`, `Update`, `LinkToExisting`,
 * `DontAdd` or `Open` (no choice yet). The plan's totals count a resolved
 * record by `PlanResolution.Label`, which adds what resolving alone knows.
 */
const LabelSchema = Schema.Literal('Create', 'Update', 'LinkToExisting', 'DontAdd', 'Open')

type Label = typeof LabelSchema.Type

/** The entry of `matchedRecord` as suggested `suggestion`: nothing chosen and nothing edited. */
const make = (
  {
    record,
    candidates,
    serverRecordUnderDerivedId,
    idIfSavedAsNew,
  }: MatchedRecord.WithIdIfSavedAsNew,
  suggestion: Suggestion.Type
): Type => ({
  record,
  candidates,
  serverRecordUnderDerivedId,
  idIfSavedAsNew,
  suggestion,
  chosen: Option.none(),
  edit: Option.none(),
})

/** `entry` with the reviewer's `choice`. */
const withChoice = (entry: Type, choice: RecordChoice.Type): Type => ({
  ...entry,
  chosen: Option.some(choice),
})

/** `entry` with the reviewer's choice cleared, back to its suggestion. */
const withChoiceCleared = (entry: Type): Type => ({ ...entry, chosen: Option.none() })

/** `entry` edited to `edit`, or with its edit cleared by `None`. */
const withEdit = (entry: Type, edit: Option.Option<FhirResource>): Type => ({ ...entry, edit })

/** `entry`'s resource as reviewed: the reviewer's edit, else its record's resource (`IncomingRecord.resourceOf`). */
const reviewedResourceOf = (entry: Type): FhirResource =>
  Option.getOrElse(entry.edit, () => IncomingRecord.resourceOf(entry.record))

/** The choice the import makes for `entry`: the reviewer's, else the suggestion's. */
const effectiveChoice = (entry: Type): Option.Option<RecordChoice.Type> =>
  Option.orElse(entry.chosen, () => entry.suggestion.choice)

/**
 * Every existing record `entry`'s record could merge into, each stored resource once
 * (`sameStoredResource`, the first one listed): the search's candidates in the
 * search's order, best grade first, `possible` ones included; then the record
 * stored under its derived id, when no candidate is that stored resource;
 * then the existing record the reviewer's own choice merges into, when
 * none of those is it.
 *
 * @remarks
 * A `possible` match is listed though no suggestion counts it
 * (`MatchedRecord.probableLookAlikesOf`).
 */
const existingRecordsOf = (entry: Type): readonly ExistingRecord.Type[] =>
  Arr.dedupeWith(
    [
      ...entry.candidates.map(({ resource, grade, by }): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.MatchedBySearch({ grade, evidence: by }),
      })),
      ...Option.toArray(entry.serverRecordUnderDerivedId).map((resource): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.FoundUnderDerivedId(),
      })),
      ...Option.toArray(
        Option.filter(entry.chosen, RecordChoice.is('MergeIntoExistingRecord'))
      ).map(({ existing }): ExistingRecord.Type => ({
        resource: existing,
        knownBy: ExistingRecord.ChosenByReviewer(),
      })),
    ],
    (left, right) => sameStoredResource(left.resource, right.resource)
  )

/**
 * `entry`'s label, by its effective choice: save as new is `Create`; merge
 * into existing is `Update` when it takes a field or the entry is edited,
 * else `LinkToExisting`; don't add is `DontAdd`; no choice is `Open`.
 *
 * @remarks
 * `Update` and `LinkToExisting` are both merges: the record's identity goes
 * into the existing record either way, and the label says whether content
 * is taken too.
 */
const labelOf = (entry: Type): Label =>
  Option.match(effectiveChoice(entry), {
    onNone: (): Label => 'Open',
    onSome: (choice) =>
      Match.value(choice).pipe(
        Match.tagsExhaustive({
          SaveAsNewRecord: (): Label => 'Create',
          DontAdd: (): Label => 'DontAdd',
          MergeIntoExistingRecord: (merge): Label =>
            RecordChoice.takesNoField(merge) && Option.isNone(entry.edit)
              ? 'LinkToExisting'
              : 'Update',
        })
      ),
  })

/** Whether `entry` is listed under Needs a decision, by its suggestion's reason. */
const needsDecision = (entry: Type): boolean => Suggestion.needsDecision(entry.suggestion.reason)

/** Whether the reviewer chose something other than the suggestion's choice. */
const isChanged = (entry: Type): boolean =>
  Option.exists(
    entry.chosen,
    (chosen) =>
      !Option.exists(entry.suggestion.choice, (suggested) =>
        RecordChoice.equivalence(suggested, chosen)
      )
  )

export {
  effectiveChoice,
  existingRecordsOf,
  isChanged,
  LabelSchema,
  labelOf,
  make,
  needsDecision,
  reviewedResourceOf,
  withChoice,
  withChoiceCleared,
  withEdit,
}
export type { Label, Type }
