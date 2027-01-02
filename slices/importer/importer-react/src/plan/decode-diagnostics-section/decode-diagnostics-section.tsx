import {
  type BatchAsRead,
  DecodeDiagnostics,
  DecodeDiagnosticsText,
} from '@wildflowerhealthio/importer-core/domain'
import { useCopyToClipboard } from '@wildflowerhealthio/react-kitchen-sink'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { FoldLine } from '../fold-line.tsx'
import {
  COPIED_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_REFUSED,
  DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
  DECODE_DIAGNOSTICS_PURPOSE,
  DECODE_DIAGNOSTICS_TITLE,
} from '../wording/plan-text.ts'
import styles from './decode-diagnostics-section.module.css'

/** What {@link DecodeDiagnosticsSection} shows. */
interface DecodeDiagnosticsSectionProps {
  /** The batch the diagnostics are of: its file sets' answered questions, and the files in none. */
  readonly batch: Pick<BatchAsRead, 'fileSets' | 'unreadableFiles'>
}

/**
 * The batch's decode diagnostics, in one card: a fold line titled Decode
 * diagnostics, folded by default, and under it, once unfolded, what they
 * are for, a Copy button and their text (`DecodeDiagnosticsText`), its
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
const DecodeDiagnosticsSection = ({
  batch: { fileSets, unreadableFiles },
}: DecodeDiagnosticsSectionProps): JSX.Element => {
  const [isUnfolded, setUnfolded] = useState(false)
  const diagnostics = useMemo(
    () => DecodeDiagnostics.of({ fileSets, unreadableFiles }),
    [fileSets, unreadableFiles]
  )
  const { opening, unexpectedAnswers, otherAnswers } = DecodeDiagnosticsText.partsOf(diagnostics)
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  const { outcome, copy } = useCopyToClipboard(DecodeDiagnosticsText.of(diagnostics))
  const handleCopy = (): void => {
    void copy()
  }
  return (
    <section aria-label={DECODE_DIAGNOSTICS_TITLE} className={styles['decode-diagnostics-section']}>
      <FoldLine
        line={DECODE_DIAGNOSTICS_TITLE}
        isUnfolded={isUnfolded}
        onToggle={handleToggleFold}
      />
      {isUnfolded ? (
        <div className={styles['decode-diagnostics-section__body']}>
          <p className={styles['decode-diagnostics-section__purpose']}>
            {DECODE_DIAGNOSTICS_PURPOSE}
          </p>
          {outcome === 'refused' ? (
            <Notice tone="danger">{COPY_DECODE_DIAGNOSTICS_REFUSED}</Notice>
          ) : null}
          <button type="button" className="button-3 outline" onClick={handleCopy}>
            {outcome === 'copied' ? COPIED_DECODE_DIAGNOSTICS_LABEL : COPY_DECODE_DIAGNOSTICS_LABEL}
          </button>
          <p role="status" className="sr-only">
            {outcome === 'copied' ? DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT : ''}
          </p>
          <pre className={styles['decode-diagnostics-section__text']}>
            {opening}
            {unexpectedAnswers.pipe(
              Option.map((unexpectedText) => (
                <mark
                  key="unexpected-answers"
                  className={styles['decode-diagnostics-section__unexpected-answers']}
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

export { DecodeDiagnosticsSection }
