import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect, HashMap, Option } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { fetchSourceFiles, useSourceFilesQuery } from '../../queries/source-files.ts'
import { USE_AS_SOURCE_LABEL, USE_SELECTED_AS_SOURCE_LABEL } from '../sources-text.ts'
import { ServerSourceFileRows } from './server-source-file-rows.tsx'
import * as SourceFileSelection from './source-file-selection.ts'
import styles from './server-source-file-list.module.css'

/**
 * Uploaded source files on the FHIR server, as a pick source of their own:
 * the server source file rows, with a selection and one action that hands
 * the selected files on together.
 *
 * @remarks
 * The anonymizer shell's `serverSource` slot mounts it, offering the same
 * server picks as the import file picker without the whole picker. Reads
 * only: a pick is a `DocumentReference` GET plus the file's own name and
 * bytes; nothing here writes.
 *
 * The list decides nothing about what one import *is*, and groups nothing. A
 * selection is handed on as one list of files, and the format's decode is what
 * says which of them belong together.
 *
 * @packageDocumentation
 */

/** Props for {@link ServerSourceFileList}. */
interface ServerSourceFileListProps {
  /** Called with the fetched files once the selected rows resolve. */
  readonly onPick: (picked: readonly PickedFile.NamedBytes[]) => void
  /**
   * How many rows may be selected at once. Left out, there is no cap.
   *
   * @remarks
   * `1` is a host with nowhere to put a twelve-file pick: the anonymizer's
   * `serverSource` slot. It renders the rows as radios, so selecting one
   * deselects every other, and names the action **Use as source**. Any other
   * cap disables the remaining rows' checkboxes once it is reached.
   */
  readonly maxPicks?: number | undefined
}

/**
 * The uploaded-source-files list as a pick source: the rows, and one action
 * that fetches the selected rows and hands them on as one list, so the decode
 * sees every file the reviewer selected and groups them itself.
 *
 * @remarks
 * The action shows once there are rows, disabled while nothing is selected.
 * A fetch that fails keeps the selection and says so under the heading.
 */
const ServerSourceFileList = ({ onPick, maxPicks }: ServerSourceFileListProps): JSX.Element => {
  const cap = useMemo(() => Option.fromNullable(maxPicks), [maxPicks])
  const runSmart = useRunSmart()
  const { data } = useSourceFilesQuery()
  const [fetchFailed, setFetchFailed] = useState(false)
  const [selection, setSelection] = useState<SourceFileSelection.Type>(SourceFileSelection.empty)
  const listed = data?.pages.flatMap((page) => page.sourceFiles) ?? []
  const handlePickSelected = (): void => {
    void Effect.runPromise(
      Effect.tryPromise(() =>
        fetchSourceFiles(runSmart, SourceFileSelection.inListedOrder(selection, listed))
      ).pipe(
        Effect.match({
          onFailure: () => {
            setFetchFailed(true)
          },
          onSuccess: (picked) => {
            setFetchFailed(false)
            setSelection(SourceFileSelection.empty)
            onPick(picked)
          },
        })
      )
    )
  }
  return (
    <div className={styles['server-source-file-list']}>
      <ServerSourceFileRows
        selection={selection}
        onSelectionChange={setSelection}
        maxPicks={cap}
        fetchFailed={fetchFailed}
      />
      {listed.length > 0 ? (
        <button
          type="button"
          className={styles['server-source-file-list__use']}
          disabled={HashMap.isEmpty(selection)}
          onClick={handlePickSelected}
        >
          {SourceFileSelection.takesOne(cap) ? USE_AS_SOURCE_LABEL : USE_SELECTED_AS_SOURCE_LABEL}
        </button>
      ) : null}
    </div>
  )
}

export { ServerSourceFileList }
export type { ServerSourceFileListProps }
