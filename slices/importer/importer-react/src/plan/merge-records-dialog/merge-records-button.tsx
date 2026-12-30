import { combineCandidatesOfType, type Review } from '@wildflowerhealthio/importer-core/review'
import { useFallbackFocusOnUnmount } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, type RefObject, useRef, useState } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { mergeRecordsLabel } from '../wording/plan-text.ts'
import { useWriteInFlight } from '../write-in-flight-context.ts'
import { MergeRecordsDialog } from './merge-records-dialog.tsx'
import styles from './merge-records-button.module.css'

/** What {@link MergeRecordsButton} offers to merge. */
interface MergeRecordsButtonProps {
  /** The review whose records it offers: when a name is judged, the file sets, and the plan. */
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan'>
  /** The type whose imported records it merges: `Patient` or `Practitioner`. */
  readonly resourceType: string
  /** Where focus goes when a merge takes the link away while it holds focus: a heading over it, focusable from script (`tabIndex={-1}`). */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/** The link itself, which hands focus to `fallbackFocus` when it leaves the page holding it. */
const MergeRecordsLink = ({
  label,
  disabled,
  fallbackFocus,
  onClick,
}: {
  readonly label: string
  readonly disabled: boolean
  readonly fallbackFocus: RefObject<HTMLElement | null>
  readonly onClick: () => void
}): JSX.Element => {
  const linkRef = useRef<HTMLButtonElement>(null)
  useFallbackFocusOnUnmount({ element: linkRef, fallbackFocus })
  return (
    <LinkButton
      ref={linkRef}
      className={styles['merge-records-button']}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </LinkButton>
  )
}

/**
 * "Merge Patient records…": the link that opens the merge dialog
 * (`MergeRecordsDialog`) for the imported records of one type, on that
 * type's group of people's records and on Needs a decision. Nothing unless
 * at least two records of the type can be merged (importer-core's
 * `combineCandidatesOfType`). It holds whether its dialog is open and shows
 * it; the merge is the import's `combineIncomingRecords` (`useImportActions`).
 * Disabled while the write is in flight. The dialog puts focus back on the
 * link; a merge that leaves fewer than two records to merge takes the link
 * away, and focus then goes to `fallbackFocus`.
 */
const MergeRecordsButton = ({
  review,
  resourceType,
  fallbackFocus,
}: MergeRecordsButtonProps): JSX.Element | null => {
  const { combineIncomingRecords } = useImportActions()
  const writeInFlight = useWriteInFlight()
  const [isOpen, setOpen] = useState(false)
  const recordsThatCanBeCombined = combineCandidatesOfType(review.plan, resourceType).filter(
    ({ refusal }) => Option.isNone(refusal)
  ).length
  if (recordsThatCanBeCombined < 2 && !isOpen) return null
  return (
    <>
      <MergeRecordsLink
        label={mergeRecordsLabel(resourceType)}
        disabled={writeInFlight}
        fallbackFocus={fallbackFocus}
        onClick={() => {
          setOpen(true)
        }}
      />
      {isOpen ? (
        <MergeRecordsDialog
          review={review}
          resourceType={resourceType}
          combineIncomingRecords={(merge) => {
            void combineIncomingRecords(merge)
          }}
          onClosed={() => {
            setOpen(false)
          }}
        />
      ) : null}
    </>
  )
}

export { MergeRecordsButton }
