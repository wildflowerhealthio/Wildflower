import { type BatchEntryOutcome, NO_RESPONSE_STATUS } from '@wildflowerhealthio/fhir-r4/clients'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as WriteFailure from './write-failure.ts'

/** Covers reading a sent transaction's outcomes as why it did not end in an import. */

/** The outcome of the entry for `Patient/p-1` under `status`. */
const outcomeOf = (status: string, ok: boolean): BatchEntryOutcome => ({
  target: { label: 'Patient/p-1', id: 'p-1' },
  status,
  ok,
  issues: [],
})

describe('WriteFailure.fromOutcomes', () => {
  it('should say nothing failed when every entry is ok, Refused when the server refused, and Unanswered when any entry got no readable answer', () => {
    // Arrange
    const refused = outcomeOf('400 Bad Request', false)

    // Act
    const failures = [
      WriteFailure.fromOutcomes([outcomeOf('200 OK', true), outcomeOf('201 Created', true)]),
      WriteFailure.fromOutcomes([refused]),
      WriteFailure.fromOutcomes([refused, outcomeOf(NO_RESPONSE_STATUS, false)]),
    ]

    // Assert
    expect(failures).toEqual([
      Option.none(),
      Option.some({ _tag: 'Refused', outcomes: [refused] }),
      Option.some(WriteFailure.Unanswered()),
    ])
  })
})
