import { FhirDateTime, Period } from '@wildflowerhealthio/fhir-r4/data-types'
import type { MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Option } from 'effect'

import { authorizedSupplyEndOf } from './dispense-request.ts'

/** When a request's dose regimen is in effect: where it starts, and where it ends. */

/**
 * When a regimen begins: `dispenseRequest.validityPeriod.start`, else
 * `authoredOn`; a date alone begins with its day, month or year in `timeZone`.
 */
const regimenStartOf = (
  timeZone: DateTime.TimeZone,
  request: MedicationRequest.Type
): DateTime.Utc | null =>
  Option.fromNullable(request.dispenseRequest?.validityPeriod).pipe(
    Option.flatMap((validityPeriod) => Period.startIn(timeZone, validityPeriod)),
    Option.orElse(() =>
      Option.map(Option.fromNullable(request.authoredOn), (authoredOn) =>
        FhirDateTime.startIn(timeZone, authoredOn)
      )
    ),
    Option.getOrNull
  )

/**
 * When a regimen ends: `dispenseRequest.validityPeriod.end`, else the
 * {@link authorizedSupplyEndOf} estimate counted from `regimenStart`, else open
 * (`null`) while the request is `active` and `regimenStart` itself otherwise.
 *
 * @remarks
 * A `validityPeriod.end` written as a date alone counts through that whole
 * day, month or year in `timeZone` (`Period.endIn`).
 *
 * A stated or estimated end before `regimenStart` is raised to it, so a
 * regimen never runs backwards.
 */
const regimenEndOf = (
  timeZone: DateTime.TimeZone,
  request: MedicationRequest.Type,
  regimenStart: DateTime.Utc
): DateTime.Utc | null => {
  const validityOrSupplyEnd = Option.fromNullable(request.dispenseRequest?.validityPeriod).pipe(
    Option.flatMap((validityPeriod) => Period.endIn(timeZone, validityPeriod)),
    Option.getOrElse(() => authorizedSupplyEndOf(request, regimenStart))
  )
  if (validityOrSupplyEnd !== null) return DateTime.max(regimenStart, validityOrSupplyEnd)
  return request.status === 'active' ? null : regimenStart
}

export { regimenEndOf, regimenStartOf }
