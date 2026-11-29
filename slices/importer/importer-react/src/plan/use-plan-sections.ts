/**
 * The sections of Decided automatically, worked out once per review.
 *
 * @packageDocumentation
 */
import { useFilesRead } from '../import-state/use-files-read.ts'
import { type ResolvedPlan, useResolvedPlan } from '../import-state/use-resolved-plan.ts'
import * as PlanSections from './plan-sections.ts'

/** Each review's sections, by its resolved plan. */
const sectionsByPlan = new WeakMap<ResolvedPlan, readonly PlanSections.Section[]>()

/**
 * The sections of Decided automatically (`PlanSections.sectionsOf`) of the
 * plan under review, worked out once per review whichever component asks.
 *
 * @remarks
 * Keyed by the resolved plan alone: it is a new object whenever the review
 * is, and the files read are the same whenever it is.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const usePlanSections = (): readonly PlanSections.Section[] => {
  const resolvedPlan = useResolvedPlan()
  const { batchCopies, readAt } = useFilesRead()
  const worked = sectionsByPlan.get(resolvedPlan)
  if (worked !== undefined) return worked
  const sections = PlanSections.sectionsOf({ ...resolvedPlan, batchCopies, readAt })
  sectionsByPlan.set(resolvedPlan, sections)
  return sections
}

export { usePlanSections }
