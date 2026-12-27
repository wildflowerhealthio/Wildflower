import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  literalReferenceOf,
  Provenance,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  Derivation,
  DerivationPlan,
  DerivationProvenance,
  DerivedObservation,
  Generation,
  RuleDevice,
  SleepPerDay,
} from '../index.ts'
import {
  PATIENT_ID,
  secondsAt,
  type SpanFields,
  sleepSpansOf,
  spanFieldsArb,
  foundOf,
  storedSpanOf,
} from '../sleep-spans.test-helpers.ts'

/** Each run posts transactions and reads every value back through the wire. */
const RUNS = numRunsFor({ base: 30 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

const ASKED: DerivationProvenance.Asked = {
  askedBy: Option.some(
    IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: PATIENT_ID })
  ),
  recorded: DateTime.unsafeMake('2026-12-26T13:02:00Z'),
}

const madeOf = (spans: ReadonlyArray<SpanFields>): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(spans)), CONTEXT)

const WireRecord = Schema.Record({ key: Schema.String, value: Schema.Unknown })
const wireRecordOf = Schema.decodeUnknownSync(WireRecord)

/** What a server holds: each resource's wire JSON by `Type/id`, at the version it gave it. */
type Store = ReadonlyMap<string, { readonly versionId: number; readonly wire: unknown }>

/** `store` once it has applied `transaction`'s PUTs, each a new version, as a server does. */
const applied = (store: Store, transaction: Generation.Transaction): Store =>
  transaction.entry.reduce((stored, { request, resource }) => {
    const url = request?.url ?? ''
    const versionId = (stored.get(url)?.versionId ?? 0) + 1
    const wire = wireRecordOf(JSON.parse(JSON.stringify(resource)))
    return new Map(stored).set(url, {
      versionId,
      wire: {
        ...wire,
        meta: {
          ...wireRecordOf(wire['meta'] ?? {}),
          versionId: String(versionId),
          lastUpdated: '2026-12-26T13:02:01Z',
        },
      },
    })
  }, store)

const decodeFound = Schema.decodeUnknownSync(StoredResourceSchema)

/** The derived Observations `store` holds, as a search for them answers. */
const storedObservationsOf = (store: Store): ReadonlyArray<DerivedObservation.Stored> =>
  Derivation.decodeStored(
    SleepPerDay.derivation,
    PATIENT_ID,
    [...store.entries()]
      .filter(([url]) => url.startsWith('Observation/'))
      .map(([, { wire }]) => decodeFound(wire))
  ).decoded

/** `store` after Generate for `made`. */
const generated = (store: Store, made: ReadonlyArray<DerivedObservation.Made>): Store =>
  Option.match(
    Generation.toTransaction(
      SleepPerDay.derivation,
      ASKED,
      DerivationPlan.make(storedObservationsOf(store), made)
    ),
    { onNone: () => store, onSome: (transaction) => applied(store, transaction) }
  )

/** Spans, and which of them are still there later. */
const spansAndKeptArb = spanFieldsArb.chain((spans) =>
  fc.tuple(
    fc.constant(spans),
    fc.array(fc.boolean(), { minLength: spans.length, maxLength: spans.length })
  )
)

const decodeProvenance = Schema.decodeUnknownSync(Provenance.Schema)

describe('Generation', () => {
  it('should leave the stored values current once generated, whatever was stored before', () => {
    fc.assert(
      fc.property(spansAndKeptArb, ([spans, kept]) => {
        const keptSpans = spans.filter((_, index) => kept[index])
        const before = generated(new Map(), madeOf(spans))
        const made = madeOf(keptSpans)
        const after = generated(before, made)
        const plan = DerivationPlan.make(storedObservationsOf(after), made)
        expect(Generation.countsOf(plan)).toEqual({ new: 0, updated: 0, orphaned: 0 })
        expect(
          plan.current
            .filter(({ made: madeNow }) => Option.isNone(madeNow))
            .map(({ stored }) => stored.status)
        ).toEqual(
          storedObservationsOf(before)
            .filter(({ id }) => !made.some(({ observation }) => observation.id === id))
            .map(() => 'entered-in-error')
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should never hold an Observation without the Provenance that targets it, the device first', () => {
    fc.assert(
      fc.property(spansAndKeptArb, ([spans, kept]) => {
        const keptSpans = spans.filter((_, index) => kept[index])
        const plan = DerivationPlan.make(
          storedObservationsOf(generated(new Map(), madeOf(spans))),
          madeOf(keptSpans)
        )
        Option.match(Generation.toTransaction(SleepPerDay.derivation, ASKED, plan), {
          onNone: () => expect(DerivationPlan.isCurrent(plan)).toBe(true),
          onSome: ({ type, entry }) => {
            const [device, ...writes] = entry
            const urls = writes.map(({ request }) => request?.url ?? '')
            const { new: created, updated, orphaned } = Generation.countsOf(plan)
            expect({
              type,
              device: device?.request?.url,
              methods: Arr.dedupe(entry.map(({ request }) => request?.method)),
              pairs: Arr.chunksOf(writes, 2).map(([observationEntry, provenanceEntry]) => [
                observationEntry.request?.url,
                decodeProvenance(provenanceEntry?.resource).target.map(
                  ({ reference }) => reference
                ),
              ]),
            }).toEqual({
              type: 'transaction',
              device: `Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
              methods: ['PUT'],
              pairs: Arr.chunksOf(urls, 2).map(([observationUrl]) => [
                observationUrl,
                [observationUrl],
              ]),
            })
            expect(urls.filter((url) => url.startsWith('Observation/')).length).toBe(
              created + updated + orphaned
            )
          },
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should write nothing when the plan is current', () => {
    expect(
      Generation.toTransaction(SleepPerDay.derivation, ASKED, DerivationPlan.make([], []))
    ).toEqual(Option.none())
  })

  it('should name each source at the version it was read, the device as assembler and who asked', () => {
    const night: SpanFields = {
      activity: 'sleeping',
      watchToken: 'first-watch',
      status: 'final',
      startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
      endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
      versionId: '4',
    }
    const [made] = madeOf([night])
    const source = storedSpanOf(night)
    const provenance = Option.map(Option.fromNullable(made), (nightSleep) =>
      DerivationProvenance.make(
        SleepPerDay.derivation,
        ASKED,
        DerivationProvenance.Write.Created({ made: nightSleep })
      )
    )
    expect(
      Option.map(provenance, ({ target, entity, agent, policy, activity, recorded }) => ({
        target: target.map(({ reference }) => reference),
        entity: entity.map(({ role, what }) => [role, what.reference]),
        agent: agent.map(({ type, who }) => [type?.coding[0]?.code, who.reference]),
        policy,
        activity: activity?.coding[0]?.code,
        recorded,
      }))
    ).toEqual(
      Option.some({
        target: [`Observation/${made?.observation.id}`],
        entity: [['derivation', `${literalReferenceOf(source)}/_history/4`]],
        agent: [
          ['assembler', `Device/${RuleDevice.idOf(SleepPerDay.derivation)}`],
          ['RESP', `Patient/${PATIENT_ID}`],
        ],
        policy: [`${SleepPerDay.derivation.canonical.href}|${SleepPerDay.derivation.version}`],
        activity: 'CREATE',
        recorded: ASKED.recorded,
      })
    )
  })

  it('should tell of a withdrawn value as nullified, from no source', () => {
    const [made] = madeOf([
      {
        activity: 'sleeping',
        startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
        endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
        versionId: '1',
        watchToken: 'first-watch',
        status: 'final',
      },
    ])
    expect(
      Option.map(Option.fromNullable(made), ({ observation }) => {
        const { activity, entity, target } = DerivationProvenance.make(
          SleepPerDay.derivation,
          ASKED,
          DerivationProvenance.Write.Withdrawn({
            withdrawn: DerivedObservation.withdraw(observation),
          })
        )
        return {
          activity: activity?.coding.map(({ system, code }) => [system?.href, code]),
          entity,
          target: target.map(({ reference }) => reference),
        }
      })
    ).toEqual(
      Option.map(Option.fromNullable(made), ({ observation }) => ({
        activity: [['http://terminology.hl7.org/CodeSystem/v3-DataOperation', 'NULLIFY']],
        entity: [],
        target: [`Observation/${observation.id}`],
      }))
    )
  })

  it('should store each rule version as its own device, the same one every time', () => {
    const nextVersion = { ...SleepPerDay.derivation, version: '2' }
    expect([
      RuleDevice.idOf(SleepPerDay.derivation) === RuleDevice.idOf({ ...SleepPerDay.derivation }),
      RuleDevice.idOf(SleepPerDay.derivation) === RuleDevice.idOf(nextVersion),
      RuleDevice.make(nextVersion),
    ]).toEqual([
      true,
      false,
      {
        resourceType: 'Device',
        id: RuleDevice.idOf(nextVersion),
        identifier: [{ system: 'urn:ietf:rfc:3986', value: SleepPerDay.derivation.canonical.href }],
        deviceName: [{ name: 'Sleep each day', type: 'user-friendly-name' }],
        version: [{ value: '2' }],
      },
    ])
  })
})
