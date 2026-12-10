import { Option, pipe, Predicate } from 'effect'

import { CodeableConcept, FhirString } from '../../data-types/index.ts'
import type { IdentifierAndReference } from '../../data-types/index.ts'

/**
 * The `medication[x]` choice a `MedicationRequest` and a `MedicationDispense`
 * name their drug by: inline, as `medicationCodeableConcept`, or as
 * `medicationReference` to a Medication, whose `display` is the drug's name.
 * Either may be left `null` by a decode, or `undefined` by a resource no
 * decode made.
 */
interface Stated {
  readonly medicationCodeableConcept?: CodeableConcept.Type | null | undefined
  readonly medicationReference?: IdentifierAndReference.ReferenceType | null | undefined
}

/**
 * What to show for the medication when something must be shown, whichever
 * way `stated` names it: the concept's `CodeableConcept.labelOrCode`, else
 * the reference's `display` when it is not blank (see
 * {@link FhirString.isBlank}); `None` when it has neither.
 *
 * @remarks
 * R4 lets a resource hold one of the two, so the order only matters for a
 * resource built in code that holds both, where the source's own concept
 * wins over the name a reference carries.
 */
const labelOrCode = (stated: Stated): Option.Option<string> =>
  pipe(
    Option.fromNullable(stated.medicationCodeableConcept),
    Option.flatMap(CodeableConcept.labelOrCode),
    Option.orElse(() =>
      pipe(
        Option.fromNullable(stated.medicationReference?.display),
        Option.filter(Predicate.not(FhirString.isBlank))
      )
    )
  )

export { labelOrCode }
export type { Stated }
