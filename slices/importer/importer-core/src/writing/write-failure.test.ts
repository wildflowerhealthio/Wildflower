import type { EntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as WriteFailure from './write-failure.ts'

/** Covers reading a sent transaction's outcomes as why it did not end in an import. */

/** The outcome of the entry for `Patient/p-1` under `status`. */
const outcomeOf = (status: string, ok: boolean): EntryOutcome.Type => ({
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
      WriteFailure.fromOutcomes([refused, outcomeOf(HttpStatus.NO_RESPONSE_STATUS, false)]),
    ]

    // Assert
    expect(failures).toEqual([
      Option.none(),
      Option.some({ _tag: 'Refused', outcomes: [refused] }),
      Option.some(WriteFailure.Unanswered()),
    ])
  })

  it('should say NotSent when the transaction was never sent', () => {
    // Act
    const failure = WriteFailure.fromOutcomes([
      outcomeOf(HttpStatus.NOT_SENT_STATUS, false),
      outcomeOf(HttpStatus.NOT_SENT_STATUS, false),
    ])

    // Assert
    expect(failure).toEqual(Option.some(WriteFailure.NotSent()))
  })

  it.each(['500 Internal Server Error', '502 Bad Gateway', '504 Gateway Timeout'])(
    'should say Unanswered, not Refused, for a %s, which does not say whether the transaction was written',
    (status) => {
      // Act
      const failure = WriteFailure.fromOutcomes([outcomeOf(status, false)])

      // Assert
      expect(failure).toEqual(Option.some(WriteFailure.Unanswered()))
    }
  )

  it.each(['401 Unauthorized', '409 Conflict', '422 Unprocessable Entity'])(
    'should say Refused for a %s, which refuses the transaction as sent',
    (status) => {
      // Arrange
      const refused = outcomeOf(status, false)

      // Act
      const failure = WriteFailure.fromOutcomes([refused])

      // Assert
      expect(failure).toEqual(Option.some({ _tag: 'Refused', outcomes: [refused] }))
    }
  )
})
