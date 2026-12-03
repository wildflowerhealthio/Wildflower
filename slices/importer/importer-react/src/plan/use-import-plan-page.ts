/**
 * The import plan page's logic. It holds an import's machine for as long
 * as the page is mounted, delivers the page's events to it, and runs its
 * side effects against the server.
 *
 * @packageDocumentation
 */
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { type RunAuthed, useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodeRequirements,
  defaultFormatSettings,
  type FormatKind,
  type FormatSettings,
  ImportMachine,
  matchAgainstServer,
  type MatchFailure,
  type PlanningEnvironment,
  type RecordChoice,
  type RecordKey,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import { useSubscribable } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Effect, Ref } from 'effect'
import { useEffect, useMemo, useState } from 'react'

import { SERVER_RESOURCES_QUERY_KEY, SOURCE_FILES_QUERY_KEY } from '../queries/keys.ts'
import { formatRegistry } from '../registry.ts'

/** The page's actions, each of which delivers one event. */
interface ImportPlanActions {
  /** Read `picks` into a plan to review; nothing for no picks. */
  readonly read: (picks: readonly PickedFile.NamedBytes[]) => void
  /**
   * Make `choice` the reviewer's choice for every record under one of
   * `keys`, while reviewing, keeping the last write's failure.
   */
  readonly choose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /**
   * Merge the record under `key` into `existing`, an existing record the
   * reviewer picked. The merge takes the fields that fill a gap in it. It
   * is a choice, as `choose` makes one. Nothing changes when the plan under
   * review holds no record under `key`.
   */
  readonly chooseExisting: (key: RecordKey.Type, existing: FhirResourceWithId) => void
  /**
   * Clear the reviewer's choice for every record under one of `keys`, back
   * to its suggestion, while reviewing, keeping the last write's failure.
   */
  readonly reset: (keys: Iterable<RecordKey.Type>) => void
  /**
   * Make `formatSettings` the settings of `format`, and, while reviewing,
   * read that format's files again under them, plan the batch again and
   * keep the reviewer's choices.
   */
  readonly applySettings: <K extends FormatKind>(
    format: K,
    formatSettings: FormatSettings[K]
  ) => void
  /**
   * While reviewing, read again every format whose settings were not
   * applied to the plan under review, as a settings change does.
   */
  readonly applySettingsAgain: () => void
  /** Write the plan under review as one transaction, when it is ready to write. */
  readonly importPlan: () => void
  /** Drop whatever is read, planned or written, and go back to choosing files, keeping the settings. */
  readonly startOver: () => void
}

/** What the page drives the import through: its state and its actions. */
interface ImportPlanPage extends ImportPlanActions {
  /**
   * The import's state: the phase it is at (`phase`), and every format's
   * settings as the reviewer last set them (`settings`), what the next
   * read runs under.
   */
  readonly state: ImportMachine.State
}

/** What the Planning machine's handlers run with on the page: the registered formats, matched against the server. */
const PAGE_ENVIRONMENT: PlanningEnvironment<
  MatchFailure,
  DecodeRequirements | FhirR4ResourcesHttpApiClient
> = { registry: formatRegistry, matcher: matchAgainstServer }

/** What the page runs side effects with: its latest authed runner, and the query client a write refreshes. */
interface SideEffectServices {
  readonly runAuthed: RunAuthed
  readonly queryClient: QueryClient
}

/** The page's machine over an import. Its handler needs nothing more. */
type ImportStateMachine = Machine.Type<ImportMachine.State, ImportMachine.Event, never>

/**
 * The event that answers `sideEffect`, run through the authed runner the
 * latest services hold. It never fails.
 *
 * @remarks
 * `ImportMachine.handleSideEffect` answers every failure of its own. When the runner's
 * promise rejects, the rejection is logged and the side effect is answered
 * as failed (`ImportMachine.failedAnswerTo`): a read ends at Failed, and a write goes
 * back to Reviewing as `Unanswered`. After a write, answered or not, the
 * source-file list and the stored records are invalidated, since it may
 * have landed either way.
 */
const answerTo = (
  latestServices: Ref.Ref<SideEffectServices>,
  sideEffect: ImportMachine.SideEffect
): Effect.Effect<ImportMachine.Event> =>
  Effect.flatMap(Ref.get(latestServices), ({ runAuthed, queryClient }) =>
    Effect.tryPromise(() =>
      runAuthed(
        ImportMachine.handleSideEffect(PAGE_ENVIRONMENT, sideEffect).pipe(
          Effect.provide(positionedTextExtractorPdfjs)
        )
      )
    ).pipe(
      Effect.catchAll((rejection) =>
        Effect.as(
          Effect.logError('The authed runner did not run the side effect', rejection),
          ImportMachine.failedAnswerTo(sideEffect)
        )
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (sideEffect._tag !== 'WritingMachine') return
          void queryClient.invalidateQueries({ queryKey: SOURCE_FILES_QUERY_KEY })
          void queryClient.invalidateQueries({ queryKey: SERVER_RESOURCES_QUERY_KEY })
        })
      )
    )
  )

/** The import a mounted page holds: its machine, and the latest services its side effects run with. */
interface MountedImport {
  readonly machine: ImportStateMachine
  readonly latestServices: Ref.Ref<SideEffectServices>
}

/** A new mounted import, its side effects run with `services` until they are set again. */
const mountedImportOf = (services: SideEffectServices): MountedImport =>
  Effect.runSync(
    Effect.flatMap(Ref.make(services), (latestServices) =>
      Effect.map(
        Machine.make({
          initial: ImportMachine.initial(defaultFormatSettings),
          apply: ImportMachine.apply,
          handle: (sideEffect: ImportMachine.SideEffect) => answerTo(latestServices, sideEffect),
        }),
        (machine) => ({ machine, latestServices })
      )
    )
  )

/**
 * The page's actions: each delivers the event it names to `machine`. A
 * delivery that fails is logged.
 */
const actionsOf = (machine: ImportStateMachine): ImportPlanActions => {
  const deliver = (event: ImportMachine.Event): void => {
    Effect.runFork(
      machine
        .deliver(event)
        .pipe(
          Effect.tapErrorCause((cause) =>
            Effect.logError('The import could not take the event', cause)
          )
        )
    )
  }
  const review = (event: ReviewMachine.Event): void => {
    deliver(ImportMachine.Event.ReviewMachine({ event }))
  }
  return {
    read: (picks) => {
      deliver(ImportMachine.Event.FilesPicked({ picks }))
    },
    choose: (keys, choice) => {
      review(ReviewMachine.Event.ChoiceMade({ keys: Arr.fromIterable(keys), choice }))
    },
    chooseExisting: (key, existing) => {
      review(ReviewMachine.Event.ExistingRecordPicked({ key, existing }))
    },
    reset: (keys) => {
      review(ReviewMachine.Event.ChoicesReset({ keys: Arr.fromIterable(keys) }))
    },
    applySettings: (format, formatSettings) => {
      deliver(ImportMachine.Event.SettingsChanged({ format, settings: formatSettings }))
    },
    applySettingsAgain: () => {
      deliver(ImportMachine.Event.ReadAgainAsked())
    },
    importPlan: () => {
      review(ReviewMachine.Event.ImportAsked())
    },
    startOver: () => {
      deliver(ImportMachine.Event.StartedOver())
    },
  }
}

/**
 * The import plan page's state and actions, over the authed runner from
 * router context.
 *
 * @remarks
 * The page holds one machine for as long as it is mounted. Every action
 * delivers one `ImportMachine.Event` to it. An action returns before its event is
 * applied: the event is applied a moment later (one microtask). The
 * machine applies its events one at a time, so two actions in one tick
 * compose, each seeing what the one before left. What each action does at
 * each phase is `ImportMachine.apply`'s:
 *
 * - A choice, an existing record picked or a reset is taken only at
 *   Reviewing, a read again under way or not.
 * - A settings change reads again every format whose settings differ from
 *   those the plan was read under. The plan under review stays on screen.
 * - Import is taken only for a ready write that writes something, with
 *   nothing read again.
 * - Starting over keeps the settings.
 *
 * A delivery that fails, such as an apply that throws, is logged with
 * `Effect.logError`.
 *
 * The machine gives each side effect once, to its handler, which runs it
 * with the registered formats, `matchAgainstServer` and the pdfjs text
 * extractor through the latest `runAuthed`. A new `runAuthed` or query
 * client does not make a new machine. A side effect in flight when the
 * page unmounts runs to its end, and its answer goes to a machine nothing
 * reads.
 *
 * The hook builds no review. `ReviewedPlan` builds it, while the phase
 * holds a planned batch.
 */
const useImportPlanPage = (): ImportPlanPage => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [{ machine, latestServices }] = useState(() => mountedImportOf({ runAuthed, queryClient }))
  useEffect(() => {
    Effect.runSync(Ref.set(latestServices, { runAuthed, queryClient }))
  }, [latestServices, runAuthed, queryClient])
  const state = useSubscribable(machine.state)
  const actions = useMemo(() => actionsOf(machine), [machine])

  return { state, ...actions }
}

export { useImportPlanPage }
export type { ImportPlanActions, ImportPlanPage }
