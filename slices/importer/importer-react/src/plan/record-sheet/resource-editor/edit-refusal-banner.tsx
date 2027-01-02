import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import type { JSX } from 'react'

import { SHOW_DETAILS_LABEL } from '../../wording/plan-text.ts'
import type { EditRefusal } from './resource-editor-helpers.ts'
import { ShortenedValuesEditedWarningBanner } from './shortened-values-edited-warning-banner.tsx'
import styles from './edit-refusal-banner.module.css'

/** What {@link EditRefusalBanner} shows and does. */
interface EditRefusalBannerProps {
  /** Why the edit was not kept. */
  readonly refusal: EditRefusal
  /** Close the warning and leave the text as it is. */
  readonly onGoBack: () => void
  /** Keep the edit, with what was typed in place of each shortened value it changed. */
  readonly onKeepAnyway: () => void
}

/** What the parser or decoder said of a refusal, in its own words; `None` for a refusal the editor words itself. */
const detailIfAny: (
  refusal: Exclude<EditRefusal, { _tag: 'ShortenedValuesEdited' }>
) => Option.Option<string> = Match.valueTags({
  EditNotJson: ({ detail }) => Option.some(detail),
  EditNotValidRecord: ({ detail }) => Option.some(detail),
  ReadOnlyFieldChanged: () => Option.none(),
  IdentifiersChanged: () => Option.none(),
})

/**
 * Why the editor did not keep an edit: a warning the reviewer can answer
 * when it changed shortened values ({@link ShortenedValuesEditedWarningBanner}),
 * else a danger `Notice` saying what to fix in the page's words, with what
 * the parser or decoder said under **Show details** when it said something.
 */
const EditRefusalBanner = ({
  refusal,
  onGoBack,
  onKeepAnyway,
}: EditRefusalBannerProps): JSX.Element =>
  refusal._tag === 'ShortenedValuesEdited' ? (
    <ShortenedValuesEditedWarningBanner
      refusal={refusal}
      onGoBack={onGoBack}
      onKeepAnyway={onKeepAnyway}
    />
  ) : (
    <Notice
      tone="danger"
      details={detailIfAny(refusal).pipe(
        Option.map((detail) => (
          <details key="detail">
            <summary className={styles['edit-refusal-banner__summary']}>
              {SHOW_DETAILS_LABEL}
            </summary>
            <pre className={styles['edit-refusal-banner__detail']}>{detail}</pre>
          </details>
        )),
        Option.getOrUndefined
      )}
    >
      {refusal.message}
    </Notice>
  )

export { EditRefusalBanner }
