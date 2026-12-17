/**
 * An import write: what a resolved import plan writes, as one transaction,
 * or the records that block it.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data } from 'effect'

import { type RecordKey, RecordReviewed, RecordKeyed } from '../../domain/index.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * `Ready` with the resources of one transaction, each once, in plan order,
 * or `Blocked` by the records that have no choice, in plan order.
 */
type Type = Data.TaggedEnum<{
  Ready: { readonly resources: readonly FhirResourceWithId[] }
  Blocked: { readonly undecided: Arr.NonEmptyReadonlyArray<RecordKey.Type> }
}>

const { Ready, Blocked, $match: match } = Data.taggedEnum<Type>()

/**
 * `written`, each resource once, in order. Records that merge into one
 * server record share its one write, so it is written once.
 *
 * @throws When two different resources are written under one literal
 *   reference. A record is saved as new under an id no server record sits
 *   under (`RecordWithCandidates.idIfSavedAsNewOf`, `chooseExisting`), and
 *   records that merge into one server record share its one write, so that
 *   is a defect.
 */
const resourcesOnce = (written: readonly FhirResourceWithId[]): readonly FhirResourceWithId[] => {
  const resources = dedupeInOrderBy(written, literalReferenceOf)
  const kept = new Map(resources.map((resource) => [literalReferenceOf(resource), resource]))
  const overwriting = written.find(
    (resource) => kept.get(literalReferenceOf(resource)) !== resource
  )
  if (overwriting !== undefined) {
    throw new Error(`Two different resources are written under ${literalReferenceOf(overwriting)}`)
  }
  return resources
}

/**
 * The write of `resolution`: `Blocked` while any record has no choice, else
 * `Ready` with what is written for every record, each resource once
 * ({@link resourcesOnce}), where its first record is in plan order.
 *
 * @throws When two different resources are written under one literal
 *   reference ({@link resourcesOnce}): a defect.
 */
const of = (resolution: PlanResolution.Type): Type => {
  const undecided = resolution.filter(RecordReviewed.isUndecided).map(RecordKeyed.keyOf)
  return Arr.isNonEmptyReadonlyArray(undecided)
    ? Blocked({ undecided })
    : Ready({ resources: resourcesOnce(Arr.filterMap(resolution, PlanResolution.writtenOf)) })
}

/** Whether `write` is ready and writes nothing: no record has a write and none is undecided. */
const isNothingToWrite = (write: Type): boolean =>
  write._tag === 'Ready' && write.resources.length === 0

export { isNothingToWrite, match, of }
export type { Type }
