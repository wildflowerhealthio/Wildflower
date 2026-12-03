/**
 * Merging: what an incoming record contributes to the existing record it
 * merges into, in merge order. Not exported by the package: planning and
 * review use it.
 *
 * @packageDocumentation
 */
export * as Contribution from './contribution.ts'
export * as Contributions from './contributions.ts'
export { existingOf, rebuiltIfChanged } from './apply-to-one-existing.ts'
export { contributionsAheadOfEach, decideInMergeOrder } from './walk-in-merge-order.ts'
