import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as MedicationDispense from '../medication-dispense/medication-dispense.ts'
import * as MedicationRequest from '../medication-request/medication-request.ts'
import * as MedicationChoice from './medication-choice.ts'

/** A decoded MedicationRequest whose `medication[x]` is `medication`, as wire JSON. */
const requestNaming = (medication: object): MedicationRequest.Type =>
  Schema.decodeUnknownSync(MedicationRequest.Schema)({
    resourceType: 'MedicationRequest',
    status: 'active',
    intent: 'order',
    subject: { reference: 'Patient/p-1' },
    ...medication,
  })

describe('labelOrCode', () => {
  it("should give the concept's label, else its code, when the drug is stated inline", () => {
    expect([
      MedicationChoice.labelOrCode(
        requestNaming({
          medicationCodeableConcept: { coding: [{ display: 'Synthroid 50 mcg tablet' }] },
        })
      ),
      MedicationChoice.labelOrCode(
        requestNaming({ medicationCodeableConcept: { coding: [{ code: '02172100' }] } })
      ),
    ]).toEqual([Option.some('Synthroid 50 mcg tablet'), Option.some('02172100')])
  })

  it("should give the reference's display when the drug is a reference to a Medication", () => {
    const dispense = Schema.decodeUnknownSync(MedicationDispense.Schema)({
      resourceType: 'MedicationDispense',
      status: 'completed',
      medicationReference: { reference: 'Medication/m-1', display: 'Warfarin 4 mg tablet' },
    })

    expect([
      MedicationChoice.labelOrCode(dispense),
      MedicationChoice.labelOrCode(
        requestNaming({
          medicationReference: { reference: 'Medication/m-1', display: 'Warfarin 4 mg tablet' },
        })
      ),
    ]).toEqual([Option.some('Warfarin 4 mg tablet'), Option.some('Warfarin 4 mg tablet')])
  })

  it('should give none when a reference has no display, or a blank one, or the drug is not stated', () => {
    expect([
      MedicationChoice.labelOrCode(
        requestNaming({ medicationReference: { reference: 'Medication/m-1' } })
      ),
      MedicationChoice.labelOrCode({
        medicationReference: { ...requestNaming({}).subject, display: ' ' },
      }),
      MedicationChoice.labelOrCode(requestNaming({})),
    ]).toEqual([Option.none(), Option.none(), Option.none()])
  })
})
