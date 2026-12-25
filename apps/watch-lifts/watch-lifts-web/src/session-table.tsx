import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js'
import type { JSX } from 'react'

import { loadTextOf, UNIT_NAME } from './load-text.ts'
import styles from './session-table.module.css'

/** How many bytes of UTF-8 `text` takes, as the watch counts a name. */
const utf8LengthOf = (text: string): number => new TextEncoder().encode(text).length

/**
 * A session as it is about to be sent: one row per exercise in the order
 * performed, one column per lifter under the name the watch shows, each cell
 * the load and sets × reps asked of that lifter; and the bar the loads are
 * on.
 *
 * @remarks
 * The bar is ``strength-core`'s `BarLoading.COMMON_BAR``'s for the session's unit, and the
 * page says so: Strength's plan holds the loads and no bar, so the lifter
 * must be able to see what was assumed.
 */
const SessionTable = ({ session }: { readonly session: Session.Type }): JSX.Element => (
  <>
    <table className={cn(styles['session-table'], 'text-body-3')}>
      <thead>
        <tr>
          <th scope="col">Exercise</th>
          {session.lifters.map(({ name }, lifterIndex) => (
            // oxlint-disable-next-line react/no-array-index-key -- a session's lifters are known by their index
            <th key={lifterIndex} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {session.exercises.map(({ exerciseId, name, planned }) => (
          <tr key={exerciseId}>
            <th scope="row">{name}</th>
            {planned.map((plannedExercise, lifterIndex) => (
              // oxlint-disable-next-line react/no-array-index-key -- one cell per lifter, in the lifters' order
              <td key={lifterIndex}>
                {plannedExercise === null ? (
                  'Not in their workout'
                ) : (
                  <>
                    <span className={styles['session-table__load']}>
                      {loadTextOf({ value: plannedExercise.load, unit: session.unit })}
                    </span>{' '}
                    {plannedExercise.sets} × {plannedExercise.reps}
                  </>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    <p className={cn(styles['session-table__note'], 'text-body-3')}>
      The loads are on a {loadTextOf({ value: session.barWeight, unit: session.unit })} bar, the
      usual bar for loads in {UNIT_NAME[session.unit]}. Strength keeps no bar weight, so this page
      assumes it.
      {session.lifters.some(({ name }) => utf8LengthOf(name) > Session.LIFTER_NAME_BYTES) &&
        ` The watch shows about the first ${Session.LIFTER_NAME_BYTES} letters of a name.`}
    </p>
  </>
)

export { SessionTable }
