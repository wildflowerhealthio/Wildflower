import { Option, Schema } from 'effect'

import { type FhirResourceWithId, StoredResourceSchema } from '../resources/index.ts'
import { MatchBasis, type ResourceMatch } from './index.ts'

const SHOPPERS_1 = { system: 'https://shoppers.example/customer', value: '1' }

/** The stored Patient `Patient/p-7`, carrying `SHOPPERS_1`. */
const P_7 = { resourceType: 'Patient', id: 'p-7', identifier: [SHOPPERS_1] }

interface WeightWire {
  readonly resourceType: 'Observation'
  readonly id: string
  readonly identifier: readonly { readonly system: string; readonly value: string }[]
  readonly status: string
  readonly code: { readonly text: string }
  readonly subject: object
}

/** A weight numbered W-1, stored as `Observation/w-1`, whose patient is `patientLiteral`. */
const weightOf = (patientLiteral: string): WeightWire => ({
  resourceType: 'Observation',
  id: 'w-1',
  identifier: [{ system: 'https://scale.example/reading', value: 'W-1' }],
  status: 'final',
  code: { text: 'Body weight' },
  subject: { reference: patientLiteral },
})

const stored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The stored Patients matched to a patient: each of `matches`, a stored Patient and its basis. */
const knownAs = (
  matches: readonly (readonly [FhirResourceWithId, MatchBasis.Type])[]
): readonly ResourceMatch.Type[] => matches.map(([resource, basis]) => ({ resource, basis }))

/** A basis by identifier with `parts` over these: the only stored resource that answers, the names agreeing on nothing, no evidence of different entities, no patient compared. */
const byIdentifier = (
  parts: Partial<Extract<MatchBasis.Type, { readonly _tag: 'ByIdentifier' }>>
): MatchBasis.Type =>
  MatchBasis.ByIdentifier({
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    evidenceOfDifferentEntities: Option.none(),
    gradeOfPatientMatch: Option.none(),
    ...parts,
  })

export { byIdentifier, knownAs, P_7, SHOPPERS_1, stored, weightOf }
