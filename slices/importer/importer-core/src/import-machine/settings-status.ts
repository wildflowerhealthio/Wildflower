/**
 * Whether the planned batch under review was read under the settings the
 * reviewer last set.
 *
 * @packageDocumentation
 */
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, Option } from 'effect'

import { type FileSet, RequestedSettings } from '../domain/index.ts'
import type { FormatKind } from '../formats/index.ts'
import { PlanningMachine } from '../planning/index.ts'

/**
 * Why a read again did not end in a plan read under the requested settings.
 *
 * - `ReadingFilesFailed`: the files could not be read again.
 * - `PlanningBatchFailed`: the files were read again, and candidates for
 *   the batch could not be found on the server, so it was not planned.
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
 * Whether `failedSideEffect` ran under `asSet`, each file set's settings as
 * last set: a read again whose settings give every file set of its batch
 * the settings `asSet` gives it, or a plan of a batch whose file sets were
 * each read under its settings in `asSet`. A first read sets no file set's
 * settings, so it ran under them.
 */
const ranUnder = (
  asSet: RequestedSettings.Type,
  failedSideEffect: PlanningMachine.SideEffect
): boolean =>
  PlanningMachine.SideEffect.$match(failedSideEffect, {
    ReadFiles: () => true,
    ReadFilesAgain: ({ batch, settings }) =>
      batch.fileSets.every((fileSet) =>
        RequestedSettings.settingsAreEqual(
          RequestedSettings.requestedSettingsOf(settings, fileSet),
          RequestedSettings.requestedSettingsOf(asSet, fileSet)
        )
      ),
    PlanBatch: ({ batch }) =>
      !batch.fileSets.some((fileSet) => RequestedSettings.hasSettingsChanged(asSet, fileSet)),
  })

/**
 * Whether the plan shown was read under the reviewer's settings.
 *
 * - `Applied`: each file set was read under its requested settings.
 * - `ReadingAgain`: the files are read again under them. The plan shown
 *   stays, and Import waits until the read again finishes.
 * - `NotApplied`: the file sets of `fileSetIds` have requested settings that are
 *   not the ones they were read under. The plan shown, and what Import
 *   writes, is the one read before. `readAgainFailure` is why the last read
 *   again failed, when it ran under the requested settings. It is `None` when
 *   no read again failed under them: they were set while a write was sent,
 *   so none was tried under them.
 *
 * Derived, never held: {@link settingsStatusOf}.
 */
type SettingsStatus = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Applied: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadingAgain: Record<never, never>
  NotApplied: {
    readonly fileSetIds: Arr.NonEmptyReadonlyArray<FileSetId.Type<FormatKind>>
    readonly readAgainFailure: Option.Option<ReadAgainFailure>
  }
}>

const SettingsStatus = Data.taggedEnum<SettingsStatus>()

/**
 * Whether `fileSets`, a plan's file sets as read, were read under
 * `requestedSettings`, each file set's requested settings. `ReadingAgain` while
 * the files are read again. Else `Applied`, or `NotApplied` for the file
 * sets whose requested settings are not those they were read under, with why
 * the last read again failed (`lastReadAgainFailure`) when it ran under the
 * requested settings.
 *
 * @param of.requestedSettings - Each file set's settings, as set
 * @param of.fileSets - The plan's file sets, each with the settings it was read under
 * @param of.isReadingAgain - Whether the files are read again
 * @param of.lastReadAgainFailure - The side effect of the last read again
 *   that failed, as the import holds it at Reviewing and Writing
 */
const settingsStatusOf = ({
  requestedSettings,
  fileSets,
  isReadingAgain,
  lastReadAgainFailure,
}: {
  readonly requestedSettings: RequestedSettings.Type
  readonly fileSets: readonly FileSet.Type[]
  readonly isReadingAgain: boolean
  readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
}): SettingsStatus => {
  if (isReadingAgain) return SettingsStatus.ReadingAgain()
  const fileSetIds = fileSets
    .filter((fileSet) => RequestedSettings.hasSettingsChanged(requestedSettings, fileSet))
    .map(({ id }) => id)
  return Arr.isNonEmptyReadonlyArray(fileSetIds)
    ? SettingsStatus.NotApplied({
        fileSetIds,
        readAgainFailure: lastReadAgainFailure.pipe(
          Option.filter((failedSideEffect) => ranUnder(requestedSettings, failedSideEffect)),
          Option.map(readAgainFailureOf)
        ),
      })
    : SettingsStatus.Applied()
}

export { ReadAgainFailure, SettingsStatus, settingsStatusOf }
