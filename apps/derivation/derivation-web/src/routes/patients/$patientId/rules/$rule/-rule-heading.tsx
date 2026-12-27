import { Derivation } from '@wildflowerhealthio/derivation-core'
import { DateTime } from 'effect'
import type { JSX, ReactNode } from 'react'

import type { ShownRule } from '../../../../../rules.tsx'
import styles from './-rule-heading.module.css'

/**
 * A rule page's heading: the rule's title and its version, or a day's
 * `title` and the rule at its version that works its values out; then what
 * the rule's days are, and the zone their times are in.
 */
const RuleHeading = ({
  rule,
  title,
  children,
}: {
  readonly rule: ShownRule
  /** What the page is of, when it is not the rule itself: a day. */
  readonly title?: string
  readonly children?: ReactNode
}): JSX.Element => (
  <header className={styles['rule-heading']}>
    <h2 className="text-heading-2">{title ?? rule.derivation.title}</h2>
    {children}
    <p className="text-body-3">
      {title === undefined
        ? `Version ${rule.derivation.version}.`
        : `Worked out by ${rule.derivation.title}, version ${rule.derivation.version}.`}{' '}
      {rule.daysInWords} Eastern time ({DateTime.zoneToString(Derivation.ASSUMED_ZONE)}).
    </p>
  </header>
)

export { RuleHeading }
