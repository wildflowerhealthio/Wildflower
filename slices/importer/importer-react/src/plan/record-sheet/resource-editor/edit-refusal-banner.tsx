import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import type { EditRefusal } from './resource-editor-helpers.ts'
import { ShortenedValuesEditedWarningBanner } from './shortened-values-edited-warning-banner.tsx'

/** What {@link EditRefusalBanner} shows and does. */
interface EditRefusalBannerProps {
  /** Why the edit was not kept. */
  readonly refusal: EditRefusal
  /** Close the warning and leave the text as it is. */
  readonly onGoBack: () => void
  /** Keep the edit, with what was typed in place of each shortened value it changed. */
  readonly onKeepAnyway: () => void
}

/**
 * Why the editor did not keep an edit: a warning the reviewer can answer
 * when it changed shortened values ({@link ShortenedValuesEditedWarningBanner}),
 * else an `ErrorBanner` saying what to fix.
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
    <ErrorBanner error={refusal} />
  )

export { EditRefusalBanner }
export type { EditRefusalBannerProps }
