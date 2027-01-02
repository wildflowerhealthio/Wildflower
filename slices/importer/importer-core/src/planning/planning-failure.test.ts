import { NextLinkWithoutCursor } from '@wildflowerhealthio/fhir-r4/clients'
import { Cause, FiberId } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { StoredRecordUnreadable } from './plan-batch/find-on-server/stored-record-unreadable.ts'
import * as PlanningFailure from './planning-failure.ts'

/**
 * Covers why a run of the Planning machine failed, read from its cause:
 * a read's (`ofReadFilesCause`) and a plan's (`ofPlanBatchCause`).
 */

/** A run that outlasted its time limit, as `Effect.timeout` fails it. */
const TIMED_OUT = Cause.fail(new Cause.TimeoutException())

/** A finder that failed naming a stored record the client cannot read. */
const UNREADABLE = Cause.fail(new StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }))

/** A search whose next page the client can't ask for, as SmartHealthIT names it. */
const OUT_OF_REACH = Cause.fail(new NextLinkWithoutCursor({ url: '/Patient?_getpages=1' }))

/** Runs that failed for no reason the failure names: a failure, a defect and an interruption. */
const UNNAMED_CAUSES = [
  Cause.fail(new Error('the search was refused')),
  Cause.die(new Error('the file vanished')),
  Cause.interrupt(FiberId.none),
]

describe('PlanningFailure.ofReadFilesCause', () => {
  it('should say a read timed out when it outlasted its time limit, and was not read for any other cause', () => {
    // Act
    const failures = [TIMED_OUT, UNREADABLE, ...UNNAMED_CAUSES].map(
      PlanningFailure.ofReadFilesCause
    )

    // Assert
    expect(failures).toEqual([
      PlanningFailure.ReadingTimedOut(),
      PlanningFailure.FilesNotRead(),
      PlanningFailure.FilesNotRead(),
      PlanningFailure.FilesNotRead(),
      PlanningFailure.FilesNotRead(),
    ])
  })
})

describe('PlanningFailure.ofPlanBatchCause', () => {
  it('should say a plan timed out when it outlasted its time limit, name a stored record a finder could not read, say a search had matches out of reach, and say matching failed for any other cause', () => {
    // Act
    const failures = [TIMED_OUT, UNREADABLE, OUT_OF_REACH, ...UNNAMED_CAUSES].map(
      PlanningFailure.ofPlanBatchCause
    )

    // Assert
    expect(failures).toEqual([
      PlanningFailure.MatchingTimedOut(),
      PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
      PlanningFailure.MatchesOutOfReach(),
      PlanningFailure.MatchingFailed(),
      PlanningFailure.MatchingFailed(),
      PlanningFailure.MatchingFailed(),
    ])
  })
})
