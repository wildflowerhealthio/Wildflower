import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { type JSX, type ReactNode, useId } from 'react'

import styles from './record-sheet-section.module.css'

/** What {@link RecordSheetSection} shows. */
interface RecordSheetSectionProps {
  /** The section's heading, which names it ("On import"). */
  readonly heading: string
  readonly children: ReactNode
}

/** One section of a record's sheet: a small heading over what the section holds, a region named by the heading. */
const RecordSheetSection = ({ heading, children }: RecordSheetSectionProps): JSX.Element => {
  const headingDomId = useId()
  return (
    <section aria-labelledby={headingDomId} className={styles['record-sheet-section']}>
      <h4 id={headingDomId} className={cn('text-label-2', styles['record-sheet-section__heading'])}>
        {heading}
      </h4>
      {children}
    </section>
  )
}

export { RecordSheetSection }
export type { RecordSheetSectionProps }
