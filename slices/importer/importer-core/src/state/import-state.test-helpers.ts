import type { BatchEntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Option } from 'effect'

import * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import { samplePlan } from '../pipeline/plan/import-plan.test-helpers.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import { defaultFormatSettings, type FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import * as ImportState from './import-state.ts'
import type { PlanUnderReview } from './review.ts'

/**
 * Builders for the tests of an import's state: a batch as read and its
 * plan, the events that read it and set a setting, and the state after a
 * fold of events. Each work report is built by hand, under the generation
 * the state asks the work under.
 */

/** The instant the tests' files are read at. */
const READ_AT = DateTime.unsafeMake('2026-11-28T12:00:00Z')

/** The tests' one pick. */
const PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'a.har', bytes: new TextEncoder().encode('a.har') },
]

/** A batch as read: what the state holds beside a plan, which no reducer reads into. */
const BATCH: BatchCopies = { formats: [], unrecognizedFiles: [] }

/** The LifeLabs time zone, for a setting that differs from the default. */
const VANCOUVER = DateTime.zoneUnsafeMakeNamed('America/Vancouver')

/** A change to the LifeLabs settings: its time zone set to `timeZone`. */
const lifeLabsZoneChanged = (timeZone: DateTime.TimeZone.Named = VANCOUVER): ImportEvent.Type =>
  ImportEvent.SettingsChanged({
    format: 'lifelabs-pdf',
    settings: { ...defaultFormatSettings['lifelabs-pdf'], timeZone },
  })

/** `state` after each of `events`, in order. */
const afterEvents = (
  state: ImportState.Type,
  events: readonly ImportEvent.Type[]
): ImportState.Type => events.reduce(ImportState.apply, state)

/** A new import under the default settings, after `events`. */
const foldOf = (events: readonly ImportEvent.Type[]): ImportState.Type =>
  afterEvents(ImportState.initial(defaultFormatSettings), events)

/** The generation of the work `state` asks for; a test that asks with no work pending is wrong. */
const pendingGenerationOf = (state: ImportState.Type): number =>
  Option.getOrThrowWith(
    Option.map(ImportState.pendingWorkOf(state), ({ generation }) => generation),
    () => new Error('The state asks for no work')
  )

/** `state` after the report `reportOf` builds for the work it asks for, under its generation. */
const reported = (
  state: ImportState.Type,
  reportOf: (generation: number) => ImportEvent.Type
): ImportState.Type => ImportState.apply(state, reportOf(pendingGenerationOf(state)))

/** The report that the read of {@link PICKS} landed as `plan`. */
const readLandedAs =
  (plan: ImportPlan.Type) =>
  (generation: number): ImportEvent.Type =>
    ImportEvent.ReadLanded({ generation, batchCopies: BATCH, plan, readAt: READ_AT })

/** The report that a read again landed as `plan`. */
const readAgainLandedAs =
  (plan: ImportPlan.Type) =>
  (generation: number): ImportEvent.Type =>
    ImportEvent.ReadAgainLanded({ generation, batchCopies: BATCH, plan })

/** An import reviewing `plan` (the sample plan by default), read under the default settings. */
const reviewing = (plan: ImportPlan.Type = samplePlan()): ImportState.Type =>
  reported(foldOf([ImportEvent.FilesPicked({ picks: PICKS })]), readLandedAs(plan))

/** The plan under review `state`'s phase holds; `None` in a phase that holds none. */
const planUnderReviewOf = ({ phase }: ImportState.Type): Option.Option<PlanUnderReview> =>
  phase._tag === 'Reviewing' || phase._tag === 'Importing' || phase._tag === 'Imported'
    ? Option.some(phase.planUnderReview)
    : Option.none()

/** The key of `copy`'s record. */
const keyOf = PlacedResource.recordKeyOf

/** The outcome of an entry the server answered with `status`. */
const outcomeOf = (status: string, ok: boolean): BatchEntryOutcome => ({
  target: { label: 'Patient/p-1', id: 'p-1' },
  status,
  ok,
  issues: [],
})

/** Every format's settings as the tests' setting change leaves them. */
const SETTINGS_WITH_VANCOUVER: FormatSettings = {
  ...defaultFormatSettings,
  'lifelabs-pdf': { ...defaultFormatSettings['lifelabs-pdf'], timeZone: VANCOUVER },
}

export {
  afterEvents,
  foldOf,
  keyOf,
  lifeLabsZoneChanged,
  outcomeOf,
  pendingGenerationOf,
  PICKS,
  planUnderReviewOf,
  readAgainLandedAs,
  readLandedAs,
  reported,
  reviewing,
  SETTINGS_WITH_VANCOUVER,
}
