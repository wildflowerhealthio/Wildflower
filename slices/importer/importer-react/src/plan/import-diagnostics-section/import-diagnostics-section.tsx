import {
  type FileSet,
  ImportDiagnostics,
  ImportDiagnosticsText,
} from '@wildflowerhealthio/importer-core/domain'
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
  /** The batch's file sets, whose answered questions the diagnostics sum. */
  readonly fileSets: readonly FileSet.Type[]
}

/** How the last Copy ended, and the text it tried to copy. */
interface CopyOutcome {
  readonly text: string
  readonly isCopied: boolean
}

/**
 * The batch's import diagnostics, in one card: a fold line titled Import
 * diagnostics, folded by default, and under it, once unfolded, what they
 * are for, a Copy button and their text (`ImportDiagnosticsText`).
 *
 * @remarks
 * The text holds counts under words the code wrote or bounded, never a
 * value from a file, so the files' owner can share it. Whether it is
 * unfolded is its own state, and so is how the last Copy ended, said while
 * its text is the text shown: copied, Copy reads Copied, as the relay's Copy
 * buttons do, and a status line says so to a screen reader; refused, a
 * notice above Copy says to copy the text by hand.
 */
const ImportDiagnosticsSection = ({ fileSets }: ImportDiagnosticsSectionProps): JSX.Element => {
  const [isUnfolded, setUnfolded] = useState(false)
  const diagnosticsText = useMemo(
    () => ImportDiagnosticsText.of(ImportDiagnostics.of({ fileSets })),
    [fileSets]
  )
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  const [lastCopy, setLastCopy] = useState<Option.Option<CopyOutcome>>(Option.none())
  const copyOutcome = Option.filter(lastCopy, ({ text }) => text === diagnosticsText)
  const isCopied = Option.exists(copyOutcome, ({ isCopied: copied }) => copied)
  const handleCopy = (): void => {
    const text = diagnosticsText
    // A page with no clipboard throws rather than rejects, so the write starts in a promise.
    void Promise.resolve()
      .then(async () => navigator.clipboard.writeText(text))
      .then(
        () => {
          setLastCopy(Option.some({ text, isCopied: true }))
        },
        () => {
          setLastCopy(Option.some({ text, isCopied: false }))
        }
      )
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
          {copyOutcome.pipe(
            Option.filter(({ isCopied: copied }) => !copied),
            Option.map(() => (
              <Notice key="copy-refused" tone="danger">
                {COPY_IMPORT_DIAGNOSTICS_REFUSED}
              </Notice>
            )),
            Option.getOrNull
          )}
          <button type="button" className="button-3 outline" onClick={handleCopy}>
            {isCopied ? COPIED_IMPORT_DIAGNOSTICS_LABEL : COPY_IMPORT_DIAGNOSTICS_LABEL}
          </button>
          <p role="status" className="sr-only">
            {isCopied ? IMPORT_DIAGNOSTICS_COPIED_ANNOUNCEMENT : ''}
          </p>
          <pre className={styles['import-diagnostics-section__text']}>{diagnosticsText}</pre>
        </div>
      ) : null}
    </section>
  )
}

export { ImportDiagnosticsSection }
