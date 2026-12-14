import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * Covers what can be asked of a value of one record without holding its
 * record key.
 */

const binary = detached({ resourceType: 'Binary', contentType: 'text/plain' })
const binaryUrl = new URL('https://fhir.example/r4/Binary/report-1')

describe('RecordKeyed.isKeyedByIdentifier', () => {
  it('should tell a key by identifier from one by source URL and one by an importer-assigned key', () => {
    // Arrange / Act
    const keyedByIdentifier = [
      RecordKey.make({
        resource: detached(tyraWire('tyra')),
        sourceUrl: Option.none(),
        importerAssignedKey: 'a.har/tyra',
      }),
      RecordKey.make({
        resource: binary,
        sourceUrl: Option.some(binaryUrl),
        importerAssignedKey: 'a.har/b',
      }),
      RecordKey.make({
        resource: binary,
        sourceUrl: Option.none(),
        importerAssignedKey: 'a.har/binary',
      }),
    ].map(RecordKeyed.isKeyedByIdentifier)

    // Assert
    expect(keyedByIdentifier).toEqual([true, false, false])
  })
})
