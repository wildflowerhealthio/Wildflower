import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'

import { dayTextOf, hoursAsSaidOf, timeTextOf, unitTextOf, valueTextOf } from './-value-text.ts'

const RUNS = numRunsFor({ base: 200 })

/** The minutes "7 h 12 min", "45 min" or "8 h" says. */
const minutesSaidBy = (said: string): number => {
  const hours = /(\d+) h/u.exec(said)?.[1] ?? '0'
  const minutes = /(\d+) min/u.exec(said)?.[1] ?? '0'
  return Number(hours) * 60 + Number(minutes)
}

describe('hoursAsSaidOf', () => {
  it('should say the hours to the nearest minute, with minutes under an hour and no bare decimal', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 24 * 100 }).map((hundredths) => hundredths / 100),
        (hours) => {
          const said = hoursAsSaidOf(hours)
          expect({
            minutes: minutesSaidBy(said),
            shape: /^(\d+ h( \d+ min)?|\d+ min)$/u.test(said),
            minutesUnderAnHour: Number(/(\d+) min/u.exec(said)?.[1] ?? '0') < 60,
          }).toEqual({ minutes: Math.round(hours * 60), shape: true, minutesUnderAnHour: true })
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should say hours as people say them', () => {
    expect([7.2, 0.75, 8, 0, 7.67].map(hoursAsSaidOf)).toEqual([
      '7 h 12 min',
      '45 min',
      '8 h',
      '0 min',
      '7 h 40 min',
    ])
  })
})

describe('dayTextOf', () => {
  it('should write a day with its weekday, whatever zone the page runs in', () => {
    expect(dayTextOf('2026-12-26')).toBe('Saturday, 26 December 2026')
  })
})

describe('timeTextOf', () => {
  it("should say an instant on Eastern time's clock, across both changes of the clocks", () => {
    expect(
      [
        '2026-03-08T06:30:00Z',
        '2026-03-08T07:30:00Z',
        '2026-11-01T05:30:00Z',
        '2026-11-01T06:30:00Z',
      ].map((instant) => timeTextOf(DateTime.unsafeMake(instant)))
    ).toEqual(['Sun 8 Mar 01:30', 'Sun 8 Mar 03:30', 'Sun 1 Nov 01:30', 'Sun 1 Nov 01:30'])
  })
})

describe('valueTextOf and unitTextOf', () => {
  it("should say a quantity's comparator in its value and its unit", () => {
    const valueWith = (comparator: string | null): DerivedObservation.Stored =>
      Schema.decodeUnknownSync(DerivedObservation.StoredSchema)(
        Schema.decodeUnknownSync(Observation.Schema)({
          resourceType: 'Observation',
          id: 'a-night',
          status: 'final',
          code: { text: "Night's sleep" },
          valueQuantity: {
            value: 7.2,
            unit: 'h',
            system: 'http://unitsofmeasure.org',
            code: 'h',
            ...(comparator === null ? {} : { comparator }),
          },
        })
      )

    expect(
      [valueWith(null), valueWith('>=')].map((value) => [valueTextOf(value), unitTextOf(value)])
    ).toEqual([
      ['7 h 12 min (7.2\u00A0h)', 'hours (h)'],
      ['>= 7 h 12 min (7.2\u00A0h)', 'hours (h), compared >='],
    ])
  })
})
