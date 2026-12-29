/**
 * The patient of a query: what the caller knows of the patient a query's
 * resource names, by which each stored resource that answers to the query's
 * identifiers has its patient compared with it (`gradeCandidatesByIdentifier`).
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import type * as ResourceMatch from './resource-match.ts'

/**
 * What the caller knows of the patient a query's resource names.
 *
 * @remarks
 * - `NotCompared`: no match of the query is to be compared by its patient.
 *   The query's resource names no patient, or carries no resource.
 * - `MatchedTo`: it names one patient, and `storedPatients` are the stored
 *   Patients matched to that patient, each on its basis; none when nothing
 *   was found for them.
 * - `OneOfSeveral`: it names one of several patients, and the caller
 *   cannot tell which. Say it names its patient by a chart number two
 *   Patients of one import carry.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotCompared: Record<never, never>
  MatchedTo: { readonly storedPatients: readonly ResourceMatch.Type[] }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OneOfSeveral: Record<never, never>
}>

const { NotCompared, MatchedTo, OneOfSeveral, $is, $match } = Data.taggedEnum<Type>()

export { $is, $match, MatchedTo, NotCompared, OneOfSeveral }
export type { Type }
