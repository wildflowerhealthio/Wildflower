/**
 * External reference target answers: what a `FindExternalReferenceTargets.Type`
 * found for an import's external reference target queries, one answer per
 * query, in the queries' order.
 *
 * @remarks
 * An external reference is a logical reference: it carries no resource to
 * grade, so its target is only ever found exactly, by identifier. Its
 * answer is those resources, not candidates to choose among.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'

import type * as ExternalReferenceTargetQueries from './external-reference-target-queries.ts'

/** What was found for one external reference query: the resources found exactly, by identifier. */
type ExternalReferenceAnswer = readonly FhirResourceWithId[]

/** One answer per external reference query, in the queries' order (`ExternalReferenceTargetQueries.Type`). */
type Type = readonly ExternalReferenceAnswer[]

/** The answers to `queries` with nothing found for any of them. */
const nothingFound = (queries: ExternalReferenceTargetQueries.Type): Type => queries.map(() => [])

export { nothingFound }
export type { ExternalReferenceAnswer, Type }
