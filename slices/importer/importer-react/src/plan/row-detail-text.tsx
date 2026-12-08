import type { JSX } from 'react'

import { RowDetail } from './wording/row-text.ts'
import styles from './row-detail-text.module.css'

/** A row's or an existing record's detail: its text, or an identifier's value in mono. */
const RowDetailText = ({ detail }: { readonly detail: RowDetail }): JSX.Element =>
  RowDetail.$match(detail, {
    Text: ({ text }) => <>{text}</>,
    Identifier: ({ value }) => (
      <span className={styles['row-detail-text__identifier']}>{value}</span>
    ),
  })

export { RowDetailText }
