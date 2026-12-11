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
import { Data, HashMap, Option, pipe } from 'effect'

import { PlanEntry, RecordChoice, type RecordKey } from '../../domain/index.ts'
import { Contribution } from '../../merging/index.ts'
import type * as RecordKeyIndex from './record-key-index.ts'

/**
 * Every label the plan counts a resolved record by ({@link Label}), in the
 * order the plan's totals list them.
 */
const labels = ['Create', 'Update', 'LinkToExisting', 'DontAdd', 'Open', 'Unneeded'] as const

/**
 * How the plan counts a resolved record: by its choice ({@link labelOf}),
 * or `Unneeded` for a placeholder that nothing written names, whose choice
 * would write something (save it as new, or add a field, an edit, an
 * identifier or a link to the server record it merges into), so nothing is
 * written for it.
 */
type Label = (typeof labels)[number]

/**
 * One reference of a record's resource as reviewed, once resolved, at its
 * path, beside the key of the record of the import it names as the record
 * holds it, before it is resolved (`RecordKeyIndex.namedRecordKeysIn`);
 * `None` when it names none.
 */
interface ResolvedReference extends ResourceReferences.ReferenceAt {
  readonly namedRecordKey: Option.Option<RecordKey.Type>
}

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
  /** Every reference of the entry's resource as reviewed (its edit, else its record's resource), once resolved, in the order it holds them. */
  readonly resolvedReferences: readonly ResolvedReference[]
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
 *   (`Contribution.fromMerge`).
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
 * A record of the plan once its references have landed: its entry, and
 * what the entry's resource as reviewed (its edit, else the record's
 * resource) gives once its references are resolved: that resolved
 * resource's references, and what the entry's choice makes of it.
 */
interface LandedRecord {
  readonly entry: PlanEntry.Type
  /** Every reference of the resolved resource, beside the record of the import it names. */
  readonly references: readonly ResolvedReference[]
  readonly landedChoice: LandedChoice
}

/**
 * What `entry`'s effective choice makes of `resolvedResource`, its resource
 * with its references resolved. No choice makes nothing of it, as don't add
 * does.
 */
const landedChoiceOf = (entry: PlanEntry.Type, resolvedResource: FhirResource): LandedChoice =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.map(
      RecordChoice.match({
        MergeIntoExistingRecord: (merge) =>
          MergedIntoExisting({
            contribution: Contribution.fromMerge(entry, merge, resolvedResource),
          }),
        SaveAsNewRecord: () =>
          SavedAsNew({ newRecord: { ...resolvedResource, id: entry.idIfSavedAsNew } }),
        DontAdd: () => NotAdded(),
      })
    ),
    Option.getOrElse(() => NotAdded())
  )

/**
 * The record of `entry` landed: `resolvedResource` is its resource as
 * reviewed with its references resolved, and `namedRecordKeys` the record
 * each reference of its resource as reviewed names, by its path.
 */
const makeLandedRecord = (
  entry: PlanEntry.Type,
  namedRecordKeys: RecordKeyIndex.NamedRecordKeys,
  resolvedResource: FhirResource
): LandedRecord => ({
  entry,
  references: ResourceReferences.collect(resolvedResource).map(
    (resolvedReference): ResolvedReference => ({
      ...resolvedReference,
      namedRecordKey: HashMap.get(namedRecordKeys, resolvedReference.path),
    })
  ),
  landedChoice: landedChoiceOf(entry, resolvedResource),
})

/**
 * The id `entry`'s record is written under or links to, by its effective
 * choice: the existing record's for merge into existing, its id if saved
 * as new (`PlanEntry.idIfSavedAsNew`) for save as new. `None` for don't
 * add, and for no choice.
 *
 * @remarks
 * Read off the entry alone, so every record's id is known before any
 * record lands (`resolvePlan`), and a landed record's choice writes or
 * links under the same id.
 */
const idIfAdded = (entry: PlanEntry.Type): Option.Option<string> =>
  Option.flatMap(
    PlanEntry.effectiveChoice(entry),
    RecordChoice.match({
      MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
      SaveAsNewRecord: () => Option.some(entry.idIfSavedAsNew),
      DontAdd: () => Option.none(),
    })
  )

/** What `landed`'s record contributes to the existing record it merges into; `None` when its choice is not a merge. */
const contributionIfMerged = ({ landedChoice }: LandedRecord): Option.Option<Contribution.Type> =>
  $is('MergedIntoExisting')(landedChoice) ? Option.some(landedChoice.contribution) : Option.none()

/** Whether `landed`'s record is saved as new. */
const isSavedAsNew = ({ landedChoice }: LandedRecord): boolean => $is('SavedAsNew')(landedChoice)

/**
 * How `landed`'s record is counted, `written` written for it, by its
 * entry's effective choice: save as new is `Create`; merge into existing is
 * `Update` when something is written for the server record it merges into
 * (a taken field, an edit, an identifier or a link it gains) and
 * `LinkToExisting` when nothing is; don't add is `DontAdd`; no choice is
 * `Open`.
 */
const labelOf = ({ entry }: LandedRecord, written: Option.Option<FhirResourceWithId>): Label =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.map(
      RecordChoice.match({
        SaveAsNewRecord: (): Label => 'Create',
        MergeIntoExistingRecord: (): Label =>
          Option.isSome(written) ? 'Update' : 'LinkToExisting',
        DontAdd: (): Label => 'DontAdd',
      })
    ),
    Option.getOrElse((): Label => 'Open')
  )

/** `landed`'s record resolved, labelled by what happens to it ({@link labelOf}), `written` written for it. */
const makeResolvedRecord = (
  landed: LandedRecord,
  written: Option.Option<FhirResourceWithId>
): ResolvedRecord => ({
  entry: landed.entry,
  label: labelOf(landed, written),
  id: idIfAdded(landed.entry),
  resolvedReferences: landed.references,
  written,
})

/** The record of `entry` resolved as unneeded: its choice would write something, but nothing written names it, so nothing is written for it. */
const makeUnneededRecord = (landed: LandedRecord): ResolvedRecord => ({
  entry: landed.entry,
  label: 'Unneeded',
  id: idIfAdded(landed.entry),
  resolvedReferences: landed.references,
  written: Option.none(),
})

export {
  contributionIfMerged,
  idIfAdded,
  isSavedAsNew,
  labels,
  makeLandedRecord,
  makeResolvedRecord,
  makeUnneededRecord,
}
export type { Label, LandedChoice, LandedRecord, ResolvedRecord, ResolvedReference, Type }
