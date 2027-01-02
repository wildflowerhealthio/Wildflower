import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import {
  FileSet,
  ImportPlan,
  type FileSetRecord,
  type PlannedBatch,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RequestedSettings,
} from '../domain/index.ts'
import type { FormatKind, FormatSettings } from '../formats/index.ts'
import { PlanningFailure, PlanningMachine } from '../planning/index.ts'
import { type Review, ReviewMachine } from '../review/index.ts'
import {
  fileSetRecordOf,
  detached,
  prescription,
  samplePlan,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import {
  BATCH,
  LIFELABS_IN_VANCOUVER,
  READ_AT,
  REPORT_ID,
} from '../testing/planned-batch.test-helpers.ts'
import { type WriteFailure, WritingMachine } from '../writing/index.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import type { SideEffect } from './import-side-effect.ts'
import { initial, State, type Transition } from './import-state.ts'
import { SettingsStatus, settingsStatusOf } from './settings-status.ts'

/**
 * Builders for the tests of an import's state: the events that plan a
 * batch, the answers to the side effects the state waits on, the state
 * after a fold of events, and what a state says of where it is. Each
 * answer is built by hand, for the very side effect the state waits on.
 * An answer to a side effect the state does not wait on leaves the state
 * as it is.
 */

/** The tests' one pick. */
const PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'a.har', bytes: new TextEncoder().encode('a.har'), lastModified: Option.none() },
]

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second file-set record of her. */
const tyraB: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('tyra', { gender: 'female' })),
  'tyra',
  'b.pdf'
)

/** The Planning machine's `event`, as the import's. */
const planningEvent = (event: PlanningMachine.Event): Event => Event.PlanningMachine({ event })

/** The reviewer's `event`, as the import's. */
const reviewEvent = (event: ReviewMachine.Event): Event => Event.ReviewMachine({ event })

/** The Writing machine's `event`, as the import's. */
const writingEvent = (event: WritingMachine.Event): Event => Event.WritingMachine({ event })

/** A change to the report's settings: set to `formatSettings`, the time zone Vancouver unless given. */
const lifeLabsZoneChanged = (
  formatSettings: FormatSettings['lifelabs-pdf'] = LIFELABS_IN_VANCOUVER
): Event =>
  Event.SettingsChanged({ format: 'lifelabs-pdf', fileSetIds: [REPORT_ID], formatSettings })

/** `state` after each of `events`, in order, and every side effect they gave. */
const folded = (state: State, events: readonly Event[]): Transition =>
  events.reduce<Transition>(
    (transition, event) => {
      const { destination, sideEffects } = apply({ state: transition.destination, event })
      return { destination, sideEffects: [...transition.sideEffects, ...sideEffects] }
    },
    { destination: state, sideEffects: [] }
  )

/** The side effects of `transition` that a handler runs: every one but `Machine.AbortRunning`. */
const handledSideEffectsOf = ({ sideEffects }: Transition): readonly SideEffect[] =>
  sideEffects.filter((sideEffect) => !(sideEffect instanceof Machine.AbortRunning))

/** `state` after each of `events`, in order. */
const afterEvents = (state: State, events: readonly Event[]): State =>
  folded(state, events).destination

/** A new import under the default settings, after `events`. */
const foldOf = (events: readonly Event[]): State => afterEvents(initial, events)

/** The side effect the Planning machine waits on in `state`: at Planning, or the read again beside a review. */
const planningWaitingOn = (state: State): Option.Option<PlanningMachine.SideEffect> =>
  State.$match(state, {
    Picking: () => Option.none(),
    Planning: ({ planning }) => Option.some(planning.waitingOn),
    Failed: () => Option.none(),
    Reviewing: ({ readAgain }) => Option.map(readAgain, ({ waitingOn }) => waitingOn),
    Writing: () => Option.none(),
    Done: () => Option.none(),
  })

/** The write `state` waits on, at Writing. */
const writingWaitingOn = (state: State): Option.Option<WritingMachine.WriteResources> =>
  state._tag === 'Writing' ? Option.some(state.writing.waitingOn) : Option.none()

/** The tag of the side effect `state` waits on, if any. */
const waitingOnTagOf = (state: State): Option.Option<string> =>
  Option.orElse(
    Option.map(planningWaitingOn(state), ({ _tag }) => _tag),
    () => Option.map(writingWaitingOn(state), ({ _tag }) => _tag)
  )

/** `state` after the answer `answer` gives for the side effect the Planning machine waits on; `state` itself when it gives none. */
const answeredBy = (
  state: State,
  answer: (sideEffect: PlanningMachine.SideEffect) => Option.Option<PlanningMachine.Event>
): State =>
  Option.match(Option.flatMap(planningWaitingOn(state), answer), {
    onNone: () => state,
    onSome: (event) => apply({ state, event: Event.PlanningMachine({ event }) }).destination,
  })

/** `state` once the files it waits on are read as {@link BATCH} at {@link READ_AT}. */
const filesWereRead = (state: State): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'ReadFiles'
      ? Option.some(
          PlanningMachine.Event.FilesWereRead({
            answers: sideEffect,
            batch: { ...BATCH, readAt: READ_AT },
          })
        )
      : Option.none()
  )

/** `fileSet` as read under its settings in `settings`, bringing no record, as a read again gives it. */
const readUnderSettingsIn = <K extends FormatKind>(
  settings: RequestedSettings.Type,
  fileSet: FileSet.Of<K>
): FileSet.Of<K> =>
  FileSet.read({
    format: fileSet.format,
    pickedFiles: fileSet.pickedFiles,
    settings: RequestedSettings.requestedSettingsOf(settings, fileSet),
    records: [],
    notes: [],
    answeredDecodeDiagnosticQuestions: [],
  })

/** `state` once the files it waits on are read again, each file set under its settings in the read again's, the batch keeping the instant it was first read. */
const filesWereReadAgain = (state: State): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'ReadFilesAgain'
      ? Option.some(
          PlanningMachine.Event.FilesWereReadAgain({
            answers: sideEffect,
            batch: {
              ...sideEffect.batch,
              fileSets: sideEffect.batch.fileSets.map((fileSet) =>
                readUnderSettingsIn(sideEffect.settings, fileSet)
              ),
            },
          })
        )
      : Option.none()
  )

/** `state` once the batch it waits on is planned as `plan`. */
const batchWasPlanned = (state: State, plan: ImportPlan.Type): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'PlanBatch'
      ? Option.some(PlanningMachine.Event.BatchWasPlanned({ answers: sideEffect, plan }))
      : Option.none()
  )

/** `state` after the read it waits on was read and planned as `plan`. */
const readAndPlannedAs = (state: State, plan: ImportPlan.Type): State =>
  batchWasPlanned(filesWereRead(state), plan)

/** `state` after the read again it waits on was read and planned as `plan`. */
const readAgainPlannedAs = (state: State, plan: ImportPlan.Type): State =>
  batchWasPlanned(filesWereReadAgain(state), plan)

/** An import reviewing `plan` (the sample plan by default), read under the default settings. */
const reviewing = (plan: ImportPlan.Type = samplePlan()): State =>
  readAndPlannedAs(foldOf([Event.FilesPicked({ picks: PICKS })]), plan)

/** The Review machine's state `state` holds; `None` at a phase that holds none. */
const reviewingIn = (state: State): Option.Option<ReviewMachine.State> =>
  State.$match(state, {
    Picking: () => Option.none(),
    Planning: () => Option.none(),
    Failed: () => Option.none(),
    Reviewing: (phase) => Option.some(phase.reviewing),
    Writing: (phase) => Option.some(phase.reviewing),
    Done: (phase) => Option.some(phase.reviewing),
  })

/** The review `state` holds; `None` at a phase that holds none. */
const reviewIn = (state: State): Option.Option<Review> =>
  Option.map(reviewingIn(state), ({ review }) => review)

/** The planned batch of the review `state` holds: its batch as read, and its plan; `None` at a phase that holds none. */
const plannedBatchIn = (state: State): Option.Option<PlannedBatch> =>
  Option.map(
    reviewIn(state),
    ({ fileSets, unreadableFiles, unrecognizedFiles, duplicateFiles, readAt, plan }) => ({
      fileSets,
      unreadableFiles,
      unrecognizedFiles,
      duplicateFiles,
      readAt,
      plan,
    })
  )

/** Whether `state`'s planned batch was read under its requested settings; `None` at a phase that shows no settings. */
const settingsStatusIn = (state: State): Option.Option<SettingsStatus> => {
  if (state._tag !== 'Reviewing' && state._tag !== 'Writing') return Option.none()
  return Option.map(plannedBatchIn(state), ({ fileSets }) =>
    settingsStatusOf({
      requestedSettings: state.requestedSettings,
      fileSets,
      isReadingAgain: state._tag === 'Reviewing' && Option.isSome(state.readAgain),
      lastReadAgainFailure: state.lastReadAgainFailure,
    })
  )
}

/** The key of `fileSetRecord`'s record. */
const keyOf = RecordKeyed.keyOf

/** A choice not to add the prescription. */
const DONT_ADD_PRESCRIPTION = reviewEvent(
  ReviewMachine.Event.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
)

/** Write asked. */
const WRITE_ASKED = reviewEvent(ReviewMachine.Event.WriteAsked())

/** The side effect of `tag` the Planning machine waits on in `state`; a test that asks for another is wrong. */
const waitingOn = <Tag extends PlanningMachine.SideEffect['_tag']>(
  state: State,
  tag: Tag
): Extract<PlanningMachine.SideEffect, { readonly _tag: Tag }> => {
  const sideEffect = Option.getOrThrowWith(
    planningWaitingOn(state),
    () => new Error('The Planning machine waits on nothing')
  )
  if (sideEffect._tag !== tag) throw new Error(`Waits on ${sideEffect._tag}, not ${tag}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its tag is `tag`
  return sideEffect as Extract<PlanningMachine.SideEffect, { readonly _tag: Tag }>
}

/** The write `state` waits on; a test that asks for one with none is wrong. */
const writeOf = (state: State): WritingMachine.WriteResources =>
  Option.getOrThrowWith(writingWaitingOn(state), () => new Error('Waits on no write'))

/** `state` writing, after a write was asked of it. */
const writing = (state: State): State => apply({ state, event: WRITE_ASKED }).destination

/** `state` after the write it waits on failed with `failure`. */
const writeFailed = (state: State, failure: WriteFailure.Type): State =>
  apply({
    state,
    event: writingEvent(
      WritingMachine.Event.WritingResourcesFailed({ answers: writeOf(state), failure })
    ),
  }).destination

/** An import whose planning failed. */
const failed = (): State => {
  const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
  return apply({
    state: picked,
    event: planningEvent(
      PlanningMachine.Event.ReadingFilesFailed({
        answers: waitingOn(picked, 'ReadFiles'),
        failure: PlanningFailure.FilesNotRead(),
      })
    ),
  }).destination
}

/** `state` after the side effect its Planning machine waits on failed: a read again's, while reviewing. */
const planningFailed = (state: State): State =>
  apply({
    state,
    event: planningEvent(
      PlanningMachine.failedAnswerTo(
        Option.getOrThrowWith(
          planningWaitingOn(state),
          () => new Error('The Planning machine waits on nothing')
        )
      )
    ),
  }).destination

/** The planned batch `state` holds; a test that asks for one with none is wrong. */
const plannedBatchOf = (state: State): PlannedBatch =>
  Option.getOrThrowWith(plannedBatchIn(state), () => new Error('No planned batch'))

/** The review `state` holds; a test that asks for one with none is wrong. */
const reviewAt = (state: State): Review =>
  Option.getOrThrowWith(reviewIn(state), () => new Error('No review'))

/** The reviewer's choice for `fileSetRecord`'s record in `state`'s planned batch. */
const chosenFor = (
  state: State,
  fileSetRecord: FileSetRecord.Type
): Option.Option<RecordChoice.Type> =>
  Option.flatMap(
    ImportPlan.get(plannedBatchOf(state).plan, keyOf(fileSetRecord)),
    ({ chosen }) => chosen
  )

/** What a state says of where it is, apart from the planned batch. */
interface Summary {
  readonly phase: State['_tag']
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffectFailure>
  readonly lastWriteFailure: Option.Option<WriteFailure.Type>
  readonly choicesNotCarriedOver: readonly RecordKey.Type[]
  readonly waitingOn: Option.Option<string>
}

/**
 * What `state` says of where it is, apart from the planned batch, which
 * tests compare on their own. A field a phase does not hold is `None` or
 * empty.
 */
const summaryOf = (state: State): Summary => ({
  phase: state._tag,
  settingsStatus: settingsStatusIn(state),
  lastReadAgainFailure:
    state._tag === 'Reviewing' || state._tag === 'Writing'
      ? state.lastReadAgainFailure
      : Option.none(),
  lastWriteFailure: state._tag === 'Reviewing' ? state.lastWriteFailure : Option.none(),
  choicesNotCarriedOver: reviewingIn(state).pipe(
    Option.map(({ choicesNotCarriedOver }) => choicesNotCarriedOver),
    Option.getOrElse(() => [])
  ),
  waitingOn: waitingOnTagOf(state),
})

/** A summary of a state reviewing, with nothing else to say. */
const SETTLED: Summary = {
  phase: 'Reviewing',
  settingsStatus: Option.some(SettingsStatus.Applied()),
  lastReadAgainFailure: Option.none(),
  lastWriteFailure: Option.none(),
  choicesNotCarriedOver: [],
  waitingOn: Option.none(),
}

export {
  afterEvents,
  batchWasPlanned,
  chosenFor,
  DONT_ADD_PRESCRIPTION,
  failed,
  filesWereRead,
  filesWereReadAgain,
  folded,
  foldOf,
  handledSideEffectsOf,
  WRITE_ASKED,
  keyOf,
  lifeLabsZoneChanged,
  PICKS,
  plannedBatchIn,
  plannedBatchOf,
  planningEvent,
  planningFailed,
  planningWaitingOn,
  readAgainPlannedAs,
  readAndPlannedAs,
  reviewAt,
  reviewEvent,
  reviewing,
  settingsStatusIn,
  SETTLED,
  summaryOf,
  tyraB,
  waitingOn,
  writeFailed,
  writeOf,
  writing,
  writingEvent,
}
