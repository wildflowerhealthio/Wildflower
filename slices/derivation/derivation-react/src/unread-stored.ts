import { Derivation } from '@wildflowerhealthio/derivation-core'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import type { StoredRead } from './read-derivation.ts'

/**
 * How many entries among the values on the server could not be read and
 * could be a value of `days`: every entry that did not decode at all, which
 * could be of any day, and `patientId`'s own values left out whose days, by
 * `derivation`, include one of `days` or that say no day. `days` none counts
 * them all. What a day or the record holds that could not be read; whether
 * a value read as new may be among them is {@link unreadStoredAtCountOf}'s.
 */
const unreadStoredCountOf = (
  derivation: Pick<Derivation.Type<FhirResourceWithId>, 'daysOf'>,
  patientId: string,
  stored: StoredRead,
  days: Option.Option<ReadonlyArray<string>>
): number => {
  const daysOf = derivation.daysOf(Derivation.ASSUMED_ZONE)
  return (
    stored.undecodedEntryCount +
    stored.leftOut.filter(
      ({ resource }) =>
        Derivation.isAboutPatient(patientId)(resource) &&
        Option.match(days, {
          onNone: () => true,
          onSome: (asked) => {
            const its = daysOf(resource)
            return its.length === 0 || its.some((day) => asked.includes(day))
          },
        })
    ).length
  )
}

/**
 * How many entries among the values on the server could not be read and
 * could be one of the values at `ids`: those that name one of `ids` as their
 * id, and those that name no Observation id. Generate writes each value at its own
 * id, so an entry with another id is never one of them, whatever its day or
 * patient. While it is above zero, a value at one of `ids` read as new may be
 * among them, so neither the notice nor a page says that value is not saved.
 */
const unreadStoredAtCountOf = (stored: StoredRead, ids: ReadonlyArray<string>): number =>
  stored.undecodedEntryCount -
  stored.undecodedObservationIds.length +
  stored.undecodedObservationIds.filter((id) => ids.includes(id)).length +
  stored.leftOut.filter(
    ({ resource }) => resource.resourceType === 'Observation' && ids.includes(resource.id)
  ).length

/**
 * The words for `count` entries among the values on the server that could
 * not be read, once the server is named: "1 entry there could not be read",
 * "3 entries there could not be read". The notice and a page say them alike.
 */
const unreadEntriesOf = (count: number): string =>
  `${formatCount(count, 'entry', 'entries')} there could not be read`

export { unreadEntriesOf, unreadStoredAtCountOf, unreadStoredCountOf }
