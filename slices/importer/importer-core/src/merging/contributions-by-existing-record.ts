/**
 * Contributions by existing record: what the incoming records of an import
 * bring to the existing records they merge into, held under the existing
 * record each goes to. Each existing record's list is in merge order
 * (`IncomingRecord.mergeOrder`).
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe } from 'effect'

import {
  type ContributionsToOne,
  existingWithContributionsApplied,
} from './apply-to-one-existing.ts'
import type * as Contribution from './contribution.ts'

/**
 * The contributions to each existing record (`ContributionsToOne`), by the
 * existing record they go to. An existing record nothing contributes to is
 * absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the existing record, told from another by its
 * stored literal (`literalReferenceOf`, the `Type/id` it is stored under).
 * So two copies of one stored resource are one existing record.
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, ContributionsToOne>

/** Nothing contributed yet. */
const empty: Type = TextKeyedMap.empty(literalReferenceOf)

/**
 * `contributionsByExistingRecord` with `contribution` added after the
 * contributions already there to the same existing record.
 */
const withContribution = (
  contributionsByExistingRecord: Type,
  contribution: Contribution.Type
): Type => TextKeyedMap.appendAt(contributionsByExistingRecord, contribution.existing, contribution)

/**
 * `existing` with the contributions `contributionsByExistingRecord` holds
 * for it applied (`existingWithContributionsApplied`); `existing` itself
 * when it holds none.
 *
 * @remarks
 * The contributions are found by `existing`'s stored literal. When they
 * name it through another copy of its resource, the result is built from
 * the first contribution's `existing`, not from this one.
 */
const applyTo = (
  contributionsByExistingRecord: Type,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  pipe(
    TextKeyedMap.get(contributionsByExistingRecord, existing),
    Option.map(existingWithContributionsApplied),
    Option.getOrElse(() => existing)
  )

/**
 * The contributions to each existing record `contributionsByExistingRecord`
 * holds contributions for, one list per existing record.
 */
const toEachExisting = (contributionsByExistingRecord: Type): readonly ContributionsToOne[] =>
  TextKeyedMap.toValues(contributionsByExistingRecord)

export { applyTo, empty, toEachExisting, withContribution }
export type { Type }
