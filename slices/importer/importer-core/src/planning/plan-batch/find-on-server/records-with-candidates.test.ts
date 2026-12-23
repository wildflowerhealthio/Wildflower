import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { IncomingRecord } from '../../../domain/index.ts'
import { tyraA } from '../../../testing/import-plan.test-helpers.ts'
import { groupFileSetRecords } from '../group-file-set-records.ts'
import * as RecordsWithCandidates from './records-with-candidates.ts'

/** Covers records with candidates for a whole import: nothing found for any of them. */

describe('RecordsWithCandidates.nothingFound', () => {
  it('should give every record nothing found, one each in its order', () => {
    // Arrange
    const records = groupFileSetRecords([tyraA]).records
    const [tyraRecord] = records
    if (tyraRecord === undefined) throw new Error('Tyra makes a record')

    // Act
    const withCandidates = RecordsWithCandidates.nothingFound(records)

    // Assert
    expect(withCandidates).toEqual([
      {
        record: tyraRecord,
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.none(),
        idIfSavedAsNew: IncomingRecord.provisionalIdOf(tyraRecord).id,
        identityMatchesOfAnotherPatient: [],
      },
    ])
  })
})
