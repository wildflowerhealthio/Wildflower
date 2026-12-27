import type { Derivation } from '@wildflowerhealthio/derivation-core'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import { leftOutLineOf } from './-left-out-words.ts'
import styles from './-left-out-list.module.css'

/**
 * Each resource left out: its id, which span it is and why in a line, and
 * the decode's whole reason, in its own words, folded beneath.
 */
const LeftOutList = ({
  leftOut,
}: {
  readonly leftOut: ReadonlyArray<Derivation.LeftOut>
}): JSX.Element => (
  <ul className={styles['left-out-list']}>
    {leftOut.map((entry) => (
      <li key={literalReferenceOf(entry.resource)} className={styles['left-out-list__item']}>
        <code className="text-body-3">{literalReferenceOf(entry.resource)}</code>
        <p className={cn('text-body-3', styles['left-out-list__why'])}>{leftOutLineOf(entry)}</p>
        <details>
          <summary className="text-body-3">The whole reason</summary>
          <pre className={cn('text-body-3', styles['left-out-list__reason'])}>{entry.reason}</pre>
        </details>
      </li>
    ))}
  </ul>
)

export { LeftOutList }
