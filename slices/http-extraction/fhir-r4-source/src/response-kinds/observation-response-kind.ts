import type { WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import type { HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Effect, Schema } from 'effect'

import {
  fieldsNotReadInEach,
  observationsByStatus,
  observationsStateAStatus,
} from '../fhir-server-decode-diagnostics.ts'
import * as FhirServerResponseKind from '../fhir-server-response-kind.ts'
import * as FhirServerUrlMatches from '../fhir-server-url-matches.ts'

const decode = Schema.decode(Schema.parseJson(Observation.Schema))

/** A FHIR R4 `Observation` read, `…/Observation/<id>`: the one Observation. */
const ObservationResponseKind: HttpResponseKind.HttpResponseKind<
  WithoutId<typeof Observation.Schema.Type>
> = FhirServerResponseKind.make({
  name: 'ObservationResponseKind',
  url: FhirServerUrlMatches.observation,
  readRecords: (body) => Effect.map(decode(body), (observation) => [observation]),
  bodyQuestions: [
    observationsStateAStatus,
    observationsByStatus,
    fieldsNotReadInEach('Observation', Observation.Schema),
  ],
})

export { ObservationResponseKind }
