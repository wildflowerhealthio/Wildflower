import type { JSX } from 'react'

import { GO_BACK_LABEL, KEEP_ANYWAY_LABEL } from '../../wording/plan-text.ts'
import type { ShortenedValuesEdited } from './resource-editor-helpers.ts'
import styles from './shortened-values-edited-warning-banner.module.css'

/** What {@link ShortenedValuesEditedWarningBanner} shows and does. */
interface ShortenedValuesEditedWarningBannerProps {
  /** The refusal: which shortened values the edit changed or removed. */
  readonly refusal: ShortenedValuesEdited
  /** Close the warning and leave the text as it is. */
  readonly onGoBack: () => void
  /** Keep the edit, with what was typed in place of each value it changed. */
  readonly onKeepAnyway: () => void
}

/**
 * The editor's warning that an edit changed values too long to show: which
 * ones, that what was typed replaces each whole value, then **Go back** and
 * **Keep anyway**.
 */
const ShortenedValuesEditedWarningBanner = ({
  refusal,
  onGoBack,
  onKeepAnyway,
}: ShortenedValuesEditedWarningBannerProps): JSX.Element => (
  <div className={styles['shortened-values-edited-warning-banner']} role="alert">
    <p className={styles['shortened-values-edited-warning-banner__message']}>{refusal.message}</p>
    <div className={styles['shortened-values-edited-warning-banner__buttons']}>
      <button type="button" className="button-2 outline" onClick={onGoBack}>
        {GO_BACK_LABEL}
      </button>
      <button type="button" className="button-2 outline" onClick={onKeepAnyway}>
        {KEEP_ANYWAY_LABEL}
      </button>
    </div>
  </div>
)

export { ShortenedValuesEditedWarningBanner }
export type { ShortenedValuesEditedWarningBannerProps }
