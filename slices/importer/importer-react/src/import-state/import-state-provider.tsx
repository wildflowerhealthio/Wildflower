import { useQueryClient } from '@tanstack/react-query'
import { useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import {
  defaultFormatSettings,
  ImportState,
  matchAgainstServer,
  runWork,
  Work,
} from '@wildflowerhealthio/importer-core'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import { Effect, Option } from 'effect'
import { type JSX, type ReactNode, useEffect, useMemo, useReducer, useRef } from 'react'

import { SOURCE_FILES_QUERY_KEY, SERVER_RESOURCES_QUERY_KEY } from '../queries/keys.ts'
import { formatRegistry } from '../registry.ts'
import { methodsOf } from './import-methods.ts'
import { ImportStateContextsProvider } from './import-state-contexts-provider.tsx'

/** What {@link ImportStateProvider} wraps. */
interface ImportStateProviderProps {
  readonly children: ReactNode
}

/** What the import's work runs with: the registered formats, matched against the server. */
const WORK_ENVIRONMENT = { registry: formatRegistry, matcher: matchAgainstServer }

/**
 * Holds one import's state (`ImportState`) from the default settings, runs
 * the work it asks for against the server through the authed runner from
 * router context, and offers its methods and where it is to the hooks
 * below, in every phase, and the state itself to a `ReviewStepsProvider`,
 * which offers the review's steps where there is a review.
 *
 * @remarks
 * The state is held in `useReducer(ImportState.apply, …)`; the methods
 * dispatch to it, so two in one tick compose, each seeing what the one
 * before left. One effect runs the work the state asks for
 * (`ImportState.pendingWorkOf`) through `runWork` with the registered
 * formats, `matchAgainstServer` and the pdfjs text extractor, once per
 * generation (the effect depends on the pending work, which is the same
 * object while the state awaits the same work; the ref of the last
 * generation started keeps a write from being sent twice whatever re-runs
 * the effect), and dispatches the event that reports it; the reducer drops a
 * report a later event overtook. A write that was sent invalidates the
 * source-file list and the stored records whether or not its report is
 * stale: it may have landed either way. `runWork` logs a failure, a defect
 * included; a rejection of the runner itself is logged here and reported as
 * the work's failure: a read ends in `ReadFailed`, a write back under
 * review with `Unanswered`.
 */
const ImportStateProvider = ({ children }: ImportStateProviderProps): JSX.Element => {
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
      runWork(WORK_ENVIRONMENT)(work).pipe(Effect.provide(positionedTextExtractorPdfjs))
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

  const methods = useMemo(() => methodsOf(dispatch), [dispatch])

  return (
    <ImportStateContextsProvider state={importState} methods={methods}>
      {children}
    </ImportStateContextsProvider>
  )
}

export { ImportStateProvider }
export type { ImportStateProviderProps }
