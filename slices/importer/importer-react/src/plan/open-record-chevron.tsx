import type { JSX } from 'react'

/** The chevron at the end of a control that shows a record in the record sheet: drawn only, since the control's text names the record. */
const OpenRecordChevron = ({ className }: { readonly className?: string }): JSX.Element => (
  <svg aria-hidden="true" className={className} viewBox="0 0 24 24" width="18" height="18">
    <path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z" />
  </svg>
)

export { OpenRecordChevron }
