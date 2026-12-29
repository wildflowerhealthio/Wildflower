import {
  type BatchAsRead,
  ImportDiagnostics,
  ImportDiagnosticsText,
} from '@wildflowerhealthio/importer-core/domain'
import { useCopyToClipboard } from '@wildflowerhealthio/react-kitchen-sink'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { FoldLine } from '../fold-line.tsx'
import {
  COPIED_IMPORT_DIAGNOSTICS_LABEL,
  COPY_IMPORT_DIAGNOSTICS_LABEL,
  COPY_IMPORT_DIAGNOSTICS_REFUSED,
  IMPORT_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
  IMPORT_DIAGNOSTICS_PURPOSE,
  IMPORT_DIAGNOSTICS_TITLE,
} from '../wording/plan-text.ts'
import styles from './import-diagnostics-section.module.css'

/** What {@link ImportDiagnosticsSection} shows. */
interface ImportDiagnosticsSectionProps {
  /** The batch the diagnostics are of: its file sets' answered questions, and the files in none. */
  readonly batch: Pick<BatchAsRead, 'fileSets' | 'unreadableFiles'>
}

/**
 * The batch's import diagnostics, in one card: a fold line titled Import
 * diagnostics, folded by default, and under it, once unfolded, what they
 * are for, a Copy button and their text (`ImportDiagnosticsText`), its
 * unexpected answers highlighted.
 *
 * @remarks
 * The text holds counts under words the code wrote or bounded, never a
 * value from a file, so the files' owner can share it. Whether it is
 * unfolded is its own state, and so is how the last Copy ended, said while
 * its text is the text shown: copied, Copy reads Copied, as the relay's Copy
 * buttons do, and a status line says so to a screen reader; refused, a
 * notice above Copy says to copy the text by hand.
 */
const ImportDiagnosticsSection = ({
  batch: { fileSets, unreadableFiles },
}: ImportDiagnosticsSectionProps): JSX.Element => {
  const [isUnfolded, setUnfolded] = useState(false)
  const diagnostics = useMemo(
    () => ImportDiagnostics.of({ fileSets, unreadableFiles }),
    [fileSets, unreadableFiles]
  )
  const { opening, unexpectedAnswers, otherAnswers } = ImportDiagnosticsText.partsOf(diagnostics)
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  const { outcome, copy } = useCopyToClipboard(ImportDiagnosticsText.of(diagnostics))
  const handleCopy = (): void => {
    void copy()
  }
  return (
    <section aria-label={IMPORT_DIAGNOSTICS_TITLE} className={styles['import-diagnostics-section']}>
      <FoldLine
        line={IMPORT_DIAGNOSTICS_TITLE}
        isUnfolded={isUnfolded}
        onToggle={handleToggleFold}
      />
      {isUnfolded ? (
        <div className={styles['import-diagnostics-section__body']}>
          <p className={styles['import-diagnostics-section__purpose']}>
            {IMPORT_DIAGNOSTICS_PURPOSE}
          </p>
          {outcome === 'refused' ? (
            <Notice tone="danger">{COPY_IMPORT_DIAGNOSTICS_REFUSED}</Notice>
          ) : null}
          <button type="button" className="button-3 outline" onClick={handleCopy}>
            {outcome === 'copied' ? COPIED_IMPORT_DIAGNOSTICS_LABEL : COPY_IMPORT_DIAGNOSTICS_LABEL}
          </button>
          <p role="status" className="sr-only">
            {outcome === 'copied' ? IMPORT_DIAGNOSTICS_COPIED_ANNOUNCEMENT : ''}
          </p>
          <pre className={styles['import-diagnostics-section__text']}>
            {opening}
            {unexpectedAnswers.pipe(
              Option.map((unexpectedText) => (
                <mark
                  key="unexpected-answers"
                  className={styles['import-diagnostics-section__unexpected-answers']}
                >
                  {unexpectedText}
                </mark>
              )),
              Option.getOrNull
            )}
            {otherAnswers}
          </pre>
        </div>
      ) : null}
    </section>
  )
}

export { ImportDiagnosticsSection }
