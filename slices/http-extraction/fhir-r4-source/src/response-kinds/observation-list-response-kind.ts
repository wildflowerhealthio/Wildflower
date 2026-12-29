import { Bundle, type WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import type { HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Effect, Schema } from 'effect'

import {
  fieldsNotReadInEach,
  observationsByStatus,
  observationsStateAStatus,
  searchEntriesByType,
  searchPagesByPlace,
} from '../fhir-server-decode-diagnostics.ts'
import * as FhirServerResponseKind from '../fhir-server-response-kind.ts'
import * as FhirServerUrlMatches from '../fhir-server-url-matches.ts'

const ObservationBundle = Bundle.Schema(Observation.Schema)
const decode = Schema.decode(Schema.parseJson(ObservationBundle))
const isObservation = Schema.is(Observation.Schema)

/**
 * A FHIR R4 `Observation` search, `…/Observation?…`: the searchset's
 * Observations. An entry with no resource (a search-outcome or
 * request/response-only entry) is dropped, and the drop counted with
 * `Effect.logInfo`.
 */
const ObservationListResponseKind: HttpResponseKind.HttpResponseKind<
  WithoutId<typeof Observation.Schema.Type>
> = FhirServerResponseKind.make({
  name: 'ObservationListResponseKind',
  url: FhirServerUrlMatches.observationList,
  readRecords: (body) =>
    Effect.gen(function* () {
      const bundle = yield* decode(body)
      const allEntries = bundle.entry ?? []
      const resources = allEntries.map(({ resource }) => resource).filter((o) => isObservation(o))
      const droppedCount = allEntries.length - resources.length
      if (droppedCount > 0) {
        yield* Effect.logInfo(
          `ObservationListResponseKind: dropped ${droppedCount} of ${allEntries.length} Bundle entries that did not decode as Observation`
        )
      }
      return resources
    }),
  bodyQuestions: [
    searchPagesByPlace,
    searchEntriesByType,
    observationsStateAStatus,
    observationsByStatus,
    fieldsNotReadInEach('Observation', Observation.Schema),
  ],
})

export { ObservationListResponseKind }
