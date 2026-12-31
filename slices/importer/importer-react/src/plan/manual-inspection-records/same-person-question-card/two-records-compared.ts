/**
 * Two records compared: what the resources of two imported records of one
 * type state that cannot be true of one person, and what the number they
 * share is called. Both are facts of the two resources alone; that they are a
 * match, and on what, is the question's to say.
 *
 * @packageDocumentation
 */
import { HealthCardIdentifier } from '@wildflowerhealthio/fhir-ca-infoway'
import { EvidenceOfDifferentEntities, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, TokenSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

import type { SharedNumberName, WhatDiffers } from '../../wording/same-person-question-text.ts'

/** Whether `first` and `second` are two Patients whose names are at odds. */
const arePatientsNamedAtOdds = (first: FhirResource, second: FhirResource): boolean =>
  first.resourceType === 'Patient' &&
  second.resourceType === 'Patient' &&
  HumanName.areNamesAtOdds(first.name, second.name)

/**
 * What says `first` and `second` are different people
 * (`EvidenceOfDifferentEntities.betweenResources`); `None` when nothing does.
 * That evidence is the first thing found, a birth date before a name, so the
 * names of two people born on different days are compared here too.
 */
const whatDiffersBetween = (
  first: FhirResource,
  second: FhirResource
): Option.Option<WhatDiffers> =>
  Option.map(EvidenceOfDifferentEntities.betweenResources(first, second), (evidence) => {
    if (!EvidenceOfDifferentEntities.$is('BirthDatesAtOdds')(evidence)) return 'name'
    return arePatientsNamedAtOdds(first, second) ? 'name and birth date' : 'birth date'
  })

/** The naming systems of a health card number, one for each province. */
const HEALTH_CARD_NUMBER_SYSTEMS: readonly string[] = Object.values(
  HealthCardIdentifier.HealthCardNumberSystem
).map((system) => new URL(system).href)

/**
 * What the number `first` and `second` share is called: a health card number
 * when one they share is of a health card's system, else a number; `None`
 * when they share none.
 */
const sharedNumberNameOf = (
  first: FhirResource,
  second: FhirResource
): Option.Option<SharedNumberName> => {
  const tokensOfSecond = new Set(
    MatchQuery.qualifiedIdentifiersOf(second).map(TokenSearchParam.fromQualifiedIdentifier)
  )
  const shared = MatchQuery.qualifiedIdentifiersOf(first).filter((identifier) =>
    tokensOfSecond.has(TokenSearchParam.fromQualifiedIdentifier(identifier))
  )
  return Arr.match(shared, {
    onEmpty: () => Option.none(),
    onNonEmpty: (identifiers) =>
      Option.some(
        identifiers.some(({ system }) => HEALTH_CARD_NUMBER_SYSTEMS.includes(system.href))
          ? 'health card number'
          : 'number'
      ),
  })
}

export { sharedNumberNameOf, whatDiffersBetween }
