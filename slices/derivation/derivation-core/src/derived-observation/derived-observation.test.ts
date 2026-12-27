import { Coding, IdentifierAndReference, Meta } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivedObservation, SleepPerDay } from '../index.ts'
import {
  foundOf,
  PATIENT_ID,
  secondsAt,
  type SpanFields,
  sleepSpansOf,
  spanFieldsArb,
} from '../sleep-spans.test-helpers.ts'

const RUNS = numRunsFor({ base: 60 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

const observationsOf = (spans: ReadonlyArray<SpanFields>): ReadonlyArray<DerivedObservation.Type> =>
  Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(spans)), CONTEXT).map(
    ({ observation }) => observation
  )

const metaOf = (fields: typeof Meta.Schema.Encoded): typeof Meta.Schema.Type =>
  Schema.decodeSync(Meta.Schema)(fields)

const DERIVED_TAG_ENCODED = Schema.encodeSync(Coding.Schema)(DerivedObservation.DERIVED_TAG)

/**
 * The whole-JSON comparison `isSameAs` made before it named respects, kept
 * as the oracle: the wire JSON with no `text` and of `meta` only the tag.
 */
const wholeSayingOf = (observation: DerivedObservation.Stored): string =>
  JSON.stringify(
    Schema.encodeSync(Observation.Schema)({
      ...observation,
      meta: DerivedObservation.isDerived(observation)
        ? metaOf({ tag: [DERIVED_TAG_ENCODED] })
        : null,
      text: null,
    })
  )

const referenceTo = (reference: string): typeof IdentifierAndReference.ReferenceSchema.Type =>
  Schema.decodeSync(IdentifierAndReference.ReferenceSchema)({ reference })

type Change = (observation: DerivedObservation.Stored) => DerivedObservation.Stored

/** The wire JSON of an Observation, as a change edits it. */
type Wire = Record<string, unknown>

const encodeWire = (observation: DerivedObservation.Stored): Wire =>
  Schema.encodeSync(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(
    Schema.encodeSync(Observation.Schema)(observation)
  )

/** A change made to the wire JSON, as another program writing the value would make it. */
const onWire =
  (edit: (wire: Wire) => Wire): Change =>
  (observation) => ({
    ...Schema.decodeUnknownSync(Observation.Schema)(edit(encodeWire(observation))),
    id: observation.id,
  })

/** The array under `key` of `wire`, or none. */
const arrayAt = (wire: Wire, key: string): ReadonlyArray<unknown> => {
  const value = wire[key]
  return Array.isArray(value) ? value : []
}

/** A detail no respect has a name for: when the value was issued. */
const withIssued: Change = onWire((wire) => ({ ...wire, issued: '2027-01-02T03:04:05Z' }))

const ANOTHER_CODING = { system: 'http://loinc.org', code: '93832-4', display: 'Sleep duration' }

/**
 * Changes a person or another program might make to a stored value, to every
 * part the whole-resource comparison reads, and some only a server makes,
 * which must count as none.
 */
const changeArb: fc.Arbitrary<Change> = fc.oneof(
  fc.double({ min: 0, max: 24, noNaN: true }).map((value): Change => (observation) => ({
    ...observation,
    valueQuantity:
      observation.valueQuantity === null ? null : { ...observation.valueQuantity, value },
  })),
  fc.integer({ min: 0, max: 5 }).map(
    (count): Change =>
      (observation) =>
        observation.valueInteger === null ? observation : { ...observation, valueInteger: count }
  ),
  fc.integer({ min: -120, max: 120 }).map((minutes): Change =>
    onWire((wire) => {
      const period = wire['effectivePeriod']
      if (typeof period !== 'object' || period === null || !('end' in period)) return wire
      const end = period.end
      if (typeof end !== 'string') return wire
      const moved = new Date(Date.parse(end) + minutes * 60_000).toISOString()
      return { ...wire, effectivePeriod: { ...period, end: moved } }
    })
  ),
  fc.constantFrom<Change>(
    (observation) => ({ ...observation, valueQuantity: observation.valueQuantity }),
    (observation) => ({
      ...observation,
      valueQuantity:
        observation.valueQuantity === null ? null : { ...observation.valueQuantity, unit: 'hours' },
    }),
    (observation) => ({ ...observation, status: 'amended' }),
    (observation) => ({ ...observation, device: null }),
    (observation) => ({ ...observation, device: referenceTo('Device/another') }),
    (observation) => ({
      ...observation,
      device:
        observation.device === null ? null : { ...observation.device, display: 'Another display' },
    }),
    (observation) => ({ ...observation, derivedFrom: observation.derivedFrom.slice(1) }),
    (observation) => ({ ...observation, derivedFrom: observation.derivedFrom.toReversed() }),
    (observation) => ({
      ...observation,
      derivedFrom: [...observation.derivedFrom, ...observation.derivedFrom.slice(0, 1)],
    }),
    (observation) => ({
      ...observation,
      code: {
        ...observation.code,
        coding: [...observation.code.coding, Schema.decodeSync(Coding.Schema)(ANOTHER_CODING)],
      },
    }),
    (observation) => ({
      ...observation,
      code: { ...observation.code, coding: observation.code.coding.toReversed() },
    }),
    onWire((wire) => ({ ...wire, category: [] })),
    onWire((wire) => ({
      ...wire,
      category: [...arrayAt(wire, 'category'), { coding: [ANOTHER_CODING] }],
    })),
    onWire((wire) => ({ ...wire, subject: { reference: 'Patient/someone-else' } })),
    onWire((wire) => ({
      ...wire,
      component: [{ code: { coding: [ANOTHER_CODING] }, valueInteger: 1 }],
    })),
    onWire((wire) => ({
      ...wire,
      extension: [{ url: 'https://example.org/extension', valueString: 'a note' }],
    })),
    (observation) => ({ ...observation, meta: null }),
    (observation) => ({
      ...observation,
      meta: metaOf({
        tag: [DERIVED_TAG_ENCODED],
        versionId: '3',
        lastUpdated: '2027-01-02T03:04:05Z',
        source: 'https://another.example/server',
      }),
    }),
    onWire((wire) => ({
      ...wire,
      text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml">7 h</div>' },
    })),
    withIssued,
    (observation) => ({ ...observation, effectivePeriod: null })
  )
)

describe('DerivedObservation.differencesOf', () => {
  it('should find no difference exactly when the whole stored JSON says what the made one does', () => {
    fc.assert(
      fc.property(spanFieldsArb, fc.array(changeArb, { maxLength: 3 }), (spans, changes) => {
        for (const made of observationsOf(spans)) {
          const stored = changes.reduce<DerivedObservation.Stored>(
            (changed, change) => change(changed),
            made
          )
          const differences = DerivedObservation.differencesOf(stored)(made)
          expect({
            noDifference: differences.length === 0,
            isSameAs: DerivedObservation.isSameAs(stored)(made),
          }).toEqual({
            noDifference: wholeSayingOf(stored) === wholeSayingOf(made),
            isSameAs: differences.length === 0,
          })
        }
      }),
      { numRuns: RUNS }
    )
  })
})

/** A night slept in two spans, so its value names two sources, and a nap the afternoon after. */
const NIGHT_AND_NAP: ReadonlyArray<SpanFields> = [
  ['2026-12-01T23:00:00-05:00', '2026-12-02T02:00:00-05:00'],
  ['2026-12-02T02:20:00-05:00', '2026-12-02T07:00:00-05:00'],
  ['2026-12-02T14:00:00-05:00', '2026-12-02T14:30:00-05:00'],
].map(([start = '', end = '']) => ({
  activity: 'sleeping',
  startSeconds: secondsAt(start),
  endSeconds: secondsAt(end),
  versionId: '1',
  watchToken: 'first-watch',
  status: 'final',
}))

const madeNightAndNap = observationsOf(NIGHT_AND_NAP)
const NIGHT = madeNightAndNap.find(
  ({ valueQuantity, derivedFrom }) => valueQuantity !== null && derivedFrom.length === 2
)
const NAPS = madeNightAndNap.find(({ valueInteger }) => valueInteger !== null)

/** `observation` as made, with `change` applied: still a value a rule makes. */
const remade = (observation: DerivedObservation.Type, change: Change): DerivedObservation.Type =>
  Schema.decodeUnknownSync(DerivedObservation.Schema)(change(observation))

/** Moves `key` of `effectivePeriod` by ten minutes. */
const periodMoved = (key: 'start' | 'end'): Change =>
  onWire((wire) => {
    const period = wire['effectivePeriod']
    if (typeof period !== 'object' || period === null || !(key in period)) return wire
    const instant: unknown = Object.entries(period).find(([name]) => name === key)?.[1]
    if (typeof instant !== 'string') return wire
    return {
      ...wire,
      effectivePeriod: {
        ...period,
        [key]: new Date(Date.parse(instant) + 10 * 60_000).toISOString(),
      },
    }
  })

const withAnotherCoding: Change = (observation) => ({
  ...observation,
  code: {
    ...observation.code,
    coding: [...observation.code.coding, Schema.decodeSync(Coding.Schema)(ANOTHER_CODING)],
  },
})

const codingsReversed: Change = (observation) => ({
  ...observation,
  code: { ...observation.code, coding: observation.code.coding.toReversed() },
})

/**
 * One row per part the comparison reads, each naming the respect it is in,
 * and one per part only a server sets, naming none: the stored value is the
 * made one changed, or both are changed so they differ only in order.
 */
const PARTS: ReadonlyArray<
  readonly [
    part: string,
    of: 'night' | 'naps',
    stored: Change,
    made: Change,
    named: ReadonlyArray<DerivedObservation.Difference>,
  ]
> = [
  [
    'value decimal',
    'night',
    (observation) => ({
      ...observation,
      valueQuantity:
        observation.valueQuantity === null ? null : { ...observation.valueQuantity, value: 1.5 },
    }),
    (observation) => observation,
    ['value'],
  ],
  [
    'valueInteger',
    'naps',
    (observation) => ({ ...observation, valueInteger: 3 }),
    (observation) => observation,
    ['value'],
  ],
  [
    'unit',
    'night',
    (observation) => ({
      ...observation,
      valueQuantity:
        observation.valueQuantity === null ? null : { ...observation.valueQuantity, unit: 'hours' },
    }),
    (observation) => observation,
    ['unit'],
  ],
  ...(
    [
      ['unit code', { code: 'hours' }],
      ['unit system', { system: 'https://example.org/units' }],
      ['unit comparator', { comparator: '>=' }],
    ] as const
  ).map(
    ([part, fields]) =>
      [
        part,
        'night',
        onWire((wire) => {
          const quantity = wire['valueQuantity']
          return typeof quantity === 'object' && quantity !== null
            ? { ...wire, valueQuantity: { ...quantity, ...fields } }
            : wire
        }),
        (observation: DerivedObservation.Stored) => observation,
        ['unit'],
      ] as const
  ),
  [
    'status',
    'night',
    (observation) => ({ ...observation, status: 'amended' }),
    (observation) => observation,
    ['status'],
  ],
  ['period start', 'night', periodMoved('start'), (observation) => observation, ['period']],
  ['period end', 'night', periodMoved('end'), (observation) => observation, ['period']],
  [
    'period removed',
    'night',
    (observation) => ({ ...observation, effectivePeriod: null }),
    (observation) => observation,
    ['period'],
  ],
  ['code coding added', 'night', withAnotherCoding, (observation) => observation, ['code']],
  [
    'code codings reordered',
    'night',
    (observation) => codingsReversed(withAnotherCoding(observation)),
    withAnotherCoding,
    ['code'],
  ],
  [
    'category',
    'night',
    onWire((wire) => ({ ...wire, category: [] })),
    (observation) => observation,
    ['otherDetail'],
  ],
  [
    'subject',
    'night',
    onWire((wire) => ({ ...wire, subject: { reference: 'Patient/someone-else' } })),
    (observation) => observation,
    ['otherDetail'],
  ],
  [
    'component',
    'night',
    onWire((wire) => ({
      ...wire,
      component: [{ code: { coding: [ANOTHER_CODING] }, valueInteger: 1 }],
    })),
    (observation) => observation,
    ['otherDetail'],
  ],
  [
    'extension',
    'night',
    onWire((wire) => ({
      ...wire,
      extension: [{ url: 'https://example.org/extension', valueString: 'a note' }],
    })),
    (observation) => observation,
    ['otherDetail'],
  ],
  ['issued', 'night', withIssued, (observation) => observation, ['otherDetail']],
  [
    'device reference',
    'night',
    (observation) => ({
      ...observation,
      device:
        observation.device === null ? null : { ...observation.device, reference: 'Device/another' },
    }),
    (observation) => observation,
    ['device'],
  ],
  [
    'device display',
    'night',
    (observation) => ({
      ...observation,
      device:
        observation.device === null ? null : { ...observation.device, display: 'Another display' },
    }),
    (observation) => observation,
    ['device'],
  ],
  [
    'derivedFrom dropped',
    'night',
    (observation) => ({ ...observation, derivedFrom: observation.derivedFrom.slice(1) }),
    (observation) => observation,
    ['sources'],
  ],
  [
    'derivedFrom reordered',
    'night',
    (observation) => ({ ...observation, derivedFrom: observation.derivedFrom.toReversed() }),
    (observation) => observation,
    ['sources'],
  ],
  [
    'derivedFrom duplicated',
    'night',
    (observation) => ({
      ...observation,
      derivedFrom: [...observation.derivedFrom, ...observation.derivedFrom.slice(0, 1)],
    }),
    (observation) => observation,
    ['sources'],
  ],
  [
    'derived tag removed',
    'night',
    (observation) => ({ ...observation, meta: null }),
    (observation) => observation,
    ['derivedTag'],
  ],
  [
    'meta.versionId',
    'night',
    (observation) => ({
      ...observation,
      meta: metaOf({ tag: [DERIVED_TAG_ENCODED], versionId: '3' }),
    }),
    (observation) => observation,
    [],
  ],
  [
    'meta.lastUpdated',
    'night',
    (observation) => ({
      ...observation,
      meta: metaOf({ tag: [DERIVED_TAG_ENCODED], lastUpdated: '2027-01-02T03:04:05Z' }),
    }),
    (observation) => observation,
    [],
  ],
  [
    'meta.source',
    'night',
    (observation) => ({
      ...observation,
      meta: metaOf({ tag: [DERIVED_TAG_ENCODED], source: 'https://another.example/server' }),
    }),
    (observation) => observation,
    [],
  ],
  [
    'text',
    'night',
    onWire((wire) => ({
      ...wire,
      text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml">7 h</div>' },
    })),
    (observation) => observation,
    [],
  ],
]

describe('DerivedObservation.differencesOf, part by part', () => {
  it('should start from a night that names two sources and a nap count', () => {
    expect({
      nightSources: NIGHT?.derivedFrom.length,
      napCount: NAPS?.valueInteger,
    }).toEqual({ nightSources: 2, napCount: 1 })
  })

  it.each(PARTS)('should name what a change to %s is in', (_part, of, stored, made, named) => {
    const observation = of === 'night' ? NIGHT : NAPS
    if (observation === undefined) throw new Error('the spans make a night and a nap count')
    const madeNow = remade(observation, made)

    expect(DerivedObservation.differencesOf(stored(madeNow))(madeNow)).toEqual(named)
  })
})
