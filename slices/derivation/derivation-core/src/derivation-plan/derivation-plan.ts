import type { SourceAsRead } from '../derivation-provenance/derivation-provenance.ts'
import type * as DerivedObservation from '../derived-observation/derived-observation.ts'

/**
 * What Generate would do for one rule and one patient: what the rule makes
 * now, set against what is stored.
 *
 * @remarks
 * Pure, and made from two lists. Reading them is `derivation-react`'s.
 */
interface Type {
  /** Each made Observation's sources as they were read, for its Provenance and for showing a person. */
  readonly sourcesOf: (made: DerivedObservation.Type) => ReadonlyArray<SourceAsRead>
  /** Made, and nothing stored under its id. */
  readonly new: ReadonlyArray<DerivedObservation.Type>
  /** Made, and what is stored under its id says something else. */
  readonly updated: ReadonlyArray<Updated>
  /** Stored, and the rule no longer makes it: its sources are gone. */
  readonly orphaned: ReadonlyArray<DerivedObservation.Type>
  /** Made, and stored the same. */
  readonly current: ReadonlyArray<DerivedObservation.Type>
}

interface Updated {
  readonly stored: DerivedObservation.Type
  readonly made: DerivedObservation.Type
}

declare const make: (
  stored: ReadonlyArray<DerivedObservation.Type>,
  made: ReadonlyArray<DerivedObservation.Type>
) => Type

/** Nothing new, updated or orphaned: the notice shows nothing. */
declare const isCurrent: (plan: Type) => boolean

export { isCurrent, make }
export type { Type, Updated }
