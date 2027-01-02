/**
 * Plan totals: how many records an import plan creates, updates and links,
 * and how many need a decision, overall and per file set.
 *
 * @packageDocumentation
 */
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Number as Num, Record } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import type * as PlanResolution from './plan-resolution.ts'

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

/** A count of zero under each label of `PlanResolution.labels`, every label present and in that order: the counts of no records, which any counts by label are built over. */
const ZERO_BY_LABEL: Record.ReadonlyRecord<PlanResolution.Label, number> = {
  Create: 0,
  Update: 0,
  CombinedIntoNewRecord: 0,
  LinkToExisting: 0,
  DontAdd: 0,
  Open: 0,
  Unneeded: 0,
}

/**
 * The counts of some records: `byLabel` under each label, of which
 * `needingDecisionByLabel` are listed under Needs a decision.
 */
const makeCounts = (
  byLabel: Record.ReadonlyRecord<PlanResolution.Label, number>,
  needingDecisionByLabel: Record.ReadonlyRecord<PlanResolution.Label, number>
): Counts => ({
  byLabel,
  needsDecision: Num.sumAll(Record.values(needingDecisionByLabel)),
  byLabelOutsideNeedsDecision: Record.map(
    byLabel,
    (count, label) => count - needingDecisionByLabel[label]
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

export { make, makeCounts, makeFileSetCounts, recordsOf, ZERO_BY_LABEL }
export type { Counts, Type }
