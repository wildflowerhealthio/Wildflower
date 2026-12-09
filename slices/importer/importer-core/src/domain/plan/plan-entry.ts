/**
 * A plan entry: the import plan's entry for one incoming record. It holds
 * every copy of the record, what the server holds of it, what is suggested
 * for it, and what the reviewer chose.
 *
 * @packageDocumentation
 */
import { type FhirResource, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type Equivalence, Match, Option, Schema } from 'effect'

import * as ExistingRecord from '../matches/existing-record.ts'
import type * as MatchedRecord from '../matches/matched-record.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * The plan's entry for one incoming record: the matched record, its
 * suggestion, and what the reviewer made of it.
 *
 * @remarks
 * `record` is the incoming record whole, every copy of it, matched, suggested
 * and written by its resource (`IncomingRecord.resourceOf`).
 * `idIfSavedAsNew` is the id the record is written under if it is saved as
 * new. Match decides it (`MatchedRecord.make`). `chosen` is the reviewer's
 * choice, over the suggestion's. `edit` is the reviewer's edit of the
 * record's resource, which replaces that resource as it stands.
 */
interface Type extends MatchedRecord.Type {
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
  { record, candidates, serverRecordUnderDerivedId, idIfSavedAsNew }: MatchedRecord.Type,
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

/**
 * Whether an edit made over what `before` writes is made over what `after`
 * writes too: they are one choice, or merge into one existing record
 * whatever fields each takes, since an edited record's own fields taken are
 * not laid over its edit (`MergeSequence`).
 */
const isSameEditTarget: Equivalence.Equivalence<RecordChoice.Type> = (before, after) =>
  RecordChoice.is('MergeIntoExistingRecord')(before) &&
  RecordChoice.is('MergeIntoExistingRecord')(after)
    ? sameStoredResource(before.existing, after.existing)
    : before._tag === after._tag

/**
 * `changed`, `entry` with another choice, keeping `entry`'s edit only when
 * its effective choice ({@link effectiveChoice}) writes over the same
 * ({@link isSameEditTarget}): an edit is made over what one choice writes,
 * so changing the choice removes it.
 */
const keepingEditIfSameChoice = (entry: Type, changed: Type): Type =>
  Option.getEquivalence(isSameEditTarget)(effectiveChoice(entry), effectiveChoice(changed))
    ? changed
    : { ...changed, edit: Option.none() }

/** `entry` with the reviewer's `choice`. Its edit is removed when that changes its effective choice. */
const withChoice = (entry: Type, choice: RecordChoice.Type): Type =>
  keepingEditIfSameChoice(entry, { ...entry, chosen: Option.some(choice) })

/** `entry` with the reviewer's choice cleared, back to its suggestion. Its edit is removed when that changes its effective choice. */
const withChoiceCleared = (entry: Type): Type =>
  keepingEditIfSameChoice(entry, { ...entry, chosen: Option.none() })

/** Whether `changed`, `entry` with another choice, has lost `entry`'s edit. */
const removesEdit = (entry: Type, changed: Type): boolean =>
  Option.isSome(entry.edit) && Option.isNone(changed.edit)

/** How many of `entries` lose their edit to `change` ({@link removesEdit}): what a control over them asks about first. */
const editsRemovedBy = (entries: readonly Type[], change: (entry: Type) => Type): number =>
  entries.filter((entry) => removesEdit(entry, change(entry))).length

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
  editsRemovedBy,
  effectiveChoice,
  existingRecordsOf,
  isChanged,
  LabelSchema,
  labelOf,
  make,
  needsDecision,
  removesEdit,
  reviewedResourceOf,
  withChoice,
  withChoiceCleared,
  withEdit,
}
export type { Label, Type }
