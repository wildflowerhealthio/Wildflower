import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import { TimeSchema } from '../../data-types/base/primitives.ts'
import * as DaysOfWeek from '../../data-types/complex/days-of-week.ts'

// FHIR R4 `Location.hoursOfOperation` — the days of the week the location is
// usually open (the `days-of-week` value set) and the hours it is open on
// them: all day, or from `openingTime` to `closingTime`, each an R4 `time`
// (`hh:mm:ss`). Every element is optional.
const LocationHoursOfOperationStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    daysOfWeek: Schema.optionalWith(mutableEncoded(Schema.Array(DaysOfWeek.Schema)), {
      default: (): readonly DaysOfWeek.Type[] => [],
    }),
    allDay: OrNullAsOptional(Schema.Boolean),
    openingTime: OrNullAsOptional(TimeSchema),
    closingTime: OrNullAsOptional(TimeSchema),
  })
)

const LocationHoursOfOperationSchema: Schema.Schema<
  typeof LocationHoursOfOperationStruct.Type,
  FhirR4.LocationHoursOfOperation,
  never
> = LocationHoursOfOperationStruct

export { LocationHoursOfOperationSchema as Schema }
