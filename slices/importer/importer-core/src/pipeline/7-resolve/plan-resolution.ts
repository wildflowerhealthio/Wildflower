/**
 * A plan's resolution: each record of an import plan resolved, with the id
 * it is written under or links to, its references once resolved, what is
 * written for it, and how the plan counts it.
 *
 * @packageDocumentation
 */
import type {
  FhirResource,
  FhirResourceWithId,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'

import * as Memo from '../../memo.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import { collectedReferencesOf } from './collected-references.ts'

/**
 * How the plan counts a resolved record: its choice's label
 * (`PlannedRecord.Label`), or `Unneeded` for a placeholder whose choice would write something (save it as new, or add a
 * field, an edit, an identifier or a link to the server record it merges
 * into) but
 * that nothing written names, so nothing is written for it.
 */
const LabelSchema = Schema.Literal(...PlannedRecord.LabelSchema.literals, 'Unneeded')

type Label = typeof LabelSchema.Type

/** Every {@link Label}, in the order the plan's totals list them. */
const labels: readonly Label[] = LabelSchema.literals

/**
 * One record of the plan resolved.
 *
 * @remarks
 * `id` is the id it is written under or links to, `None` when it is not
 * added or has no choice. Records that merge into one server record share
 * one write, the kept record with every one of their merges, so each of them
 * has that write as its `written`.
 */
interface ResolvedRecord {
  readonly planned: PlannedRecord.Type
  readonly label: Label
  readonly id: Option.Option<string>
  /** Every reference of the record as reviewed (its edit, else its resource), once resolved. */
  readonly resolvedReferences: readonly ResourceReferences.ReferenceAt[]
  /** What is written for it; `None` when nothing is. */
  readonly written: Option.Option<FhirResourceWithId>
}

/** Every record of a plan resolved, in plan order. */
type Type = readonly ResolvedRecord[]

/**
 * A record of the plan once its references have landed: the record, the id
 * it is written under or links to, and its resource as reviewed (its edit,
 * else its resource) with its references resolved.
 */
interface LandedRecord {
  readonly planned: PlannedRecord.Type
  readonly id: Option.Option<string>
  readonly resolved: FhirResource
}

/**
 * How a record whose choice writes or links it is counted, `written` written
 * for it: a record that merges into a server record is `Update` when something is
 * written for that server record (a taken field, an edit, an identifier or a
 * link it gains) and `LinkToExisting` when nothing is; any other by its
 * choice (`PlannedRecord.labelOf`).
 */
const labelOf = (
  planned: PlannedRecord.Type,
  written: Option.Option<FhirResourceWithId>
): Label => {
  if (
    !Option.exists(
      PlannedRecord.effectiveChoice(planned),
      RecordChoice.is('MergeIntoExistingRecord')
    )
  ) {
    return PlannedRecord.labelOf(planned)
  }
  return Option.isSome(written) ? 'Update' : 'LinkToExisting'
}

/** The part of a resolved record's key that says nothing is written for it, where a record with a write has the resource written. */
const NOTHING_WRITTEN = 'nothing written'

/**
 * Each resolved record, by its planned record, label, id, resolved
 * references and what is written for it.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link resolvedRecordOf}.
 */
const resolvedRecords = Memo.make<ResolvedRecord>()

/**
 * `planned` resolved as `label`, with `id`, the references of `resolved`
 * (its resource as reviewed, resolved) and `written`: the same object each
 * time for the same planned record, label, id, resolved resource and write.
 */
const resolvedRecordOf = (
  { planned, id, resolved }: LandedRecord,
  label: Label,
  written: Option.Option<FhirResourceWithId>
): ResolvedRecord => {
  const resolvedReferences = collectedReferencesOf(resolved)
  return Memo.getOrWorkOut(
    resolvedRecords,
    [
      planned,
      label,
      JSON.stringify(Option.getOrNull(id)),
      resolvedReferences,
      Option.getOrElse(written, (): FhirResourceWithId | string => NOTHING_WRITTEN),
    ],
    () => ({ planned, label, id, resolvedReferences, written })
  )
}

/**
 * `planned` resolved, labelled by what happens to it ({@link labelOf}),
 * `written` written for it; the same object each time for the same planned
 * record, id, resolved resource and write.
 */
const makeRecord = (
  landed: LandedRecord,
  written: Option.Option<FhirResourceWithId>
): ResolvedRecord => resolvedRecordOf(landed, labelOf(landed.planned, written), written)

/**
 * `planned` resolved as unneeded: its choice would write something, but
 * nothing written names it, so nothing is written for it; the same object
 * each time for the same planned record, id and resolved resource.
 */
const makeUnneededRecord = (landed: LandedRecord): ResolvedRecord =>
  resolvedRecordOf(landed, 'Unneeded', Option.none())

export { LabelSchema, labels, makeRecord, makeUnneededRecord }
export type { Label, LandedRecord, ResolvedRecord, Type }
