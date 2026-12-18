import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as BundleEntryStatus from '../bundle-entry-status.ts'
import * as EntryOutcome from './entry-outcome.ts'

describe('groupByStatus', () => {
  const outcome = (id: string, status: string, ok: boolean): EntryOutcome.Type => ({
    target: { label: 'Observation', id },
    status,
    ok,
    issues: [],
  })

  it('groups outcomes by status, failures first, then by ascending code, the sentinel last in its band', () => {
    const outcomes = [
      outcome('a', '200 OK', true),
      outcome('b', BundleEntryStatus.NO_RESPONSE_STATUS, false),
      outcome('c', '422 Unprocessable Entity', false),
      outcome('d', '201 Created', true),
      outcome('e', '200 OK', true),
      outcome('f', '404 Not Found', false),
    ]

    const groups = EntryOutcome.groupByStatus(outcomes)

    expect(groups.map((group) => [group.status, group.ok])).toEqual([
      ['404 Not Found', false],
      ['422 Unprocessable Entity', false],
      [BundleEntryStatus.NO_RESPONSE_STATUS, false],
      ['200 OK', true],
      ['201 Created', true],
    ])
    expect(groups[3]?.outcomes.map((one) => one.target.id)).toEqual(['a', 'e'])
  })

  it('keeps every outcome exactly once', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.string(),
            status: fc.constantFrom(
              '200 OK',
              '201 Created',
              '404 Not Found',
              BundleEntryStatus.NO_RESPONSE_STATUS
            ),
          })
        ),
        (rows) => {
          const outcomes = rows.map(({ id, status }) => outcome(id, status, status.startsWith('2')))
          const grouped = EntryOutcome.groupByStatus(outcomes).flatMap((group) => group.outcomes)
          expect(asMultiset(grouped)).toEqual(asMultiset(outcomes))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

/** `outcomes` as a sorted list of their JSON, to compare as multisets. */
const asMultiset = (outcomes: readonly EntryOutcome.Type[]): readonly string[] =>
  outcomes.map((outcome) => JSON.stringify(outcome)).toSorted()
