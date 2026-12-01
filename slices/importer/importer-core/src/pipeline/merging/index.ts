/**
 * Merging: what an incoming record contributes to the existing record it
 * merges into, and the differences between them. Not a step of its own:
 * Suggest, Resolve and the page's differences use it.
 *
 * @packageDocumentation
 */
export * as ComparableReferences from './differences-of/comparable-references.ts'
export * as Contribution from './contribution.ts'
export * as Contributions from './contributions.ts'
export * as Difference from './difference.ts'
