import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type * as Identity from '@wildflowerhealthio/fhir-r4/identity'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import { Option } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import * as ProvisionalId from './provisional-id.ts'

/**
 * Covers one record's provisional id: where it is written, under the id its
 * source record id derives or one minted for it, and the literal reference
 * that makes.
 */

// Count every derivation, so a test can pin that a record's id is derived
// once, when its provisional id is made.
vi.mock('@wildflowerhealthio/fhir-r4/identity', async (importOriginal) => {
  const identity = await importOriginal<typeof Identity>()
  return { ...identity, localResourceId: vi.fn(identity.localResourceId) }
})

beforeEach(() => {
  vi.mocked(localResourceId).mockClear()
})

const SOURCE_RECORD_ID: IdentifierAndReference.QualifiedIdentifierType = {
  ...IdentifierAndReference.makeIdentifier(new URL('https://portal.example/patient-id'), 'pat-7'),
  system: new URL('https://portal.example/patient-id'),
  value: 'pat-7',
}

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
  throw new Error('minted an id for a record with a source record id')
}

describe('ProvisionalId.make', () => {
  it('gives a record with a source record id the id it derives, derived once', () => {
    const provisionalId = ProvisionalId.make('Patient', Option.some(SOURCE_RECORD_ID), unusedMinter)

    expect(vi.mocked(localResourceId).mock.calls).toEqual([
      [SOURCE_RECORD_ID.system.href, 'Patient', 'pat-7'],
    ])
    expect(provisionalId).toEqual(
      ProvisionalId.Derived({
        id: localResourceId(SOURCE_RECORD_ID.system.href, 'Patient', 'pat-7'),
      })
    )
  })

  it('gives each record with no source record id an id mintId mints, one per record, in entry order', () => {
    const mintId = countingMinter()
    expect([
      ProvisionalId.make('Binary', Option.none(), mintId),
      ProvisionalId.make('Patient', Option.none(), mintId),
    ]).toEqual([ProvisionalId.Minted({ id: 'minted-1' }), ProvisionalId.Minted({ id: 'minted-2' })])
  })
})

describe('ProvisionalId.literalReference', () => {
  it('is the type and id the record is written under, derived or minted', () => {
    expect([
      ProvisionalId.literalReference(
        'Patient',
        ProvisionalId.make('Patient', Option.some(SOURCE_RECORD_ID), unusedMinter)
      ),
      ProvisionalId.literalReference(
        'Binary',
        ProvisionalId.make('Binary', Option.none(), () => 'minted-1')
      ),
    ]).toEqual([
      `Patient/${localResourceId(SOURCE_RECORD_ID.system.href, 'Patient', 'pat-7')}`,
      'Binary/minted-1',
    ])
  })
})
