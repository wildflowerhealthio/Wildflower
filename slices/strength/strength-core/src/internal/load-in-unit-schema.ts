import { Schema } from 'effect'

import * as Load from '../load/load.ts'

/**
 * A load in `unit`, refusing one in the other unit rather than converting
 * it: the package never converts between units.
 */
const loadInUnitSchema = (unit: Load.Unit): Schema.Schema<Load.Type> =>
  Schema.typeSchema(Load.Schema).pipe(
    Schema.filter((load) => Load.unitOf(load) === unit, {
      message: () => `expected a load in ${unit}, the unit of the amounts beside it`,
    })
  )

export { loadInUnitSchema }
