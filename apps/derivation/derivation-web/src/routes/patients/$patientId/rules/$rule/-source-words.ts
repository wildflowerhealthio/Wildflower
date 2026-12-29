import type { Coding } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, Option, pipe, Schema } from 'effect'

/** `source` as an Observation, when it is one. */
const observationOf: (source: FhirResourceWithId) => Option.Option<Observation.Type> =
  Option.liftPredicate(Schema.is(Schema.typeSchema(Observation.Schema)))

/** What kind of span `source` is, as it says itself: "Sleeping". None when it says none. */
const kindOf = (source: FhirResourceWithId): Option.Option<string> =>
  pipe(
    observationOf(source),
    Option.flatMap(({ valueCodeableConcept }) => Option.fromNullable(valueCodeableConcept)),
    Option.flatMap((concept) =>
      pipe(
        Option.fromNullable(concept.text),
        Option.orElse(() =>
          Arr.findFirst(concept.coding, (coding: Coding.Type) =>
            Option.fromNullable(coding.display)
          )
        )
      )
    )
  )

/** When `source` says it started and ended; each none when it does not say. */
const periodOf = (
  source: FhirResourceWithId
): { readonly start: Option.Option<DateTime.Utc>; readonly end: Option.Option<DateTime.Utc> } => {
  const period = pipe(
    observationOf(source),
    Option.flatMap(({ effectivePeriod }) => Option.fromNullable(effectivePeriod))
  )
  return {
    start: Option.flatMap(period, ({ start }) => Option.fromNullable(start)),
    end: Option.flatMap(period, ({ end }) => Option.fromNullable(end)),
  }
}

export { kindOf, periodOf }
