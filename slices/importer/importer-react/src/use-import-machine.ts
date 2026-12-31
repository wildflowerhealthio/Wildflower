// oxlint-disable import/max-dependencies -- the hook runs the import's machine over every phase's machine, each importer-core sub-path its own module
/**
 * The import the importer screen holds. The screen's actions deliver
 * events to its machine, and the side effects those events give run
 * through the authed runner: reading the picked files, planning the batch
 * against the server, and writing it.
 *
 * @packageDocumentation
 */
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { type RunAuthed, useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { type RecordChoice, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import {
  type DecodeRequirements,
  type FormatKind,
  type FormatSettings,
} from '@wildflowerhealthio/importer-core/formats'
import { ImportMachine } from '@wildflowerhealthio/importer-core/import-machine'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  type PlanningMachine,
} from '@wildflowerhealthio/importer-core/planning'
import { ReviewMachine, type SamePersonAnswer } from '@wildflowerhealthio/importer-core/review'
import type { PickedFile, FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import {
  type EffectAction,
  useEffectAction,
  useSubscribable,
} from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Cause, Context, type Data, DateTime, Effect, Layer, Option } from 'effect'
import { useMemo, useState } from 'react'

import { SERVER_RESOURCES_QUERY_KEY, SOURCE_FILES_QUERY_KEY } from './queries/keys.ts'
import { formatRegistry } from './registry.ts'

/**
 * How a choice action ended: `Changed` once its change is delivered, or
 * `Cancelled` when the reviewer cancelled the confirm the page asked first
 * (`ImportActionsProvider`). A control the change takes away moves focus
 * on `Changed`; every other caller ignores it.
 */
type ChoiceChangeOutcome = 'Changed' | 'Cancelled'

/** A Review machine event that changes choices: a choice made, choices reset, an existing record picked, several incoming records combined, or a same-person question answered. */
type ChoiceChangeEvent = Data.TaggedEnum.Value<
  ReviewMachine.Event,
  | 'ChoiceMade'
  | 'ChoicesReset'
  | 'ExistingRecordPicked'
  | 'IncomingRecordsCombined'
  | 'SamePersonAnswered'
>

/** Two incoming records said to be one, as the Review machine's `IncomingRecordsCombined` holds it. */
type IncomingRecordsCombination = Omit<
  Data.TaggedEnum.Value<ReviewMachine.Event, 'IncomingRecordsCombined'>,
  '_tag'
>

/**
 * The screen's actions. Each delivers one event to the import; the three
 * choice actions deliver theirs through `changeChoices`.
 */
interface ImportActions {
  /**
   * Deliver `FilesPicked`: read `picks` into a plan to review, at any
   * phase, aborting a read or a plan under way. No picks change nothing.
   */
  readonly pickFiles: (picks: readonly PickedFile.NamedBytes[]) => void
  /**
   * Deliver the Review machine's `ChoiceMade`: make `choice` the
   * reviewer's choice for every record under one of `keys`. Taken only at
   * Reviewing. The last write's failure stays.
   */
  readonly makeChoice: (
    keys: Iterable<RecordKey.Type>,
    choice: RecordChoice.Type
  ) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver the Review machine's `ExistingRecordPicked`: merge the record
   * under `key` into `existing`, an existing record the reviewer picked,
   * taking the fields that fill a gap in it. It is a choice, as
   * `makeChoice` makes one. Taken only at Reviewing, and only when the plan
   * under review holds a record under `key`.
   */
  readonly pickExistingRecord: (
    key: RecordKey.Type,
    existing: FhirResourceWithId
  ) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver the Review machine's `IncomingRecordsCombined`: combine the
   * records under `otherConstituents` into the incoming record under
   * `terminal`, the kept one, and make `editOfTerminal` that record's edit
   * when the reviewer made one. It removes the other constituents' own
   * edits without asking: the combine dialog (`CombineRecordsDialog`) has
   * said so before it is called. Taken only at Reviewing, and only when the
   * records can be combined.
   */
  readonly combineIncomingRecords: (
    combination: IncomingRecordsCombination
  ) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver the Review machine's `SamePersonAnswered`: every choice the
   * answer of a same-person question makes, in one step. As for
   * `combineIncomingRecords`, the edits a combination replaces are removed
   * without asking. Taken only at Reviewing.
   */
  readonly answerSamePersonQuestion: (answer: SamePersonAnswer) => Promise<ChoiceChangeOutcome>
  /**
   * Take back the answer of a same-person question: `ChoicesReset` for the
   * records it decided, under `decided`, then `RecordEditSet` with `None`
   * for each record under `combinedJsons`, whose edit is a combined
   * record's JSON that answer made. A reset alone leaves that JSON on its
   * record, which would be asked about again stating what the others added.
   * The page asks first when it removes an edit.
   */
  readonly takeBackSamePersonAnswer: (answered: {
    readonly decided: readonly RecordKey.Type[]
    readonly combinedJsons: readonly RecordKey.Type[]
  }) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver the Review machine's `RecordEditSet`: make `edit` the resource
   * of the record under `key`, in place of the one decoded, or take its
   * edit away with `None`. Taken only at Reviewing, and only when the plan
   * under review holds a record under `key`. A read again keeps no edit;
   * the page shows how many were not carried over.
   */
  readonly setRecordEdit: (key: RecordKey.Type, edit: Option.Option<FhirResource>) => void
  /**
   * Deliver the Review machine's `ChoicesReset`: clear the reviewer's
   * choice for every record under one of `keys`, back to its suggestion.
   * Taken only at Reviewing. The last write's failure stays.
   */
  readonly resetChoices: (keys: Iterable<RecordKey.Type>) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver `change`, one of the Review machine's choice events:
   * `makeChoice`, `pickExistingRecord` and `resetChoices` each build theirs
   * ({@link choiceActionsOf}) and deliver it through this one. Taken only
   * at Reviewing.
   */
  readonly changeChoices: (change: ChoiceChangeEvent) => Promise<ChoiceChangeOutcome>
  /**
   * Deliver `SettingsChanged`: make `formatSettings` the settings of the
   * file sets of `fileSetIds`, each of `format`, at Reviewing and Writing. At
   * Reviewing it also starts a read again: every file set whose settings
   * are not those it was read under is read again, and the batch is
   * planned again. The reviewer's choices are carried over for the records the new
   * plan still has; the page shows how many were not carried over. A read again
   * under way is aborted.
   */
  readonly changeSettings: <K extends FormatKind>(
    format: K,
    fileSetIds: Arr.NonEmptyReadonlyArray<FileSetId.Type<K>>,
    formatSettings: FormatSettings[K]
  ) => void
  /**
   * Deliver `ReadAgainAsked`: at Reviewing, start a read again under the
   * requested settings, as a settings change does, aborting one under way.
   * At any other phase it changes nothing.
   */
  readonly askToReadAgain: () => void
  /**
   * Deliver the Review machine's `WriteAsked`: write the plan under review
   * as one transaction. Taken only at Reviewing, while no read again is
   * under way, when the write is ready and writes something.
   */
  readonly askToWrite: () => void
  /**
   * Deliver `StartedOver`: go back to choosing files, from the plan or from
   * the read of the batch (Cancel import).
   * What is read or planned is dropped, and a read or a plan under way is
   * aborted. A write under way still lands and the queries it changes are
   * invalidated; only its answer is not taken.
   */
  readonly startOver: () => void
}

/**
 * What the import's side effects run with: the authed runner, and the
 * query client whose queries a write changes.
 */
class SideEffectServices extends Context.Tag('importer-react/SideEffectServices')<
  SideEffectServices,
  { readonly runAuthed: RunAuthed; readonly queryClient: QueryClient }
>() {}

/**
 * What the Planning machine's side effects run with on the screen: this
 * package's format registry (`formatRegistry`), and the records' candidates
 * and the external references' targets found on the server.
 */
const PLANNING_ENVIRONMENT: PlanningMachine.Environment<
  FindCandidates.Failure,
  DecodeRequirements | FhirR4ResourcesHttpApiClient
> = {
  registry: formatRegistry,
  findCandidates: FindCandidates.findCandidatesOnServer,
  findExternalReferenceTargets: FindExternalReferenceTargets.findExternalReferenceTargetsOnServer,
}

/**
 * The event that answers `sideEffect`, from `ImportMachine.handleSideEffect`
 * with the pdfjs text extractor, in the reader's own time zone, run through `runAuthed`. It fails with
 * the rejection itself when the runner's promise rejects. Interrupting it
 * aborts the run's signal, which interrupts the run.
 */
const runThroughAuthedRunner = (
  runAuthed: RunAuthed,
  sideEffect: ImportMachine.SideEffect
): Effect.Effect<ImportMachine.Event, unknown> =>
  Effect.tryPromise({
    try: (signal) =>
      runAuthed(
        ImportMachine.handleSideEffect(PLANNING_ENVIRONMENT, sideEffect).pipe(
          Effect.provide(positionedTextExtractorPdfjs),
          Effect.provide(DateTime.layerCurrentZoneLocal)
        ),
        { signal }
      ),
    catch: (rejection) => rejection,
  })

/** The answer to `sideEffect` when its run was rejected with `rejection`: the rejection logged as the cause, and the side effect's failed answer. */
const failedAnswerOnRejection = (
  sideEffect: ImportMachine.SideEffect,
  rejection: unknown
): Effect.Effect<ImportMachine.Event> =>
  Effect.as(
    Effect.logError(
      "A side effect's run through the authed runner was rejected",
      Cause.fail(rejection)
    ),
    ImportMachine.failedAnswerTo(sideEffect)
  )

/** Invalidate the queries a write changes: the source-file list and the server records. */
const invalidateAfterWrite = (queryClient: QueryClient): Effect.Effect<void> =>
  Effect.sync(() => {
    void queryClient.invalidateQueries({ queryKey: SOURCE_FILES_QUERY_KEY })
    void queryClient.invalidateQueries({ queryKey: SERVER_RESOURCES_QUERY_KEY })
  })

/**
 * The event that answers `sideEffect`, run through the authed runner the
 * delivery provided (`SideEffectServices`). It never fails.
 *
 * @remarks
 * `ImportMachine.handleSideEffect` never fails: a failure of a machine's
 * handler is logged there and answered with the side effect's failed
 * answer. When the runner's promise rejects, the rejection is logged and
 * the side effect is answered as failed (`ImportMachine.failedAnswerTo`):
 * a read ends at Failed, a read again ends with the review as it was, and
 * a write goes back to Reviewing as `Unanswered`. A run that outlasts its
 * time limit ends the same way, answered by `ImportMachine.handleSideEffect`.
 *
 * A read or a plan can be interrupted, which stops its run. A write
 * cannot: once started it runs to its end and invalidates the queries, and an
 * interruption takes effect after it. Its time limit still ends it:
 * `runAuthed` runs it on a fiber of its own, which `Effect.uninterruptible`
 * here does not reach.
 */
const handleSideEffectThroughAuthedRunner = (
  sideEffect: ImportMachine.SideEffect
): Effect.Effect<ImportMachine.Event, never, SideEffectServices> =>
  Effect.flatMap(SideEffectServices, ({ runAuthed, queryClient }) => {
    const answer = runThroughAuthedRunner(runAuthed, sideEffect).pipe(
      Effect.catchAll((rejection) => failedAnswerOnRejection(sideEffect, rejection))
    )
    return sideEffect._tag === 'WritingMachine'
      ? answer.pipe(
          // A write may have landed however its run ended.
          Effect.ensuring(invalidateAfterWrite(queryClient)),
          Effect.uninterruptible
        )
      : answer
  })

/**
 * The choice actions, each building its Review machine event from its
 * arguments and delivering it with `changeChoices`.
 */
const choiceActionsOf = (
  changeChoices: ImportActions['changeChoices']
): Pick<ImportActions, 'makeChoice' | 'pickExistingRecord' | 'resetChoices'> => ({
  makeChoice: (keys, choice) =>
    changeChoices(ReviewMachine.Event.ChoiceMade({ keys: Arr.fromIterable(keys), choice })),
  pickExistingRecord: (key, existing) =>
    changeChoices(ReviewMachine.Event.ExistingRecordPicked({ key, existing })),
  resetChoices: (keys) =>
    changeChoices(ReviewMachine.Event.ChoicesReset({ keys: Arr.fromIterable(keys) })),
})

/** A choice action's outcome once its event is delivered: the screen asks nothing, so every choice change is made. */
const CHANGED: Promise<ChoiceChangeOutcome> = Promise.resolve('Changed')

/**
 * The screen's actions over `machine`. Each delivers its event through
 * `runDelivery`, which provides the side effects' services, so the side
 * effects the event gives, and those their answers give, run with them. A
 * delivery that dies is logged, and `onDeliveryDied` is called with its
 * cause. A delivery that ends interrupted from inside is logged and no
 * more; one interrupted by `runDelivery`, when the screen unmounts, ends
 * with nothing logged.
 */
const actionsOf = (
  machine: Machine.Type<ImportMachine.State, ImportMachine.Event, SideEffectServices>,
  onDeliveryDied: (cause: Cause.Cause<never>) => void,
  runDelivery: EffectAction<SideEffectServices>
): ImportActions => {
  const deliver = (event: ImportMachine.Event): void => {
    void runDelivery(
      machine.deliver(event).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logError('The import could not take the event', cause).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (!Cause.isInterruptedOnly(cause)) onDeliveryDied(cause)
              })
            )
          )
        )
      )
    )
  }
  const deliverToReview = (event: ReviewMachine.Event): void => {
    deliver(ImportMachine.Event.ReviewMachine({ event }))
  }
  const changeChoices = (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
    deliverToReview(change)
    return CHANGED
  }
  const setRecordEdit: ImportActions['setRecordEdit'] = (key, edit) => {
    deliverToReview(ReviewMachine.Event.RecordEditSet({ key, edit }))
  }
  return {
    pickFiles: (picks) => {
      deliver(ImportMachine.Event.FilesPicked({ picks }))
    },
    ...choiceActionsOf(changeChoices),
    changeChoices,
    combineIncomingRecords: (combination) =>
      changeChoices(ReviewMachine.Event.IncomingRecordsCombined(combination)),
    answerSamePersonQuestion: (answer) =>
      changeChoices(ReviewMachine.Event.SamePersonAnswered(answer)),
    takeBackSamePersonAnswer: ({ decided, combinedJsons }) => {
      const outcome = changeChoices(ReviewMachine.Event.ChoicesReset({ keys: decided }))
      for (const key of combinedJsons) setRecordEdit(key, Option.none())
      return outcome
    },
    setRecordEdit,
    changeSettings: (format, fileSetIds, formatSettings) => {
      deliver(ImportMachine.Event.SettingsChanged({ format, fileSetIds, formatSettings }))
    },
    askToReadAgain: () => {
      deliver(ImportMachine.Event.ReadAgainAsked())
    },
    askToWrite: () => {
      deliverToReview(ReviewMachine.Event.WriteAsked())
    },
    startOver: () => {
      deliver(ImportMachine.Event.StartedOver())
    },
  }
}

/**
 * The importer screen's import: its state and its actions, over the
 * authed runner from router context and the query client from React
 * Query's provider.
 *
 * @remarks
 * The hook makes one machine for as long as the screen is mounted, in a
 * lazy `useState` initialiser. Making it runs nothing, so StrictMode's
 * second call of the initialiser handles no side effect. Every action
 * delivers one event to it ({@link ImportActions}) and returns before the
 * event is applied: the event is applied after the action returns, never
 * inside it. The machine applies its events one at a time, so two actions
 * in one tick compose, each seeing what the one before left. What each
 * event does at each phase is `ImportMachine.apply`'s.
 *
 * A delivery that dies is logged with `Effect.logError`, and the hook
 * throws what it died of on its next render (`Cause.squash`), so the
 * nearest error boundary shows it. An app that mounts the screen puts a
 * crash-reporting boundary around it, as `importer-web`'s Import tab does,
 * so it is reported too. A delivery dies when an apply throws,
 * as resolving a plan does on a defect (the Review machine resolves in its
 * apply), or when a side effect's handler dies. The machine's state stays
 * where the last apply left it, which can be a state that waits on an
 * answer that will not come, so the screen does not go on showing it.
 *
 * The machine gives each side effect once, to its handler
 * ({@link handleSideEffectThroughAuthedRunner}). Each action provides the
 * `runAuthed` and query client of the render that built it
 * (`SideEffectServices`). The side effects its event gives run with them,
 * and so do the side effects their answers give. A new `runAuthed` or query
 * client makes no new machine: the render that brings it builds new
 * actions, which provide it to the events they deliver.
 *
 * When the screen unmounts, every delivery in flight is interrupted
 * (`useEffectAction`'s `interruptOnUnmount`), and no answer is applied
 * after it. A read or a plan in flight is stopped, so a read is followed
 * by no plan against the server. A write in flight cannot be interrupted:
 * it lands, and the source-file list and the server records are
 * invalidated. StrictMode's unmount and mount again, before any action,
 * has nothing in flight to interrupt.
 *
 * The hook builds no review: the phase holds it from Reviewing to Done,
 * and `ReviewedPlan` shows it.
 */
const useImportMachine = (): {
  /**
   * The import's state: the phase it is at.
   */
  readonly state: ImportMachine.State
  /**
   * The import's actions: one object while the authed runner and the query
   * client stay the same from render to render.
   *
   * @remarks
   * `useMemo` holds them. React may drop a memo's cache, though it does
   * not today while the component stays mounted; if it did, the next
   * render would build new actions, which only renders every memoised row
   * and card again. They would still deliver to the same machine with the
   * same runner and query client, so nothing an action does would change.
   */
  readonly actions: ImportActions
} => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [machine] = useState(() =>
    Effect.runSync(
      Machine.make({
        initial: ImportMachine.initial,
        apply: ImportMachine.apply,
        handle: handleSideEffectThroughAuthedRunner,
      })
    )
  )
  const [causeOfDiedDelivery, setCauseOfDiedDelivery] = useState<Option.Option<Cause.Cause<never>>>(
    Option.none()
  )
  const state = useSubscribable(machine.state)
  const sideEffectServices = useMemo(
    () => Layer.succeed(SideEffectServices, { runAuthed, queryClient }),
    [runAuthed, queryClient]
  )
  const runDelivery = useEffectAction(sideEffectServices, { interruptOnUnmount: true })
  const actions = useMemo(
    () => actionsOf(machine, (cause) => setCauseOfDiedDelivery(Option.some(cause)), runDelivery),
    [machine, runDelivery]
  )
  if (Option.isSome(causeOfDiedDelivery)) throw Cause.squash(causeOfDiedDelivery.value)

  return { state, actions }
}

export { choiceActionsOf, useImportMachine }
export type { ChoiceChangeEvent, ChoiceChangeOutcome, ImportActions, IncomingRecordsCombination }
