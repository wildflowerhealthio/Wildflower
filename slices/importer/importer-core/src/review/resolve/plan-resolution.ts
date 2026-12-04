/**
 * A plan's resolution: each record of an import plan resolved, with the id
 * it is written under or links to, its references once resolved, what is
 * written for it, and how the plan counts it.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { someIfTrue } from '@wildflowerhealthio/kitchen-sink'
import { Data, Option, pipe, Schema } from 'effect'

import { PlanEntry, RecordChoice } from '../../domain/index.ts'
import { Contribution } from '../../merging/index.ts'

/**
 * How the plan counts a resolved record: its choice's label
 * (`PlanEntry.Label`), or `Unneeded` for a placeholder that nothing written
 * names, whose choice would write something (save it as new, or add a
 * field, an edit, an identifier or a link to the server record it merges
 * into), so nothing is written for it.
 */
const LabelSchema = Schema.Literal(...PlanEntry.LabelSchema.literals, 'Unneeded')

type Label = typeof LabelSchema.Type

/** Every {@link Label}, in the order the plan's totals list them. */
const labels: readonly Label[] = LabelSchema.literals

/**
 * One record of the plan resolved, beside its `entry`.
 *
 * @remarks
 * `id` is the id it is written under or links to, `None` when it is not
 * added or has no choice. Records that merge into one server record share
 * one write, the server record with every one of their contributions
 * applied, so each of them has that write as its `written`.
 */
interface ResolvedRecord {
  readonly entry: PlanEntry.Type
  readonly label: Label
  readonly id: Option.Option<string>
  /** Every reference of the entry's resource as reviewed (its edit, else its record's resource), once resolved. */
  readonly resolvedReferences: readonly ResourceReferences.ReferenceAt[]
  /** What is written for it; `None` when nothing is. */
  readonly written: Option.Option<FhirResourceWithId>
}

/** Every record of a plan resolved, in plan order. */
type Type = readonly ResolvedRecord[]

/**
 * What a landed record's choice makes of its resolved resource.
 *
 * - `MergedIntoExisting`: what the record contributes to the existing
 *   record it merges into, bringing the resolved resource
 *   (`Contribution.fromEntryIfMerge`).
 * - `SavedAsNew`: the resolved resource under the entry's id if saved as
 *   new (`PlanEntry.idIfSavedAsNew`).
 * - `NotAdded`: nothing, for don't add and for no choice.
 */
type LandedChoice = Data.TaggedEnum<{
  MergedIntoExisting: { readonly contribution: Contribution.Type }
  SavedAsNew: { readonly newRecord: FhirResourceWithId }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAdded: Record<never, never>
}>

const { MergedIntoExisting, SavedAsNew, NotAdded, $is } = Data.taggedEnum<LandedChoice>()

/**
 * A record of the plan once its references have landed: its entry and the
 * id it is written under or links to. Beside them, what the entry's
 * resource as reviewed (its edit, else the record's resource) gives once
 * its references are resolved: that resolved resource's references, and
 * what the entry's choice makes of it.
 */
interface LandedRecord {
  readonly entry: PlanEntry.Type
  readonly id: Option.Option<string>
  /** Every reference of the resolved resource. */
  readonly references: readonly ResourceReferences.ReferenceAt[]
  readonly landedChoice: LandedChoice
}

/**
 * `resolvedResource` under `entry`'s id if saved as new, when its effective choice
 * saves its record as new; `None` for any other choice.
 */
const newRecordOf = (
  entry: PlanEntry.Type,
  resolvedResource: FhirResource
): Option.Option<FhirResourceWithId> =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.exists(RecordChoice.is('SaveAsNewRecord')),
    someIfTrue(() => ({ ...resolvedResource, id: entry.idIfSavedAsNew }))
  )

/** What `entry`'s effective choice makes of `resolvedResource`, its resource with its references resolved. */
const landedChoiceOf = (entry: PlanEntry.Type, resolvedResource: FhirResource): LandedChoice =>
  pipe(
    Contribution.fromEntryIfMerge(entry, resolvedResource),
    Option.map((contribution) => MergedIntoExisting({ contribution })),
    Option.orElse(() =>
      Option.map(newRecordOf(entry, resolvedResource), (newRecord) => SavedAsNew({ newRecord }))
    ),
    Option.getOrElse(() => NotAdded())
  )

/** The record of `entry` landed: `id` its id, `resolvedResource` its resource as reviewed with its references resolved. */
const makeLandedRecord = (
  entry: PlanEntry.Type,
  id: Option.Option<string>,
  resolvedResource: FhirResource
): LandedRecord => ({
  entry,
  id,
  references: ResourceReferences.collect(resolvedResource),
  landedChoice: landedChoiceOf(entry, resolvedResource),
})

/** What `landed`'s record contributes to the existing record it merges into; `None` when its choice is not a merge. */
const contributionIfMerged = ({ landedChoice }: LandedRecord): Option.Option<Contribution.Type> =>
  $is('MergedIntoExisting')(landedChoice) ? Option.some(landedChoice.contribution) : Option.none()

/** Whether `landed`'s record is saved as new. */
const isSavedAsNew = ({ landedChoice }: LandedRecord): boolean => $is('SavedAsNew')(landedChoice)

/**
 * How an entry whose choice writes or links its record is counted, `written`
 * written for it: a record that merges into a server record is `Update` when
 * something is written for that server record (a taken field, an edit, an
 * identifier or a link it gains) and `LinkToExisting` when nothing is; any
 * other by its choice (`PlanEntry.labelOf`).
 */
const labelOf = (entry: PlanEntry.Type, written: Option.Option<FhirResourceWithId>): Label => {
  if (
    !Option.exists(PlanEntry.effectiveChoice(entry), RecordChoice.is('MergeIntoExistingRecord'))
  ) {
    return PlanEntry.labelOf(entry)
  }
  return Option.isSome(written) ? 'Update' : 'LinkToExisting'
}

/** The record of `entry` resolved, labelled by what happens to it ({@link labelOf}), `written` written for it. */
const makeResolvedRecord = (
  { entry, id, references }: LandedRecord,
  written: Option.Option<FhirResourceWithId>
): ResolvedRecord => ({
  entry,
  label: labelOf(entry, written),
  id,
  resolvedReferences: references,
  written,
})

/** The record of `entry` resolved as unneeded: its choice would write something, but nothing written names it, so nothing is written for it. */
const makeUnneededRecord = ({ entry, id, references }: LandedRecord): ResolvedRecord => ({
  entry,
  label: 'Unneeded',
  id,
  resolvedReferences: references,
  written: Option.none(),
})

export {
  contributionIfMerged,
  isSavedAsNew,
  LabelSchema,
  labels,
  makeLandedRecord,
  makeResolvedRecord,
  makeUnneededRecord,
}
export type { Label, LandedChoice, LandedRecord, ResolvedRecord, Type }
