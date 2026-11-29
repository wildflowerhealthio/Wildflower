import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type * as Identity from '@wildflowerhealthio/fhir-r4/identity'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import { Binary, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect, Option } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import * as ProvisionalId from './provisional-id.ts'

/**
 * Covers one record's provisional id: where it is written, under the id its key
 * derives or one minted for it, and the literal reference that makes.
 */

// Count every derivation, so a test can pin that a keyed record's id is
// derived once, when its provisional id is made.
vi.mock('@wildflowerhealthio/fhir-r4/identity', async (importOriginal) => {
  const identity = await importOriginal<typeof Identity>()
  return { ...identity, localResourceId: vi.fn(identity.localResourceId) }
})

beforeEach(() => {
  vi.mocked(localResourceId).mockClear()
})

const decodePatient = DetachedResource.decodeUnknown(Patient.Schema)
const decodeBinary = DetachedResource.decodeUnknown(Binary.Schema)

const KEY = { system: 'https://portal.example/patient-id', value: 'pat-7' }

/** A detached Patient whose identifiers are `identifiers`, the first its key when qualified. */
const patientIdentifiedBy = (
  ...identifiers: readonly (typeof IdentifierAndReference.IdentifierSchema.Encoded)[]
): DetachedResource.Type =>
  Effect.runSync(decodePatient({ resourceType: 'Patient', identifier: identifiers }))

/** A detached Patient keyed by `key`. */
const patientKeyedBy = (key: DetachedResource.Key): DetachedResource.Type =>
  patientIdentifiedBy(DetachedResource.keyIdentifierWire(key))

/** A detached Binary: keyless, as every Binary is. */
const binary = (): DetachedResource.Type =>
  Effect.runSync(decodeBinary({ resourceType: 'Binary', contentType: 'text/plain' }))

/** A minter that counts: `minted-1`, `minted-2`, …. */
const countingMinter = (): (() => string) => {
  let minted = 0
  return () => {
    minted += 1
    return `minted-${minted}`
  }
}

/** A minter for a record that must not mint: it fails the test. */
const unusedMinter = (): string => {
  throw new Error('minted an id for a keyed record')
}

describe('ProvisionalId.make', () => {
  it('gives a keyed record the id its key derives, derived once, with its key', () => {
    const patient = patientKeyedBy(KEY)
    const provisionalId = ProvisionalId.make(patient, unusedMinter)

    expect(vi.mocked(localResourceId).mock.calls).toEqual([[KEY.system, 'Patient', KEY.value]])
    expect(provisionalId).toEqual(
      ProvisionalId.Derived({
        resourceType: 'Patient',
        id: localResourceId(KEY.system, 'Patient', KEY.value),
        identifier: [Option.getOrThrow(DetachedResource.keyIdentifierOf(patient))],
      })
    )
  })

  // Only `identifier[0]` keys a record: a qualified identifier behind an
  // unqualified first one names nothing.
  it('gives each keyless record an id mintId mints, one per record, in entry order', () => {
    const mintId = countingMinter()
    const provisionalIds = [
      binary(),
      patientKeyedBy(KEY),
      patientIdentifiedBy({ value: 'unqualified' }, DetachedResource.keyIdentifierWire(KEY)),
    ].map((resource) => ProvisionalId.make(resource, mintId))

    expect([provisionalIds[0], provisionalIds[2]]).toEqual([
      ProvisionalId.Minted({ resourceType: 'Binary', id: 'minted-1' }),
      ProvisionalId.Minted({ resourceType: 'Patient', id: 'minted-2' }),
    ])
    expect(provisionalIds[1]?._tag).toBe('Derived')
  })
})

describe('ProvisionalId.literalReference', () => {
  it('is the type and id the record is written under, derived or minted', () => {
    expect([
      ProvisionalId.literalReference(ProvisionalId.make(patientKeyedBy(KEY), unusedMinter)),
      ProvisionalId.literalReference(ProvisionalId.make(binary(), () => 'minted-1')),
    ]).toEqual([DetachedResource.storedReferenceOf('Patient', KEY), 'Binary/minted-1'])
  })
})
