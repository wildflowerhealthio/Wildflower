/**
 * Resolve: a plan's choices resolved into the resources of one transaction,
 * and the totals of what it writes.
 *
 * @packageDocumentation
 */
export * as PlanTotals from './plan-totals.ts'
export * as ReferenceTable from './reference-table.ts'
export * as PlanResolution from './plan-resolution.ts'
export * as ImportWrite from './import-write.ts'
export { resolvePlan } from './resolve-plan.ts'
export { countTotals } from './count-totals.ts'
