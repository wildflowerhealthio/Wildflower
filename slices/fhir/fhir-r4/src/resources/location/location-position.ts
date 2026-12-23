import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'

// FHIR R4 `Location.position` — where the location is on the WGS84 datum, as
// KML spells it: `longitude` and `latitude` are required (1..1) decimals in
// degrees, `altitude` an optional decimal in metres.
const LocationPositionStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    longitude: Schema.Finite,
    latitude: Schema.Finite,
    altitude: OrNullAsOptional(Schema.Finite),
  })
)

const LocationPositionSchema: Schema.Schema<
  typeof LocationPositionStruct.Type,
  FhirR4.LocationPosition,
  never
> = LocationPositionStruct

export { LocationPositionSchema as Schema }
