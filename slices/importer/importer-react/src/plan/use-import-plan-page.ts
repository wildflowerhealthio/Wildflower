/**
 * The import plan page's logic: an import's state (`ImportState`) held in
 * React, changed by the page's events, and the work it asks for run against
 * the server.
 *
 * @packageDocumentation
 */
import { useQueryClient } from '@tanstack/react-query'
import { useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  defaultFormatSettings,
  type FormatKind,
  type FormatSettings,
  ImportEvent,
  ImportState,
  matchAgainstServer,
  type RecordChoice,
  type RecordKey,
  type Review,
  runWork,
  SettingsStatus,
  settingsStatusOf,
  Work,
  type WriteFailure,
} from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import { Array as Arr, Data, Effect, Option } from 'effect'
import { useEffect, useMemo, useReducer, useRef } from 'react'

import { SOURCE_FILES_QUERY_KEY, SERVER_RESOURCES_QUERY_KEY } from '../queries/keys.ts'
import { formatRegistry } from '../registry.ts'

/**
 * Where the page is: choosing files, reading them, unable to plan them,
 * reviewing the plan, writing it, or done.
 *
 * @remarks
 * While reviewing it carries what the page shows beside the review: why the
 * last write did not end in an import, when one was sent; whether the files
 * are being read again under changed settings; and the keys of the records
 * whose reviewer's choice the last read again could not keep, said until the
 * reviewer's next choice, reset, read again or import. Whether the settings
 * shown were applied is derived ({@link settingsStatusOf}).
 */
type ImportPlanPageState = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChoosingFiles: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadFailed: Record<never, never>
  Reviewing: {
    readonly review: Review
    readonly writeFailure: Option.Option<WriteFailure.Type>
    readonly isRereading: boolean
    readonly choicesNotKept: readonly RecordKey.Type[]
  }
  Importing: { readonly review: Review }
  Imported: { readonly review: Review }
}>

const ImportPlanPageState = Data.taggedEnum<ImportPlanPageState>()

/** What the page drives the import through. */
interface ImportPlanPage {
  readonly state: ImportPlanPageState
  /** Every format's settings as the reviewer last set them: what the next read runs under. */
  readonly settings: FormatSettings
  /** Read `picks` into a plan to review; nothing for no picks. */
  readonly read: (picks: readonly PickedFile.NamedBytes[]) => void
  /**
   * Make `choice` the reviewer's choice for every record under one of
   * `keys`, while reviewing, keeping the last write's failure.
   */
  readonly choose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /**
   * Merge the record under `key` into `existing`, an existing record the
   * reviewer picked, taking the fields that fill a gap in it, as `choose`
   * makes a choice; nothing when the plan under review no longer holds a
   * record under `key`.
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
   * carry the reviewer's choices over.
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

/** What the page's work runs with: the registered formats, matched against the server. */
const PAGE_ENVIRONMENT = { registry: formatRegistry, matcher: matchAgainstServer }

/** `importState` as the page shows it, read off its queries. */
const pageStateOf = (importState: ImportState.Type): ImportPlanPageState =>
  ImportState.Phase.$match(ImportState.phaseOf(importState), {
    ChoosingFiles: () => ImportPlanPageState.ChoosingFiles(),
    Reading: () => ImportPlanPageState.Reading(),
    ReadFailed: () => ImportPlanPageState.ReadFailed(),
    Reviewing: ({ review }) =>
      ImportPlanPageState.Reviewing({
        review,
        writeFailure: ImportState.writeFailureOf(importState),
        isRereading: Option.exists(
          ImportState.settingsStatusOf(importState),
          SettingsStatus.$is('Rereading')
        ),
        choicesNotKept: ImportState.choicesNotKeptOf(importState),
      }),
    Importing: ({ review }) => ImportPlanPageState.Importing({ review }),
    Imported: ({ review }) => ImportPlanPageState.Imported({ review }),
  })

/** The page's actions: each dispatches the event it names. */
const actionsOf = (
  dispatch: (event: ImportEvent.Type) => void
): Omit<ImportPlanPage, 'state' | 'settings'> => ({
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
 * The import plan page's state and actions, over the authed runner from
 * router context.
 *
 * @remarks
 * Every action is an `ImportEvent` dispatched to `ImportState.apply`, so two
 * actions in one tick compose, each seeing what the one before left. What
 * each action does in each phase is the reducer's: a choice, an existing
 * record picked or a reset only while reviewing, a read again under way or
 * not; a settings change reading again every format whose settings differ
 * from those the review was read under, the plan under review staying on
 * screen; Import only of a ready, non-empty write with nothing read again;
 * starting over keeping the settings.
 *
 * One effect runs the work the state asks for
 * (`ImportState.pendingWorkOf`) through `runWork` with the registered
 * formats, `matchAgainstServer` and the pdfjs text extractor, once per
 * generation (the effect depends on the pending work, which is the same
 * object while the state awaits the same work; the ref of the last
 * generation started keeps a write from being sent twice whatever re-runs
 * the effect), and dispatches the event that reports it; the reducer drops a
 * report a later action overtook. A write that was sent invalidates the
 * source-file list and the stored records whether or not its report is
 * stale: it may have landed either way. `runWork` logs a failure, a defect
 * included; a rejection of the runner itself is logged here and reported as
 * the work's failure: a read ends in `ReadFailed`, a write back under
 * review with `Unanswered`.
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
  const pendingWork = ImportState.pendingWorkOf(importState)

  useEffect(() => {
    if (Option.isNone(pendingWork)) return
    const work = pendingWork.value
    if (work.generation <= lastStartedGeneration.current) return
    lastStartedGeneration.current = work.generation
    const invalidateIfWritten = (): void => {
      if (!Work.is('SendWrite')(work)) return
      void queryClient.invalidateQueries({ queryKey: SOURCE_FILES_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: SERVER_RESOURCES_QUERY_KEY })
    }
    void runAuthed(
      runWork(PAGE_ENVIRONMENT)(work).pipe(Effect.provide(positionedTextExtractorPdfjs))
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
  }, [pendingWork, queryClient, runAuthed])

  const state = useMemo(() => pageStateOf(importState), [importState])
  const actions = useMemo(() => actionsOf(dispatch), [dispatch])

  return { state, settings: ImportState.settingsOf(importState), ...actions }
}

export { ImportPlanPageState, SettingsStatus, settingsStatusOf, useImportPlanPage }
export type { ImportPlanPage, Review }
