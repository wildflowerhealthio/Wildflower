import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import { type JSX, useId } from 'react'

import { NOT_USED_HEADING, SHOW_VALUES_LABEL, showAllLabel } from '../../wording/plan-text.ts'
import type { ValuesSetAsideLine } from './values-set-aside-lines.ts'
import styles from './values-set-aside-list.module.css'

/** How many lines show before the rest fold under "Show all N", when there are more than one more than this. */
const LINES_SHOWN_FIRST = 4

/** One line, and each of its values whole as JSON under Show values when the line does not show one whole. */
const ValuesSetAsideItem = ({ line }: { readonly line: ValuesSetAsideLine }): JSX.Element => (
  <li className={styles['values-set-aside-list__line']}>
    {line.text}
    {line.wholeValues.pipe(
      Option.map((wholeValues) => (
        <details key="whole-values" className={styles['values-set-aside-list__values']}>
          <summary>{SHOW_VALUES_LABEL}</summary>
          {wholeValues.map(({ key, label, json }) => (
            <div key={key}>
              <span className={styles['values-set-aside-list__value-label']}>{label}</span>
              <pre className={styles['values-set-aside-list__value']}>{json}</pre>
            </div>
          ))}
        </details>
      )),
      Option.getOrNull
    )}
  </li>
)

/**
 * "Not used": the values the combined record's JSON sets aside where the
 * records disagree, a line each (`valuesSetAsideLinesOf`), named by its
 * heading. Past five lines, the first four show and the rest fold under
 * "Show all N". Nothing when the JSON sets nothing aside.
 */
const ValuesSetAsideList = ({
  lines,
}: {
  readonly lines: readonly ValuesSetAsideLine[]
}): JSX.Element | null => {
  const headingDomId = useId()
  if (!Arr.isNonEmptyReadonlyArray(lines)) return null
  const [shownFirst, folded] =
    lines.length > LINES_SHOWN_FIRST + 1
      ? Arr.splitAt(lines, LINES_SHOWN_FIRST)
      : [lines, [] as readonly ValuesSetAsideLine[]]
  return (
    <section aria-labelledby={headingDomId} className={styles['values-set-aside-list']}>
      <h4
        id={headingDomId}
        className={cn('text-label-2', styles['values-set-aside-list__heading'])}
      >
        {NOT_USED_HEADING}
      </h4>
      <ul className={styles['values-set-aside-list__lines']}>
        {shownFirst.map((line) => (
          <ValuesSetAsideItem key={line.key} line={line} />
        ))}
      </ul>
      {folded.length === 0 ? null : (
        <details className={styles['values-set-aside-list__rest']}>
          <summary>{showAllLabel(lines.length)}</summary>
          <ul className={styles['values-set-aside-list__lines']}>
            {folded.map((line) => (
              <ValuesSetAsideItem key={line.key} line={line} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

export { ValuesSetAsideList }
