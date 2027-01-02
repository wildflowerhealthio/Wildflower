import { EvidenceOfDifferentEntities } from '@wildflowerhealthio/fhir-r4/clients'
import { IncomingResource, type PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Option } from 'effect'

import * as FieldValueText from '../../wording/field-value-text.ts'
import { titleInFileOf } from '../../wording/row-text.ts'
import {
  birthDatesAtOddsWarning,
  namesAtOddsWarning,
} from '../../wording/same-person-question-text.ts'

/** The pairs of `ticked` that say they are different people in the way of `evidence`, as their files state them (`EvidenceOfDifferentEntities.betweenResources`), each record once. */
const atOddsBy = (
  ticked: readonly PlanEntry.Type[],
  evidence: 'BirthDatesAtOdds' | 'NamesAtOdds'
): readonly PlanEntry.Type[] =>
  ticked.filter((entry) =>
    ticked.some((other) =>
      Option.exists(
        EvidenceOfDifferentEntities.betweenResources(
          IncomingResource.resourceOf(entry),
          IncomingResource.resourceOf(other)
        ),
        EvidenceOfDifferentEntities.$is(evidence)
      )
    )
  )

/**
 * What warns that `ticked`, the records ticked as one person, say they are
 * different people: the birth dates that differ, then the names no one
 * person goes by. None when nothing says so. They can still be combined.
 */
const differentPeopleWarningsOf = (
  now: DateTime.Zoned,
  ticked: readonly PlanEntry.Type[]
): readonly string[] => {
  const birthDates = Arr.dedupe(
    Arr.filterMap(atOddsBy(ticked, 'BirthDatesAtOdds'), (entry) =>
      Option.map(
        FieldValueText.shownValueOf(now, IncomingResource.resourceOf(entry), 'birthDate'),
        ({ text }) => text
      )
    )
  )
  const names = Arr.dedupe(
    atOddsBy(ticked, 'NamesAtOdds').map((entry) => titleInFileOf(now, entry))
  )
  return [
    ...(birthDates.length === 0 ? [] : [birthDatesAtOddsWarning(birthDates)]),
    ...(names.length === 0 ? [] : [namesAtOddsWarning(names)]),
  ]
}

export { differentPeopleWarningsOf }
