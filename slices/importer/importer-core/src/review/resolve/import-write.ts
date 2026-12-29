/**
 * An import write: what a resolved import plan writes, as one transaction,
 * or the records that block it.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data } from 'effect'

import { OnePerRecord, type RecordKey, RecordKeyed } from '../../domain/index.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * `Ready` with the resources of one transaction, each once, in plan order,
 * or `Blocked` by the records that have no choice in force, in plan order.
 *
 * @remarks
 * `derivedLiteralsCreated` are the literal references of the `resources`
 * the write creates under a derived id, those of the records saved as new
 * under one (`PlanResolution.createdUnderDerivedIdOf`), in plan order: the
 * server is to hold nothing under any of them, and a write of them
 * replaces what it does hold. A record created under its minted id is not
 * among them.
 */
type Type = Data.TaggedEnum<{
  Ready: {
    readonly resources: readonly FhirResourceWithId[]
    readonly derivedLiteralsCreated: readonly string[]
  }
  Blocked: { readonly undecided: Arr.NonEmptyReadonlyArray<RecordKey.Type> }
}>

const { Ready, Blocked, $match: match } = Data.taggedEnum<Type>()

/**
 * `written`, one resource per literal reference, in order. Records that
 * merge into one server record share that write's one object, so it is
 * written once.
 *
 * @throws On a reference collision: two different objects (`!==`) written
 *   under one literal reference. That is a defect, since a record is saved
 *   as new under an id no match of it sits under
 *   (`PlanEntry.idIfSavedAsNew`), and a pick of a server record another
 *   record would be saved as new under is refused (`chooseExisting`). A collision is not two
 *   record keys under one reference, which is the merge this deduplicates,
 *   nor two different values: a dedupe by value (`Equal`) would hide the
 *   defect this guards.
 */
const deduplicateThrowingOnReferenceCollision = (
  written: readonly FhirResourceWithId[]
): readonly FhirResourceWithId[] => {
  const resources = dedupeInOrderBy(written, literalReferenceOf)
  const kept = new Map(resources.map((resource) => [literalReferenceOf(resource), resource]))
  const colliding = written.find((resource) => kept.get(literalReferenceOf(resource)) !== resource)
  if (colliding !== undefined) {
    throw new Error(`Two different resources are written under ${literalReferenceOf(colliding)}`)
  }
  return resources
}

/**
 * The write of `resolution`: `Blocked` while any record has no choice, else
 * `Ready` with what is written for every record, each resource once
 * ({@link deduplicateThrowingOnReferenceCollision}), where its first record
 * is in plan order.
 *
 * @throws On a reference collision
 *   ({@link deduplicateThrowingOnReferenceCollision}): a defect.
 */
const of = (resolution: PlanResolution.Type): Type => {
  const resolvedInPlanOrder = OnePerRecord.inOrder(resolution)
  const undecided = resolvedInPlanOrder
    .filter((resolved) => PlanResolution.labelOf(resolved) === 'Open')
    .map(RecordKeyed.keyOf)
  return Arr.isNonEmptyReadonlyArray(undecided)
    ? Blocked({ undecided })
    : Ready({
        resources: deduplicateThrowingOnReferenceCollision(
          Arr.filterMap(resolvedInPlanOrder, PlanResolution.writtenOf)
        ),
        derivedLiteralsCreated: Arr.filterMap(
          resolvedInPlanOrder,
          PlanResolution.createdUnderDerivedIdOf
        ).map(literalReferenceOf),
      })
}

/** Whether `write` is ready and writes nothing: no record has a write and none is undecided. */
const isNothingToWrite = (write: Type): boolean =>
  write._tag === 'Ready' && write.resources.length === 0

export { isNothingToWrite, match, of }
export type { Type }
