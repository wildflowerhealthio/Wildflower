import type { EntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { PickedFile, FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { type Array as Arr, DateTime, Effect, Option } from 'effect'

import * as FileSet from '../domain/batch/file-set.ts'
import * as RequestedSettings from '../domain/batch/requested-settings.ts'
import type * as ImportPlan from '../domain/plan/import-plan.ts'
import type { BatchAsRead, PlannedBatch } from '../domain/plan/planned-batch.ts'
import { formatRegistry, type FormatSettings } from '../formats/registry.ts'

/**
 * Builders for the tests of an import's machines and state: when the files
 * are read, a batch as read of one LifeLabs report, a planned batch,
 * settings that differ from the default, and a server's outcome.
 */

/** The time zone the tests' reader is in. */
const READER_TIME_ZONE = DateTime.zoneUnsafeMakeNamed('America/Toronto')

/** The tests' reader's time zone as the current one, which a read takes the instant it is read at in. */
const IN_READER_TIME_ZONE = DateTime.layerCurrentZone(READER_TIME_ZONE)

/** The instant the tests' files are read at, in the reader's time zone. */
const READ_AT = DateTime.unsafeMakeZoned('2026-11-28T12:00:00Z', { timeZone: READER_TIME_ZONE })

/** The picked files of the tests' one file set: a LifeLabs report. */
const REPORT_PICKED_FILES: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash> = [
  await Effect.runPromise(
    PickedFile.precomputeContentHash({
      id: '0:report.pdf',
      fileName: 'report.pdf',
      bytes: new TextEncoder().encode('report'),
      lastModified: Option.none(),
    })
  ),
]

/** The id of the tests' one file set. */
const REPORT_ID: FileSetId.Type<'lifelabs-pdf'> = FileSetId.make(
  'lifelabs-pdf',
  REPORT_PICKED_FILES
)

/** The LifeLabs time zone, for a setting that differs from the default. */
const VANCOUVER = DateTime.zoneUnsafeMakeNamed('America/Vancouver')

/** The LifeLabs default settings, which the report is first read under. */
const LIFELABS_DEFAULT: FormatSettings['lifelabs-pdf'] =
  formatRegistry['lifelabs-pdf'].defaultSettings

/** The LifeLabs settings with the time zone `timeZone`. */
const lifeLabsSettingsInZone = (
  timeZone: DateTime.TimeZone.Named
): FormatSettings['lifelabs-pdf'] => makeLifeLabsPdfSettings({ ...LIFELABS_DEFAULT, timeZone })

/** The LifeLabs settings with the time zone Vancouver. */
const LIFELABS_IN_VANCOUVER = lifeLabsSettingsInZone(VANCOUVER)

/** The report's settings set to {@link LIFELABS_IN_VANCOUVER}. */
const SETTINGS_BY_ID_WITH_VANCOUVER: RequestedSettings.Type = RequestedSettings.withSettingsChanged(
  RequestedSettings.empty,
  {
    format: 'lifelabs-pdf',
    fileSetIds: [REPORT_ID],
    formatSettings: LIFELABS_IN_VANCOUVER,
  }
)

/** The report read under `settings`, bringing no record: no apply reads into its records. */
const reportReadUnder = (settings: FormatSettings['lifelabs-pdf']): FileSet.Type =>
  FileSet.read({
    format: 'lifelabs-pdf',
    pickedFiles: REPORT_PICKED_FILES,
    settings,
    records: [],
    notes: [],
    answeredDecodeDiagnosticQuestions: [],
  })

/** A batch as read, but for when: the report read under the default settings. */
const BATCH: Omit<BatchAsRead, 'readAt'> = {
  fileSets: [reportReadUnder(LIFELABS_DEFAULT)],
  unreadableFiles: [],
  unrecognizedFiles: [],
  duplicateFiles: [],
}

/** {@link BATCH} read again under {@link SETTINGS_BY_ID_WITH_VANCOUVER}. */
const BATCH_READ_AGAIN: Omit<BatchAsRead, 'readAt'> = {
  ...BATCH,
  fileSets: [reportReadUnder(LIFELABS_IN_VANCOUVER)],
}

/** `plan`, planned from {@link BATCH} read at {@link READ_AT}. */
const plannedBatchOf = (plan: ImportPlan.Type): PlannedBatch => ({
  ...BATCH,
  readAt: READ_AT,
  plan,
})

/** The outcome of an entry the server answered with `status`. */
const outcomeOf = (status: string, ok: boolean): EntryOutcome.Type => ({
  target: { label: 'Patient/p-1', id: 'p-1' },
  status,
  ok,
  issues: [],
})

export {
  IN_READER_TIME_ZONE,
  BATCH,
  BATCH_READ_AGAIN,
  LIFELABS_IN_VANCOUVER,
  lifeLabsSettingsInZone,
  outcomeOf,
  plannedBatchOf,
  READ_AT,
  READER_TIME_ZONE,
  REPORT_ID,
  SETTINGS_BY_ID_WITH_VANCOUVER,
  LIFELABS_DEFAULT,
  VANCOUVER,
}
