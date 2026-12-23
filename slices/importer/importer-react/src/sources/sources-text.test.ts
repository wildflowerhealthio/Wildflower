import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import { describe, expect, it } from 'vite-plus/test'

import { readFailedMessage } from './sources-text.ts'

/** Covers the words Choose files says when the batch it sent was not planned. */

describe('readFailedMessage', () => {
  it('says why the files were not planned: not read, not read in time on this device, not matched, the server not answering in time, more matches than this app can read, or a stored record this app cannot read', () => {
    expect(
      [
        PlanningFailure.FilesNotRead(),
        PlanningFailure.ReadingTimedOut(),
        PlanningFailure.MatchingFailed(),
        PlanningFailure.MatchingTimedOut(),
        PlanningFailure.MatchesOutOfReach(),
        PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
      ].map(readFailedMessage)
    ).toEqual([
      'These files could not be read. Nothing was imported.',
      'These files took too long to read on this device. Nothing was imported.',
      "These files' records could not be matched against the server. Nothing was imported.",
      "The server did not answer in time, so these files' records could not be matched against it. Nothing was imported.",
      "The server found more records than this app can read from it, so these files' records could not be matched against it. Nothing was imported. Continuing again with the same files will fail the same way.",
      "The server holds a record this app cannot read, Patient/ann, so these files' records could not be matched against it. Nothing was imported. Correct that record on the server, then continue again.",
    ])
  })
})
