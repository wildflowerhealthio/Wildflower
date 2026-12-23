import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it, test } from 'vite-plus/test'

import * as Quantity from './quantity.ts'
import * as SimpleQuantity from './simple-quantity.ts'

describe('FhirR4Quantity', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Quantity.Schema), (quantity) => {
        const fhir = Schema.encodeSync(Quantity.Schema)(quantity)
        const decoded = Schema.decodeSync(Quantity.Schema)(fhir)
        expect(decoded).toSchemaEqual(Quantity.Schema, quantity)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Quantity.fromSimpleQuantity', () => {
  test('property: widening preserves shared fields, brands code, and adds a null comparator', () => {
    fc.assert(
      fc.property(Arbitrary.make(SimpleQuantity.Schema), (simple) => {
        const widened = Quantity.fromSimpleQuantity(simple)

        expect(widened.comparator).toBeNull()
        expect(widened.value).toBe(simple.value)
        expect(widened.unit).toBe(simple.unit)
        expect(widened.system).toBe(simple.system)
        // The FHIR `code` brand is a runtime no-op, so the underlying string is unchanged.
        expect(widened.code).toBe(simple.code)
        // The widened value is a valid R4 Quantity.
        expect(() => Schema.encodeSync(Quantity.Schema)(widened)).not.toThrow()
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Quantity.text', () => {
  const decode = Schema.decodeUnknownSync(Quantity.Schema)

  it('should give the value then the unit, the code when there is no unit, and the comparator before the value', () => {
    expect(
      [
        { value: 5.4, unit: 'mmol/L', code: 'mmol/L' },
        { value: 81, code: 'mg' },
        { value: 5, comparator: '<', unit: 'mg' },
      ].map((wire) => Quantity.text(decode(wire)))
    ).toEqual([Option.some('5.4 mmol/L'), Option.some('81 mg'), Option.some('<5 mg')])
  })

  it('should give whichever of the value and the unit it has, and none when it has neither', () => {
    expect(
      [{ value: 72 }, { unit: 'kg' }, {}, { system: 'http://unitsofmeasure.org' }].map((wire) =>
        Quantity.text(decode(wire))
      )
    ).toEqual([Option.some('72'), Option.some('kg'), Option.none(), Option.none()])
  })

  it('should give the code when the unit is blank, and read a quantity still in its wire form', () => {
    expect([
      Quantity.text({ value: 81, unit: ' ', code: 'mg' }),
      Quantity.text({ value: 5, comparator: '>=', unit: 'mg' }),
      Quantity.text({ unit: '', code: ' ' }),
    ]).toEqual([Option.some('81 mg'), Option.some('>=5 mg'), Option.none()])
  })
})

describe('Quantity.codeHasSystem', () => {
  test('a quantity with a code names its system; one with no code needs none', () => {
    expect(
      [
        { value: 5, code: 'mg', system: 'http://unitsofmeasure.org' },
        { value: 5, unit: 'tablets' },
        { value: 5, code: 'mg' },
      ].map((wire) => Quantity.codeHasSystem(Schema.decodeUnknownSync(Quantity.Schema)(wire)))
    ).toEqual([true, true, false])
  })
})
