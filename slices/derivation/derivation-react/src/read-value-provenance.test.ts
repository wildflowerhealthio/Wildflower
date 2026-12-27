import {
  Derivation,
  DerivationProvenance,
  DerivedObservation,
  RuleDevice,
  SleepPerDay,
} from '@wildflowerhealthio/derivation-core'
import { foundOf, PATIENT_ID, secondsAt } from '@wildflowerhealthio/derivation-core/test-helpers'
import {
  answerJson,
  answerStatus,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Effect, Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FakeFhirServer, fakeFhirServer } from './fake-fhir-server.test-helpers.ts'
import {
  readSavedBy,
  readValueProvenance,
  SavedBy,
  type SavedValueReadFailure,
} from './read-value-provenance.ts'

/** The night's sleep and restful sleep the rule makes of one night's span. */
const madeValues = (): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(
    SleepPerDay.derivation,
    Derivation.decodeSources(
      SleepPerDay.derivation,
      PATIENT_ID,
      foundOf([
        {
          activity: 'sleeping',
          startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
          endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
          versionId: '1',
          watchToken: 'first-watch',
          status: 'final',
        },
      ])
    ).decoded,
    Derivation.contextFor(PATIENT_ID)
  )

/** `made` saved on `server` with the Provenance Generate writes, its id holding `writtenFor`'s. */
const seedSaved = (
  server: FakeFhirServer,
  made: DerivedObservation.Made,
  writtenFor: DerivedObservation.Made = made
): void => {
  server.seed(Schema.encodeSync(Observation.Schema)(made.observation))
  server.seed({
    ...Schema.encodeSync(Provenance.Schema)(
      DerivationProvenance.make(
        SleepPerDay.derivation,
        { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-26T13:00:00Z') },
        DerivationProvenance.Write.Created({ made: writtenFor })
      )
    ),
    id: DerivationProvenance.idOf(SleepPerDay.derivation, made.observation.id),
  })
}

/** What the read says of `made`'s value: whether it found a Provenance, and what saved it. */
const readOf = async (
  server: FakeFhirServer,
  made: DerivedObservation.Made
): Promise<{ readonly hasProvenance: boolean; readonly savedBy: SavedBy }> => {
  const [provenance, savedBy] = await server.runtime.runSmart(
    Effect.all([
      readValueProvenance(SleepPerDay.derivation, made.observation),
      readSavedBy(made.observation.device),
    ])
  )
  return { hasProvenance: Option.isSome(provenance), savedBy }
}

describe('readValueProvenance', () => {
  it("should read the value's Provenance and the rule its device names", async () => {
    const server = fakeFhirServer()
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    seedSaved(server, nightsSleep)

    expect(await readOf(server, nightsSleep)).toEqual({
      hasProvenance: true,
      savedBy: SavedBy.Rule({ ruleDevice: RuleDevice.make(SleepPerDay.derivation) }),
    })
  })

  it('should say a Device that is no rule is not one, and still read the Provenance', async () => {
    const server = fakeFhirServer()
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    server.seed({
      resourceType: 'Device',
      id: RuleDevice.idOf(SleepPerDay.derivation),
      deviceName: [{ name: 'A bedside lamp', type: 'user-friendly-name' }],
    })
    seedSaved(server, nightsSleep)

    expect(await readOf(server, nightsSleep)).toEqual({
      hasProvenance: true,
      savedBy: SavedBy.NotARule({
        reference: `Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
      }),
    })
  })

  it('should find no Provenance that targets another value, and no Device the server lacks', async () => {
    const server = fakeFhirServer()
    const [nightsSleep, restfulSleep] = madeValues()
    if (nightsSleep === undefined || restfulSleep === undefined) {
      throw new Error('the night makes two values')
    }
    seedSaved(server, nightsSleep, restfulSleep)

    expect(await readOf(server, nightsSleep)).toEqual({
      hasProvenance: false,
      savedBy: SavedBy.NotOnServer({
        reference: `Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
      }),
    })
  })

  it('should say a value changed by hand to name no device names none', async () => {
    const server = fakeFhirServer()
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    const { device: _device, ...withoutDevice } = Schema.encodeSync(Observation.Schema)(
      nightsSleep.observation
    )
    const stored = Schema.decodeUnknownSync(DerivedObservation.StoredSchema)(
      Schema.decodeUnknownSync(Observation.Schema)(withoutDevice)
    )

    const savedBy = await server.runtime.runSmart(readSavedBy(stored.device))

    expect(savedBy).toEqual(SavedBy.Unnamed())
  })

  it('should take a 404 or a 410 as none there, and fail on any other error, the Provenance and the Device each', async () => {
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    const reference = `Device/${RuleDevice.idOf(SleepPerDay.derivation)}`
    const readOver = (
      status: number
    ): Promise<{
      readonly provenance: Either.Either<boolean, SavedValueReadFailure>
      readonly savedBy: Either.Either<SavedBy, unknown>
    }> => {
      const { runtime } = stubSmartRuntime({
        'Provenance/': answerStatus(status),
        'Device/': answerStatus(status),
      })
      return runtime.runSmart(
        Effect.all({
          provenance: Effect.either(
            Effect.map(
              readValueProvenance(SleepPerDay.derivation, nightsSleep.observation),
              Option.isSome
            )
          ),
          savedBy: Effect.either(readSavedBy(nightsSleep.observation.device)),
        })
      )
    }

    const [notFound, gone, failed] = await Promise.all([
      readOver(404),
      readOver(410),
      readOver(500),
    ])

    expect({
      notFound,
      gone,
      failed: {
        provenance: Either.isLeft(failed.provenance),
        savedBy: Either.isLeft(failed.savedBy),
      },
    }).toEqual({
      notFound: {
        provenance: Either.right(false),
        savedBy: Either.right(SavedBy.NotOnServer({ reference })),
      },
      gone: {
        provenance: Either.right(false),
        savedBy: Either.right(SavedBy.NotOnServer({ reference })),
      },
      failed: { provenance: true, savedBy: true },
    })
  })

  it('should land every shape of device in its one SavedBy, reading only a Device/<id>', async () => {
    const server = fakeFhirServer()
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const deviceId = RuleDevice.idOf(SleepPerDay.derivation)
    const referenceOf = (wire: unknown): IdentifierAndReference.ReferenceType =>
      Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)(wire)
    const shapes = {
      relative: referenceOf({ reference: `Device/${deviceId}` }),
      versioned: referenceOf({ reference: `Device/${deviceId}/_history/1` }),
      absolute: referenceOf({ reference: `https://elsewhere.example/fhir/Device/${deviceId}` }),
      uuid: referenceOf({ reference: 'urn:uuid:6f1c7a4e-1f2b-4c3d-8e9f-0a1b2c3d4e5f' }),
      contained: referenceOf({ reference: '#the-rule' }),
      anotherType: referenceOf({ reference: 'Practitioner/1' }),
      identifierOnly: referenceOf({
        identifier: { system: 'urn:ietf:rfc:3986', value: SleepPerDay.derivation.canonical.href },
      }),
      displayOnly: referenceOf({ display: 'Sleep each day 1' }),
      empty: referenceOf({}),
    }

    const savedBy = await server.runtime.runSmart(
      Effect.all({
        ...Object.fromEntries(
          Object.entries(shapes).map(([shape, device]) => [shape, readSavedBy(device)])
        ),
        none: readSavedBy(null),
      })
    )

    const rule = SavedBy.Rule({ ruleDevice: RuleDevice.make(SleepPerDay.derivation) })
    expect({ savedBy, reads: server.reads.map((url) => new URL(url).pathname) }).toEqual({
      savedBy: {
        relative: rule,
        versioned: rule,
        absolute: SavedBy.NoDeviceReference({ device: shapes.absolute }),
        uuid: SavedBy.NoDeviceReference({ device: shapes.uuid }),
        contained: SavedBy.NoDeviceReference({ device: shapes.contained }),
        anotherType: SavedBy.NoDeviceReference({ device: shapes.anotherType }),
        identifierOnly: SavedBy.NoDeviceReference({ device: shapes.identifierOnly }),
        displayOnly: SavedBy.NoDeviceReference({ device: shapes.displayOnly }),
        empty: SavedBy.Unnamed(),
        none: SavedBy.Unnamed(),
      },
      reads: [`/Device/${deviceId}`, `/Device/${deviceId}`],
    })
  })

  it('should fail the Device read when the answer is no Device', async () => {
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    const { runtime } = stubSmartRuntime({
      'Device/': answerJson({ resourceType: 'OperationOutcome', issue: [] }),
    })

    const read = await runtime.runSmart(Effect.either(readSavedBy(nightsSleep.observation.device)))

    expect(Either.isLeft(read)).toBe(true)
  })

  it("should take a Provenance whose target names any version of the value as the value's", async () => {
    const server = fakeFhirServer()
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    const saved = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-26T13:00:00Z') },
      DerivationProvenance.Write.Created({ made: nightsSleep })
    )
    server.seed(
      Schema.encodeSync(Provenance.Schema)({
        ...saved,
        target: [
          {
            ...IdentifierAndReference.emptyReference,
            reference: `Observation/${nightsSleep.observation.id}/_history/3`,
          },
        ],
      })
    )

    const provenance = await server.runtime.runSmart(
      readValueProvenance(SleepPerDay.derivation, nightsSleep.observation)
    )

    expect(Option.map(provenance, ({ id }) => id)).toEqual(Option.some(saved.id))
  })

  it("should take a target under the server's own base as the value's, and refuse another server's, another type and a longer id", async () => {
    const [nightsSleep] = madeValues()
    if (nightsSleep === undefined) throw new Error('the night makes a value')
    const saved = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-26T13:00:00Z') },
      DerivationProvenance.Write.Created({ made: nightsSleep })
    )
    const { id } = nightsSleep.observation
    const foundWithTarget = async (reference: string): Promise<boolean> => {
      const server = fakeFhirServer()
      server.seed(
        Schema.encodeSync(Provenance.Schema)({
          ...saved,
          target: [{ ...IdentifierAndReference.emptyReference, reference }],
        })
      )
      return Option.isSome(
        await server.runtime.runSmart(
          readValueProvenance(SleepPerDay.derivation, nightsSleep.observation)
        )
      )
    }

    const found = await Promise.all(
      [
        `https://fhir.example/Observation/${id}`,
        `https://elsewhere.example/Observation/${id}`,
        `Device/${id}`,
        `Observation/${id}-and-more`,
      ].map(foundWithTarget)
    )

    expect(found).toEqual([true, false, false, false])
  })

  it("should read a device given as a URL under the server's own base, and not another server's", async () => {
    const server = fakeFhirServer()
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const deviceId = RuleDevice.idOf(SleepPerDay.derivation)
    const [underBase, elsewhere] = [
      `https://fhir.example/Device/${deviceId}`,
      `https://elsewhere.example/Device/${deviceId}`,
    ].map((reference) =>
      Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)({ reference })
    )
    if (underBase === undefined || elsewhere === undefined) throw new Error('two references')

    const savedBy = await server.runtime.runSmart(
      Effect.all([readSavedBy(underBase), readSavedBy(elsewhere)])
    )

    expect(savedBy).toEqual([
      SavedBy.Rule({ ruleDevice: RuleDevice.make(SleepPerDay.derivation) }),
      SavedBy.NoDeviceReference({ device: elsewhere }),
    ])
  })
})
