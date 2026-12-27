import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivationPlan, DerivedObservation, SleepPerDay } from '../index.ts'
import {
  PATIENT_ID,
  type SpanFields,
  sleepSpansOf,
  spanFieldsArb,
  storedSpanOf,
} from '../sleep-spans.test-helpers.ts'

/** Each run reads every value back through the wire, so fewer runs than the rule's own properties. */
const RUNS = numRunsFor({ base: 30 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

const madeOf = (
  spans: ReadonlyArray<SpanFields>,
  derivation: typeof SleepPerDay.derivation = SleepPerDay.derivation
): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(derivation, sleepSpansOf(spans.map(storedSpanOf)), CONTEXT)

/** `observation` as a server answers it: through its wire JSON, at a version of its own. */
const asStored = (observation: DerivedObservation.Type): DerivedObservation.Type => {
  const wire = Schema.encodeSync(Observation.Schema)(observation)
  return Schema.decodeUnknownSync(DerivedObservation.Schema)(
    Schema.decodeUnknownSync(Observation.Schema)(
      JSON.parse(
        JSON.stringify({
          ...wire,
          meta: { ...wire.meta, versionId: '3', lastUpdated: '2026-12-26T08:02:00Z' },
        })
      )
    )
  )
}

/** The ids in each of a plan's four lists. */
const idsOf = (plan: DerivationPlan.Type): Record<string, ReadonlyArray<string>> => ({
  new: plan.new.map(({ observation }) => observation.id),
  updated: plan.updated.map(({ made }) => made.observation.id),
  orphaned: plan.orphaned.map(({ id }) => id),
  current: plan.current.map(({ stored }) => stored.id),
})

const madeIdsOf = (made: ReadonlyArray<DerivedObservation.Made>): ReadonlyArray<string> =>
  made.map(({ observation }) => observation.id)

describe('DerivationPlan', () => {
  it('should find everything current when what is stored is what the rule makes, through the wire', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const made = madeOf(spans)
        const plan = DerivationPlan.make(
          made.map(({ observation }) => asStored(observation)),
          made
        )
        expect(idsOf(plan)).toEqual({
          new: [],
          updated: [],
          orphaned: [],
          current: madeIdsOf(made),
        })
        expect(DerivationPlan.isCurrent(plan)).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })

  it('should find a value current whatever a server adds to it or reorders on the way through', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const made = madeOf(spans)
        const asAServerKeepsIt = (
          observation: DerivedObservation.Type
        ): DerivedObservation.Type => {
          const wire = Schema.encodeSync(Observation.Schema)(asStored(observation))
          const reordered = Object.fromEntries(Object.entries(wire).toReversed())
          return Schema.decodeUnknownSync(DerivedObservation.Schema)(
            Schema.decodeUnknownSync(Observation.Schema)({
              ...reordered,
              text: {
                status: 'generated',
                div: '<div xmlns="http://www.w3.org/1999/xhtml">7.5 h</div>',
              },
              meta: {
                ...wire.meta,
                tag: [
                  { system: 'https://server.example/tags', code: 'indexed' },
                  ...(wire.meta?.tag ?? []),
                ],
                security: [{ system: 'https://server.example/security', code: 'patient-owned' }],
                source: '#server',
              },
            })
          )
        }
        const plan = DerivationPlan.make(
          made.map(({ observation }) => asAServerKeepsIt(observation)),
          made
        )
        expect(idsOf(plan)).toEqual({
          new: [],
          updated: [],
          orphaned: [],
          current: madeIdsOf(made),
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should find everything new when nothing is stored', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const made = madeOf(spans)
        expect(idsOf(DerivationPlan.make([], made))).toEqual({
          new: madeIdsOf(made),
          updated: [],
          orphaned: [],
          current: [],
        })
      }),
      { numRuns: RUNS }
    )
  })

  it("should find every stored value updated when the rule's version moves", () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const stored = madeOf(spans).map(({ observation }) => asStored(observation))
        const made = madeOf(spans, { ...SleepPerDay.derivation, version: '2' })
        expect(idsOf(DerivationPlan.make(stored, made))).toEqual({
          new: [],
          updated: madeIdsOf(made),
          orphaned: [],
          current: [],
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should find a value changed by hand updated, so Generate puts the answer back', () => {
    fc.assert(
      fc.property(
        spanFieldsArb.filter((spans) => madeOf(spans).length > 0),
        (spans) => {
          const made = madeOf(spans)
          const [first, ...rest] = made.map(({ observation }) => asStored(observation))
          const changedByHand =
            first === undefined
              ? []
              : [
                  {
                    ...first,
                    note: [
                      {
                        id: null,
                        extension: [],
                        authorReference: null,
                        authorString: null,
                        time: null,
                        text: 'mine',
                      },
                    ],
                  },
                ]
          const plan = DerivationPlan.make([...changedByHand, ...rest], made)
          expect(idsOf(plan).updated).toEqual(changedByHand.map(({ id }) => id))
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should find a value whose sources are gone orphaned, and current once withdrawn', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const stored = madeOf(spans).map(({ observation }) => asStored(observation))
        const orphanedPlan = DerivationPlan.make(stored, [])
        const withdrawnPlan = DerivationPlan.make(
          stored.map((observation) => asStored(DerivedObservation.withdraw(observation))),
          []
        )
        expect([idsOf(orphanedPlan), idsOf(withdrawnPlan)]).toEqual([
          { new: [], updated: [], orphaned: stored.map(({ id }) => id), current: [] },
          { new: [], updated: [], orphaned: [], current: stored.map(({ id }) => id) },
        ])
        expect(withdrawnPlan.current.every(({ made }) => Option.isNone(made))).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })
})
