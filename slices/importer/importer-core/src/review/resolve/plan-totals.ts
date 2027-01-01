/**
 * Plan totals: how many records an import plan creates, updates and links,
 * and how many need a decision, overall and per file set.
 *
 * @packageDocumentation
 */
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Number as Num, Record } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * Counts over some records of a plan.
 *
 * @remarks
 * `byLabel` counts the records under each label of their resolution
 * (`PlanResolution.Label`), every label present, so the records under `Open`
 * are those waiting on a decision, and a record nothing is written for
 * though its choice would write it counts under `Unneeded`, never `Create`
 * or `Update`. `needsDecision` counts the
 * records listed under Needs a decision, whatever their label; every
 * `Open` record is one of them. `byLabelOutsideNeedsDecision` counts the
 * other records under each label, so it and `needsDecision` count every
 * record once.
 */
interface Counts {
  readonly byLabel: Record.ReadonlyRecord<PlanResolution.Label, number>
  readonly needsDecision: number
  readonly byLabelOutsideNeedsDecision: Record.ReadonlyRecord<PlanResolution.Label, number>
}

/** The counts of the records one file set brought. */
interface FileSetCounts {
  readonly fileSetId: FileSetId.Type<FormatKind>
  readonly counts: Counts
}

/** A plan's counts overall, and per file set in the order the sets first bring a record. */
interface Type {
  readonly overall: Counts
  readonly fileSets: readonly FileSetCounts[]
}

/** `countOf(label)` under each label of `PlanResolution.labels`, every label present and in that order. */
const underEachLabel = (
  countOf: (label: PlanResolution.Label) => number
): Record.ReadonlyRecord<PlanResolution.Label, number> => ({
  Create: countOf('Create'),
  Update: countOf('Update'),
  CombinedIntoNewRecord: countOf('CombinedIntoNewRecord'),
  LinkToExisting: countOf('LinkToExisting'),
  DontAdd: countOf('DontAdd'),
  Open: countOf('Open'),
  Unneeded: countOf('Unneeded'),
})

/**
 * The counts of some records: `recordsLabelled(label)` under each label, of
 * which `needingDecisionLabelled(label)` are listed under Needs a decision.
 */
const makeCounts = (
  recordsLabelled: (label: PlanResolution.Label) => number,
  needingDecisionLabelled: (label: PlanResolution.Label) => number
): Counts => ({
  byLabel: underEachLabel(recordsLabelled),
  needsDecision: Num.sumAll(PlanResolution.labels.map(needingDecisionLabelled)),
  byLabelOutsideNeedsDecision: underEachLabel(
    (label) => recordsLabelled(label) - needingDecisionLabelled(label)
  ),
})

/** The counts of the records the file set of `fileSetId` brought. */
const makeFileSetCounts = (
  fileSetId: FileSetId.Type<FormatKind>,
  counts: Counts
): FileSetCounts => ({
  fileSetId,
  counts,
})

/** A plan's counts: `overall`, and `fileSets` in the order the sets first bring a record. */
const make = (overall: Counts, fileSets: readonly FileSetCounts[]): Type => ({ overall, fileSets })

/** How many records `counts` counts, one per key: every record has one label. */
const recordsOf = (counts: Counts): number => Num.sumAll(Record.values(counts.byLabel))

export { make, makeCounts, makeFileSetCounts, recordsOf }
export type { Counts, Type }
