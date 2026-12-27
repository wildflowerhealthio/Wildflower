import {
  Derivation,
  DerivationProvenance,
  DerivedObservation,
  RuleDevice,
  SleepPerDay,
} from '@wildflowerhealthio/derivation-core'
import { foundOf, PATIENT_ID, secondsAt } from '@wildflowerhealthio/derivation-core/test-helpers'
import {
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
  type ValueProvenanceReadFailure,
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
      readonly provenance: Either.Either<boolean, ValueProvenanceReadFailure>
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

  it('should read no Device for a device given only as an absolute URL, an identifier or a display, and say what it does say', async () => {
    const server = fakeFhirServer()
    const devices = [
      {
        reference: `https://elsewhere.example/fhir/Device/${RuleDevice.idOf(SleepPerDay.derivation)}`,
      },
      { identifier: { system: 'urn:ietf:rfc:3986', value: SleepPerDay.derivation.canonical.href } },
      { display: 'Sleep each day 1' },
    ].map((wire) => Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)(wire))

    const savedBys = await server.runtime.runSmart(Effect.forEach(devices, readSavedBy))

    expect({ savedBys, reads: server.reads }).toEqual({
      savedBys: devices.map((device) => SavedBy.NoDeviceReference({ device })),
      reads: [],
    })
  })
})
