import { DateTime, Option, Predicate, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Period, Quantity, SimpleQuantity } from '../data-types/index.ts'
import { FhirResourceSchema } from './fhir-resource.ts'
import { ContainedField, ResourceWalk, StatusField } from './index.ts'

/**
 * Covers the walks over a resource's periods, quantities and date-times,
 * the contained resources it holds, and the status it states: what each
 * reaches, at any depth, and what it leaves.
 */

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

/** A prescription with a validity period, durations, a dose quantity and two contained medications, one referenced. */
const prescription = decodeResource({
  resourceType: 'MedicationRequest',
  status: 'active',
  intent: 'order',
  subject: { reference: 'Patient/p-1' },
  authoredOn: '2026-03-01T09:00:00Z',
  medicationReference: { reference: '#med-1' },
  contained: [
    { resourceType: 'Medication', id: 'med-1' },
    { resourceType: 'Medication', id: 'med-2' },
    { resourceType: 'Medication' },
    { resourceType: 'Provenance', id: 'prov-1', target: [{ reference: '#' }] },
    {
      resourceType: 'Medication',
      id: 'med-3',
      ingredient: [{ itemReference: { reference: '#med-3' } }],
    },
    {
      resourceType: 'Medication',
      id: 'med-4',
      ingredient: [{ itemReference: { reference: '#med-2' } }],
    },
  ],
  dosageInstruction: [
    {
      doseAndRate: [{ doseQuantity: { value: 1, unit: 'tablet', code: 'TAB' } }],
      timing: { repeat: { boundsPeriod: { start: '2026-03-01', end: '2026-03-31' } } },
    },
  ],
  dispenseRequest: {
    validityPeriod: { start: '2026-03-01', end: '2027-03-01' },
    expectedSupplyDuration: { value: 30, unit: 'days' },
  },
})

describe('ResourceWalk.valuesOf(Period.is)', () => {
  it('reaches every period, nested in lists and backbones', () => {
    expect(
      ResourceWalk.valuesOf(Period.is)(prescription).map(({ start, end }) => [
        Option.map(Option.fromNullable(start), DateTime.formatIsoDate),
        Option.map(Option.fromNullable(end), DateTime.formatIsoDate),
      ])
    ).toEqual([
      [Option.some('2026-03-01'), Option.some('2026-03-31')],
      [Option.some('2026-03-01'), Option.some('2027-03-01')],
    ])
  })
})

describe('ResourceWalk.valuesOf a quantity guard', () => {
  it('reaches every quantity, a simple quantity and a duration among them, and no coding', () => {
    expect(
      ResourceWalk.valuesOf(Predicate.or(Quantity.is, SimpleQuantity.is))(prescription).map(
        ({ value, unit }) => [value, unit]
      )
    ).toEqual([
      [1, 'tablet'],
      [30, 'days'],
    ])
  })
})

describe('ResourceWalk.valuesOf(DateTime.isDateTime)', () => {
  it('reaches every date and time, nested in lists and backbones', () => {
    expect(
      ResourceWalk.valuesOf(DateTime.isDateTime)(prescription).map(DateTime.formatIsoDate)
    ).toEqual(['2026-03-01', '2026-03-31', '2026-03-01', '2027-03-01', '2026-03-01'])
  })
})

describe('ContainedField', () => {
  it('ties a contained resource that its container or another contained resource names, or that names its container, and not one named only by itself', () => {
    expect(ContainedField.collect(prescription).map(ContainedField.isTiedToContainer)).toEqual([
      true,
      true,
      false,
      true,
      false,
      false,
    ])
  })

  it('finds none in a Binary', () => {
    expect(
      ContainedField.collect(decodeResource({ resourceType: 'Binary', contentType: 'text/plain' }))
    ).toEqual([])
  })
})

describe('StatusField.codeOf', () => {
  it('reads the status a type has, and none of a type without one', () => {
    expect([
      StatusField.codeOf(prescription),
      StatusField.codeOf(decodeResource({ resourceType: 'Patient' })),
    ]).toEqual([Option.some('active'), Option.none()])
  })
})
