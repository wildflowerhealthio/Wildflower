import { Schema } from 'effect'

import * as Load from '../load/load.ts'

/**
 * A load in `unit`, refusing one in the other unit rather than converting
 * it: the package never converts between units.
 *
 * @param expected - The unit, and what it is the unit of, for the refusal's
 *   message (`the unit the rule moves`)
 */
const loadInUnitSchema = (expected: {
  readonly unit: Load.Unit
  readonly unitOfWhat: string
}): Schema.Schema<Load.Type> =>
  Schema.typeSchema(Load.Schema).pipe(
    Schema.filter((load) => Load.unitOf(load) === expected.unit, {
      message: (issue) =>
        `expected a load in ${expected.unit}, ${expected.unitOfWhat}, actual ${JSON.stringify(issue.actual)}`,
    })
  )

export { loadInUnitSchema }
