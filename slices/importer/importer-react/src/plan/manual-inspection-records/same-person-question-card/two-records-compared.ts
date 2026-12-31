/**
 * Two records compared: what the resources of two imported records of one
 * type state that cannot be true of one person, and what the identifier they
 * share is called. Both are facts of the two resources alone; that they are a
 * match, and on what, is the question's to say.
 *
 * @packageDocumentation
 */
import { HealthCardIdentifier } from '@wildflowerhealthio/fhir-ca-infoway'
import { EvidenceOfDifferentEntities, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, TokenSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { IncomingResource } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'

import type { SharedIdentifierName, WhatDiffers } from '../../wording/same-person-question-text.ts'
import type { RecordAskedAbout } from '../who-is-asked-about.ts'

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

/** What the resources of two records of a question, as their files state them, say that cannot be true of one person ({@link whatDiffersBetween}). */
const whatDiffersBetweenRecords = (
  first: RecordAskedAbout,
  second: RecordAskedAbout
): Option.Option<WhatDiffers> =>
  whatDiffersBetween(
    IncomingResource.resourceOf(first.entry),
    IncomingResource.resourceOf(second.entry)
  )

/**
 * What differs between two records core found evidence of difference between.
 *
 * @throws When nothing does, a defect: the evidence is of the same two
 *   resources (`EvidenceOfDifferentEntities.betweenResources`).
 */
const whatDiffersOfTwoAtOdds = (first: RecordAskedAbout, second: RecordAskedAbout): WhatDiffers =>
  Option.getOrThrowWith(
    whatDiffersBetweenRecords(first, second),
    () => new Error('Two records with evidence that they are different compare as different')
  )

/** The naming systems of a health card number, one for each province. */
const HEALTH_CARD_NUMBER_SYSTEMS: readonly string[] = Object.values(
  HealthCardIdentifier.HealthCardNumberSystem
).map((system) => new URL(system).href)

/**
 * What the identifier `first` and `second` share is called: a health card
 * number when one they share is of a health card's system, else an
 * identifier; `None` when they share none.
 */
const sharedIdentifierNameOf = (
  first: FhirResource,
  second: FhirResource
): Option.Option<SharedIdentifierName> => {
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
          : 'identifier'
      ),
  })
}

export {
  sharedIdentifierNameOf,
  whatDiffersBetween,
  whatDiffersBetweenRecords,
  whatDiffersOfTwoAtOdds,
}
