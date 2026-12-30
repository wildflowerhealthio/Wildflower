import type { Derivation } from '@wildflowerhealthio/derivation-core'
import { StoredResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { unreadEntriesOf, unreadStoredAtCountOf, unreadStoredCountOf } from './unread-stored.ts'

/** A value left out of the stored read, of `patientId`, on `days` (none: on no day). */
const leftOutOn = (patientId: string, ...days: ReadonlyArray<string>): Derivation.LeftOut => ({
  resource: Schema.decodeUnknownSync(StoredResourceSchema)({
    resourceType: 'Observation',
    id: `${patientId}.${days.join('.') || 'no-day'}`,
    status: 'final',
    code: { text: 'A value' },
    subject: { reference: `Patient/${patientId}` },
  }),
  summary: 'could not be read',
  reason: 'could not be read',
})

/** A rule whose days of a resource are the dates in its id. */
const RULE = {
  daysOf: () => (resource: { readonly id: string }) =>
    resource.id
      .split('.')
      .slice(1)
      .filter((part) => part !== 'no-day'),
}

describe('unreadStoredCountOf', () => {
  it("should count every undecoded entry, and the patient's own left-out values on the days asked or on no day", () => {
    const stored = {
      decoded: [],
      undecodedEntryCount: 2,
      undecodedObservationIds: [],
      leftOut: [
        leftOutOn('p-1', '2026-12-02'),
        leftOutOn('p-1', '2026-12-03'),
        leftOutOn('p-1'),
        leftOutOn('p-2', '2026-12-02'),
      ],
    }

    expect({
      day2: unreadStoredCountOf(RULE, 'p-1', stored, Option.some(['2026-12-02'])),
      day4: unreadStoredCountOf(RULE, 'p-1', stored, Option.some(['2026-12-04'])),
      record: unreadStoredCountOf(RULE, 'p-1', stored, Option.none()),
      whole: unreadStoredCountOf(
        RULE,
        'p-1',
        { decoded: [], undecodedEntryCount: 0, undecodedObservationIds: [], leftOut: [] },
        Option.none()
      ),
    }).toEqual({ day2: 4, day4: 3, record: 5, whole: 0 })
  })
})

describe('unreadStoredAtCountOf', () => {
  it('should count the unread entries at one of the ids asked, of any patient, and every one that names no id', () => {
    const stored = {
      decoded: [],
      undecodedEntryCount: 3,
      undecodedObservationIds: ['night.2026-12-02', 'night.2026-12-03'],
      leftOut: [leftOutOn('p-1', '2026-12-02'), leftOutOn('p-2', '2026-12-02')],
    }

    expect({
      undecodedAtId: unreadStoredAtCountOf(stored, ['night.2026-12-02']),
      leftOutAtIds: unreadStoredAtCountOf(stored, ['p-1.2026-12-02', 'p-2.2026-12-02']),
      noneAtId: unreadStoredAtCountOf(stored, ['night.2026-12-04']),
      everyIdNamed: unreadStoredAtCountOf({ ...stored, undecodedEntryCount: 2 }, [
        'night.2026-12-04',
      ]),
    }).toEqual({ undecodedAtId: 2, leftOutAtIds: 3, noneAtId: 1, everyIdNamed: 0 })
  })
})

describe('unreadEntriesOf', () => {
  it('should say one entry and several alike', () => {
    expect([1, 3].map(unreadEntriesOf)).toEqual([
      '1 entry there could not be read',
      '3 entries there could not be read',
    ])
  })
})
