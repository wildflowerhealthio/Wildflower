import { Coding, IdentifierAndReference, Meta } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivedObservation, SleepPerDay } from '../index.ts'
import {
  foundOf,
  PATIENT_ID,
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

  it('should name the respect each change is in, and none for what a server sets', () => {
    const [made] = observationsOf([
      {
        activity: 'sleeping',
        startSeconds: 1_798_000_000,
        endSeconds: 1_798_028_800,
        versionId: '1',
        watchToken: 'first-watch',
        status: 'final',
      },
    ])
    if (made === undefined) throw new Error('the span makes a night')
    const differencesAfter = (change: Change): ReadonlyArray<DerivedObservation.Difference> =>
      DerivedObservation.differencesOf(change(made))(made)
    const withValue =
      (value: number, unit: string): Change =>
      (observation) => ({
        ...observation,
        valueQuantity:
          observation.valueQuantity === null ? null : { ...observation.valueQuantity, value, unit },
      })

    expect({
      value: differencesAfter((observation) => ({
        ...observation,
        valueQuantity:
          observation.valueQuantity === null ? null : { ...observation.valueQuantity, value: 1 },
      })),
      valueAndUnit: differencesAfter(withValue(1, 'hours')),
      status: differencesAfter((observation) => ({ ...observation, status: 'amended' })),
      device: differencesAfter((observation) => ({ ...observation, device: null })),
      sources: differencesAfter((observation) => ({
        ...observation,
        derivedFrom: [referenceTo('Observation/another')],
      })),
      derivedTag: differencesAfter((observation) => ({ ...observation, meta: null })),
      otherDetail: differencesAfter(withIssued),
      serverOnly: differencesAfter((observation) => ({
        ...observation,
        meta: metaOf({ tag: [DERIVED_TAG_ENCODED], versionId: '3' }),
      })),
    }).toEqual({
      value: ['value'],
      valueAndUnit: ['value', 'unit'],
      status: ['status'],
      device: ['device'],
      sources: ['sources'],
      derivedTag: ['derivedTag'],
      otherDetail: ['otherDetail'],
      serverOnly: [],
    })
  })
})
