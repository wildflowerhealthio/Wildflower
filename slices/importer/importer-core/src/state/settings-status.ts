/**
 * Whether the planned batch under review was read under the settings the
 * reviewer last set.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import * as PlanningMachine from '../phases/planning-machine.ts'
import { type FormatKind, formatsChangedBetween, type FormatSettings } from '../registry.ts'

/**
 * Why a read again did not end in a plan read under the settings as set.
 *
 * - `ReadingFilesFailed`: the files could not be read again.
 * - `PlanningBatchFailed`: the files were read again, and the batch could
 *   not be matched against the server and planned.
 */
type ReadAgainFailure = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadingFilesFailed: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  PlanningBatchFailed: Record<never, never>
}>

const ReadAgainFailure = Data.taggedEnum<ReadAgainFailure>()

/** Why a read again failed, from `failedSideEffect`, the side effect of the Planning machine that failed. */
const readAgainFailureOf = (failedSideEffect: PlanningMachine.SideEffect): ReadAgainFailure =>
  PlanningMachine.SideEffect.$match(failedSideEffect, {
    ReadFiles: () => ReadAgainFailure.ReadingFilesFailed(),
    ReadFilesAgain: () => ReadAgainFailure.ReadingFilesFailed(),
    PlanBatch: () => ReadAgainFailure.PlanningBatchFailed(),
  })

/**
 * Whether the plan shown was read under the reviewer's settings.
 *
 * - `Applied`: it was read under every format's settings as set.
 * - `ReadingAgain`: the files are read again under them. The plan shown
 *   stays, and Import waits until the read again finishes.
 * - `NotApplied`: `formats` have settings that differ from those the plan
 *   was read under. The plan shown, and what Import writes, is the one
 *   read before. `readAgainFailure` is why the last read again failed.
 *   It is `None` when none failed since the last one started: the settings
 *   were set while a write was sent, so no read again was tried.
 *
 * Derived, never held: {@link settingsStatusOf}.
 */
type SettingsStatus = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Applied: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadingAgain: Record<never, never>
  NotApplied: {
    readonly formats: readonly FormatKind[]
    readonly readAgainFailure: Option.Option<ReadAgainFailure>
  }
}>

const SettingsStatus = Data.taggedEnum<SettingsStatus>()

/**
 * Whether a plan read under `readUnder` was read under `asSet`, every
 * format's settings as set. `ReadingAgain` while the files are read again.
 * Else `Applied`, or `NotApplied` for the formats whose settings differ,
 * with why the last read again failed (`lastReadAgainFailure`).
 *
 * @param of.asSet - Every format's settings, as set
 * @param of.readUnder - Every format's settings, as the plan was read under them
 * @param of.isReadingAgain - Whether the files are read again
 * @param of.lastReadAgainFailure - The side effect of the last read again
 *   that failed, as the import holds it at Reviewing and Writing
 */
const settingsStatusOf = ({
  asSet,
  readUnder,
  isReadingAgain,
  lastReadAgainFailure,
}: {
  readonly asSet: FormatSettings
  readonly readUnder: FormatSettings
  readonly isReadingAgain: boolean
  readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
}): SettingsStatus => {
  if (isReadingAgain) return SettingsStatus.ReadingAgain()
  const formats = formatsChangedBetween(readUnder, asSet)
  return formats.length === 0
    ? SettingsStatus.Applied()
    : SettingsStatus.NotApplied({
        formats,
        readAgainFailure: Option.map(lastReadAgainFailure, readAgainFailureOf),
      })
}

export { ReadAgainFailure, SettingsStatus, settingsStatusOf }
