/**
 * The import plan page's logic. It holds an import's state
 * (`ImportState`) in React and changes it by the page's events. It runs the
 * work the state asks for against the server.
 *
 * @packageDocumentation
 */
import { useQueryClient } from '@tanstack/react-query'
import { useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodeRequirements,
  defaultFormatSettings,
  type FormatKind,
  type FormatSettings,
  ImportEvent,
  ImportState,
  matchAgainstServer,
  type MatchFailure,
  type RecordChoice,
  type RecordKey,
  runWork,
  Work,
  type WorkEnvironment,
} from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import { Array as Arr, Effect, Option } from 'effect'
import { useEffect, useMemo, useReducer, useRef } from 'react'

import { SOURCE_FILES_QUERY_KEY, SERVER_RESOURCES_QUERY_KEY } from '../queries/keys.ts'
import { formatRegistry } from '../registry.ts'

/** The page's actions, each of which dispatches one event. */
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
   * The import's state: where it is (`phase`), and every format's settings
   * as the reviewer last set them (`settings`), what the next read runs
   * under.
   */
  readonly state: ImportState.Type
}

/** What the page's work runs with: the registered formats, matched against the server. */
const PAGE_ENVIRONMENT: WorkEnvironment<
  MatchFailure,
  DecodeRequirements | FhirR4ResourcesHttpApiClient
> = { registry: formatRegistry, matcher: matchAgainstServer }

/** The page's actions: each dispatches the event it names. */
const actionsOf = (dispatch: (event: ImportEvent.Type) => void): ImportPlanActions => ({
  read: (picks) => {
    dispatch(ImportEvent.FilesPicked({ picks }))
  },
  choose: (keys, choice) => {
    dispatch(ImportEvent.ChoiceMade({ keys: Arr.fromIterable(keys), choice }))
  },
  chooseExisting: (key, existing) => {
    dispatch(ImportEvent.ExistingRecordPicked({ key, existing }))
  },
  reset: (keys) => {
    dispatch(ImportEvent.ChoicesReset({ keys: Arr.fromIterable(keys) }))
  },
  applySettings: (format, formatSettings) => {
    dispatch(ImportEvent.SettingsChanged({ format, settings: formatSettings }))
  },
  applySettingsAgain: () => {
    dispatch(ImportEvent.ReadAgainAsked())
  },
  importPlan: () => {
    dispatch(ImportEvent.ImportAsked())
  },
  startOver: () => {
    dispatch(ImportEvent.StartedOver())
  },
})

/**
 * The import plan page's state and actions, over the authed
 * runner from router context.
 *
 * @remarks
 * Every action is an `ImportEvent` dispatched to `ImportState.apply`. So two
 * actions in one tick compose, each seeing what the one before left. What
 * each action does in each phase is the reducer's:
 *
 * - A choice, an existing record picked or a reset is taken only while
 *   reviewing, a read again under way or not.
 * - A settings change reads again every format whose settings differ from
 *   those the plan was read under. The plan under review stays on screen.
 * - Import is taken only for a ready write that writes something, with
 *   nothing read again.
 * - Starting over keeps the settings.
 *
 * The hook builds no review. `ReviewedPlan` builds it, while the state
 * holds a plan under review.
 *
 * One effect runs the work the state asks for (`ImportState.pendingWorkOf`)
 * through `runWork`. It runs with the registered formats,
 * `matchAgainstServer` and the pdfjs text extractor, and dispatches the
 * event that reports the work. The reducer drops a report a later action
 * overtook. The effect depends on the work itself, which the state holds,
 * so it is the same object while the state awaits the same work. The ref
 * of the last generation started runs each piece of work once, whatever
 * runs the effect again (a new `runAuthed`, or StrictMode).
 *
 * A write that was sent invalidates the source-file list and the stored
 * records whether or not its report is stale: it may have landed either
 * way. `runWork` logs a failure, a defect included. A rejection of the
 * runner itself is logged here and reported as the work's failure: a read
 * ends in `ReadFailed`, a write back under review with `Unanswered`.
 */
const useImportPlanPage = (): ImportPlanPage => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [importState, dispatch] = useReducer(
    ImportState.apply,
    defaultFormatSettings,
    ImportState.initial
  )
  const lastStartedGeneration = useRef(0)
  const work = Option.getOrUndefined(ImportState.pendingWorkOf(importState))

  useEffect(() => {
    if (work === undefined) return
    if (work.generation <= lastStartedGeneration.current) return
    lastStartedGeneration.current = work.generation
    const invalidateIfWritten = (): void => {
      if (!Work.is('SendWrite')(work)) return
      void queryClient.invalidateQueries({ queryKey: SOURCE_FILES_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: SERVER_RESOURCES_QUERY_KEY })
    }
    void runAuthed(
      runWork(PAGE_ENVIRONMENT, work).pipe(Effect.provide(positionedTextExtractorPdfjs))
    ).then(
      (report) => {
        invalidateIfWritten()
        dispatch(report)
      },
      (failure: unknown) => {
        Effect.runFork(Effect.logError(Work.failureMessageOf(work), failure))
        invalidateIfWritten()
        dispatch(Work.failureReportOf(work))
      }
    )
  }, [work, queryClient, runAuthed])

  const actions = useMemo(() => actionsOf(dispatch), [dispatch])

  return { state: importState, ...actions }
}

export { useImportPlanPage }
export type { ImportPlanActions, ImportPlanPage }
