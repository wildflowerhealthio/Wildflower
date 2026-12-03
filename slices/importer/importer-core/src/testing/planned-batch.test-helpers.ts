import type { BatchEntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { DateTime } from 'effect'

import type { BatchCopies } from '../domain/batch/batch-copies.ts'
import type * as ImportPlan from '../domain/plan/import-plan.ts'
import type { PlannedBatch } from '../domain/plan/planned-batch.ts'
import { defaultFormatSettings, type FormatSettings } from '../formats/registry.ts'

/**
 * Builders for the tests of an import's machines and state: when the files
 * are read, a batch as read, a planned batch, settings that differ from
 * the default, and a server's outcome.
 */

/** The instant the tests' files are read at. */
const READ_AT = DateTime.unsafeMake('2026-11-28T12:00:00Z')

/** A batch as read: what a planned batch holds beside its plan, which no apply reads into. */
const BATCH: BatchCopies = { formats: [], unrecognizedFiles: [] }

/** Another batch as read, told apart from {@link BATCH} by identity alone. */
const BATCH_READ_AGAIN: BatchCopies = { formats: [], unrecognizedFiles: [] }

/** The LifeLabs time zone, for a setting that differs from the default. */
const VANCOUVER = DateTime.zoneUnsafeMakeNamed('America/Vancouver')

/** Every format's settings with the LifeLabs time zone set to `timeZone`. */
const settingsWithZone = (timeZone: DateTime.TimeZone.Named): FormatSettings => ({
  ...defaultFormatSettings,
  'lifelabs-pdf': { ...defaultFormatSettings['lifelabs-pdf'], timeZone },
})

/** Every format's settings with the LifeLabs time zone set to Vancouver. */
const SETTINGS_WITH_VANCOUVER: FormatSettings = settingsWithZone(VANCOUVER)

/** `plan`, planned from {@link BATCH} read under the default settings at {@link READ_AT}. */
const plannedBatchOf = (plan: ImportPlan.Type): PlannedBatch => ({
  batchCopies: BATCH,
  settings: defaultFormatSettings,
  readAt: READ_AT,
  plan,
})

/** The outcome of an entry the server answered with `status`. */
const outcomeOf = (status: string, ok: boolean): BatchEntryOutcome => ({
  target: { label: 'Patient/p-1', id: 'p-1' },
  status,
  ok,
  issues: [],
})

export {
  BATCH,
  BATCH_READ_AGAIN,
  outcomeOf,
  plannedBatchOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
  settingsWithZone,
  VANCOUVER,
}
