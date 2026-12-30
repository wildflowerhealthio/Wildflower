/**
 * Different entities ticked: which of the records ticked in the combine
 * dialog say of themselves that they are another entity than the kept
 * record, and how.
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

/** A ticked record that says it is another entity than the kept record, and what says so. */
interface DifferentEntity {
  readonly entry: PlanEntry.Type
  readonly evidence: EvidenceOfDifferentEntities.Type
}

/** The kept record of a combination, and the ticked records that say they are other entities than it. */
interface DifferentEntitiesTicked {
  readonly kept: PlanEntry.Type
  readonly others: Arr.NonEmptyReadonlyArray<DifferentEntity>
}

/**
 * The records of `recordsToMerge` that say they are other entities than
 * the one the others are combined into, each compared with it as reviewed
 * (`EvidenceOfDifferentEntities.betweenResources`: for Patients, birth
 * dates on different days); `None` when none does.
 */
const differentEntitiesTickedOf = (
  plan: ImportPlan.Type,
  { terminal, otherConstituents }: RecordsToCombine
): Option.Option<DifferentEntitiesTicked> =>
  Option.flatMap(ImportPlan.get(plan, terminal), (kept) =>
    pipe(
      Arr.filterMap(otherConstituents, (key) =>
        Option.flatMap(ImportPlan.get(plan, key), (entry) =>
          Option.map(
            EvidenceOfDifferentEntities.betweenResources(
              RecordReviewed.reviewedResourceOf(kept),
              RecordReviewed.reviewedResourceOf(entry)
            ),
            (evidence): DifferentEntity => ({ entry, evidence })
          )
        )
      ),
      Arr.match({
        onEmpty: () => Option.none(),
        onNonEmpty: (others) => Option.some<DifferentEntitiesTicked>({ kept, others }),
      })
    )
  )

export { differentEntitiesTickedOf }
export type { DifferentEntitiesTicked, DifferentEntity }
