import type { Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import type { Brand, DateTime, Option } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'
import type * as DerivedObservation from '../derived-observation/derived-observation.ts'

/**
 * The Provenance of one write of one derived Observation: which rule made it,
 * from which sources at which versions, who asked, and when.
 *
 * @remarks
 * One for each derived Observation, stored under an id from the
 * Observation's, so generating again replaces it and the server's history
 * keeps the earlier ones.
 */
interface Type extends Provenance.Type, Brand.Brand<'DerivationProvenance'> {}

/** A source as it was read: `<type>/<id>/_history/<versionId>`, or unversioned from a server that gives none. */
type SourceAsRead = unknown

/** Who pressed Generate, when the grant's `fhirUser` names them. */
type AskedBy = Option.Option<{ readonly reference: string }>

declare const make: (
  derivation: Derivation.Type<unknown>,
  written: {
    readonly derived: DerivedObservation.Type
    readonly sourcesAsRead: ReadonlyArray<SourceAsRead>
    readonly activity: 'CREATE' | 'UPDATE'
    readonly askedBy: AskedBy
    /** The app that ran the rule: the Provenance's `assembler`. */
    readonly assembler: { readonly display: string }
    readonly recorded: DateTime.Utc
  }
) => Type

export { make }
export type { AskedBy, SourceAsRead, Type }
