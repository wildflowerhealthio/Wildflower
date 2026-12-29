import {
  type FhirResourceWithId,
  Observation,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivationPlan, DerivedObservation, SleepPerDay } from '../index.ts'
import {
  OTHER_PATIENT_ID,
  PATIENT_ID,
  secondsAt,
  type SpanFields,
  sleepSpansOf,
  spanFieldsArb,
  foundOf,
  storedSpanOf,
} from '../sleep-spans.test-helpers.ts'

/** Each run reads every value back through the wire, so fewer runs than the rule's own properties. */
const RUNS = numRunsFor({ base: 30 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

const madeOf = (
  spans: ReadonlyArray<SpanFields>,
  derivation: typeof SleepPerDay.derivation = SleepPerDay.derivation
): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(derivation, sleepSpansOf(foundOf(spans)), CONTEXT)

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

/** `observation` as a search for stored values finds it: its wire JSON at a version, decoded. */
const storedFoundOf = (observation: DerivedObservation.Stored): FhirResourceWithId => {
  const wire = Schema.encodeSync(Observation.Schema)(observation)
  return Schema.decodeUnknownSync(StoredResourceSchema)(
    JSON.parse(JSON.stringify({ ...wire, meta: { ...wire.meta, versionId: '3' } }))
  )
}

/** The plan for what the two searches found, read for {@link PATIENT_ID}. */
const planOfFound = (
  foundSources: ReadonlyArray<FhirResourceWithId>,
  foundStored: ReadonlyArray<FhirResourceWithId>
): DerivationPlan.Type =>
  DerivationPlan.make(
    Derivation.decodeStored(SleepPerDay.derivation, PATIENT_ID, foundStored).decoded,
    Derivation.run(
      SleepPerDay.derivation,
      Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, foundSources).decoded,
      CONTEXT
    )
  )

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

  it.each<{
    readonly change: string
    readonly changed: Partial<Pick<Observation.Type, 'status' | 'meta' | 'device'>>
    readonly isWithdrawn: boolean
  }>([
    { change: 'status amended', changed: { status: 'amended' }, isWithdrawn: true },
    { change: 'device gone', changed: { device: null }, isWithdrawn: true },
    { change: 'derived tag gone', changed: { meta: null }, isWithdrawn: false },
  ])(
    'should find a value with its $change updated, and orphaned without its sources only while tagged',
    ({ changed, isWithdrawn }) => {
      const night: SpanFields = {
        activity: 'sleeping',
        startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
        endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
        versionId: '1',
        watchToken: 'first-watch',
        status: 'final',
      }
      const made = madeOf([night])
      const foundChanged = made.map(({ observation }) =>
        storedFoundOf({ ...observation, ...changed })
      )
      const unsupported = planOfFound([], foundChanged)
      const none = { new: [], updated: [], orphaned: [], current: [] }
      const withdrawnIds = isWithdrawn ? madeIdsOf(made) : []
      expect({
        supported: idsOf(planOfFound(foundOf([night]), foundChanged)),
        unsupported: idsOf(unsupported),
        onceWithdrawn: idsOf(
          planOfFound(
            [],
            unsupported.orphaned.map((orphan) => storedFoundOf(DerivedObservation.withdraw(orphan)))
          )
        ),
      }).toEqual({
        supported: { ...none, updated: madeIdsOf(made) },
        unsupported: { ...none, orphaned: withdrawnIds },
        onceWithdrawn: { ...none, current: withdrawnIds },
      })
    }
  )

  it('should find a value whose sources are gone orphaned, and current once withdrawn', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const stored = madeOf(spans).map(({ observation }) => asStored(observation))
        const orphanedPlan = DerivationPlan.make(stored, [])
        const withdrawnPlan = DerivationPlan.make(
          stored.map((observation) => asStored({ ...observation, status: 'entered-in-error' })),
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
  it("should plan the same, whatever of another patient's a server answers with", () => {
    fc.assert(
      fc.property(spanFieldsArb, spanFieldsArb, (spans, othersSpans) => {
        const othersFoundSources = othersSpans.map((fields) =>
          storedSpanOf(fields, OTHER_PATIENT_ID)
        )
        const othersFoundStored = Derivation.run(
          SleepPerDay.derivation,
          Derivation.decodeSources(SleepPerDay.derivation, OTHER_PATIENT_ID, othersFoundSources)
            .decoded,
          Derivation.contextFor(OTHER_PATIENT_ID)
        ).map(({ observation }) => storedFoundOf(observation))
        const foundStored = madeOf(spans.filter((_, index) => index % 2 === 0)).map(
          ({ observation }) => storedFoundOf(observation)
        )
        expect(
          idsOf(
            planOfFound(
              [...othersFoundSources, ...foundOf(spans)],
              [...othersFoundStored, ...foundStored]
            )
          )
        ).toEqual(idsOf(planOfFound(foundOf(spans), foundStored)))
        expect(
          Derivation.decodeStored(
            SleepPerDay.derivation,
            PATIENT_ID,
            othersFoundStored
          ).leftOut.map(({ reason }) => reason)
        ).toEqual(othersFoundStored.map(() => `is not about Patient/${PATIENT_ID}`))
      }),
      { numRuns: RUNS }
    )
  })

  it('should split what a plan writes into parts of at most so many values, each written once, in order', () => {
    fc.assert(
      fc.property(spanFieldsArb, fc.integer({ min: 1, max: 12 }), (spans, valuesPerPart) => {
        const stored = madeOf(spans.filter((_, index) => index % 3 === 0)).map(({ observation }) =>
          asStored(observation)
        )
        const plan = DerivationPlan.make(
          stored,
          madeOf(spans.filter((_, index) => index % 2 === 0))
        )
        const writtenCount = plan.new.length + plan.updated.length + plan.orphaned.length
        const parts = DerivationPlan.chunksOf(plan, valuesPerPart)
        expect({
          ids: {
            new: parts.flatMap((part) => idsOf(part).new),
            updated: parts.flatMap((part) => idsOf(part).updated),
            orphaned: parts.flatMap((part) => idsOf(part).orphaned),
            current: parts.flatMap((part) => idsOf(part).current),
          },
          valuesInEach: parts.map(
            (part) => part.new.length + part.updated.length + part.orphaned.length
          ),
        }).toEqual({
          ids: { ...idsOf(plan), current: [] },
          valuesInEach: Array.from(
            { length: Math.ceil(writtenCount / valuesPerPart) },
            (_, index) => Math.min(valuesPerPart, writtenCount - index * valuesPerPart)
          ),
        })
      }),
      { numRuns: RUNS }
    )
  })
})
