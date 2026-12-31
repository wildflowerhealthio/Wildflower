/**
 * Different entities ticked: which pairs of the records ticked in the
 * combine dialog say of themselves that they are different entities, and
 * how.
 *
 * @packageDocumentation
 */
import { EvidenceOfDifferentEntities } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ImportPlan,
  type PlanEntry,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import type { RecordsToCombine } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option, pipe } from 'effect'

/** Two ticked records that say they are different entities, in the order they are ticked, and what says so. */
interface DifferentEntities {
  readonly record: PlanEntry.Type
  readonly other: PlanEntry.Type
  readonly evidence: EvidenceOfDifferentEntities.Type
}

/** Each pair of ticked records that say they are different entities, in the order they are ticked. */
type DifferentEntitiesTicked = Arr.NonEmptyReadonlyArray<DifferentEntities>

/**
 * Each pair of the records of `recordsToCombine`, the kept record first and
 * then the others in the order they are ticked, that say they are
 * different entities, each compared with the other as reviewed
 * (`EvidenceOfDifferentEntities.betweenResources`: for Patients, birth
 * dates on different days; for them and Practitioners, names at odds); `None` when none do. Every pair is compared,
 * so two records born on different days are found though the kept record
 * states no birth date.
 */
const differentEntitiesTickedOf = (
  plan: ImportPlan.Type,
  { terminal, otherConstituents }: RecordsToCombine
): Option.Option<DifferentEntitiesTicked> => {
  const ticked = Arr.filterMap([terminal, ...otherConstituents], (key) => ImportPlan.get(plan, key))
  return pipe(
    ticked,
    Arr.flatMap((record, index) =>
      Arr.filterMap(ticked.slice(index + 1), (other) =>
        Option.map(
          EvidenceOfDifferentEntities.betweenResources(
            RecordReviewed.reviewedResourceOf(record),
            RecordReviewed.reviewedResourceOf(other)
          ),
          (evidence): DifferentEntities => ({ record, other, evidence })
        )
      )
    ),
    Arr.match({ onEmpty: () => Option.none(), onNonEmpty: Option.some })
  )
}

export { differentEntitiesTickedOf }
export type { DifferentEntities, DifferentEntitiesTicked }
