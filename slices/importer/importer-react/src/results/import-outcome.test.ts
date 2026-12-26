import { type BatchEntryOutcome, NO_RESPONSE_STATUS } from '@wildflowerhealthio/fhir-r4/clients'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it, test } from 'vite-plus/test'

import {
  allResults,
  type BatchOutcome,
  type FileImportResult,
  groupResultsByStatus,
  importOutcome,
  isPartialBatch,
  isPartialOutcome,
  type ResourceResult,
  summarizeBatch,
  wentUnanswered,
  writtenCount,
} from './import-outcome.ts'

/**
 * The pure fold from a file's per-entry write outcomes to its tally, plus the
 * batch-wide grouping the results view reads. The `collectImportSummary`
 * semantics hold: **any** non-2xx makes the import partial, `written` is exactly
 * the count of accepted entries, and every result is tagged with its unit's
 * title so the batch-wide view can group by status while still naming rows.
 * The batch's linked records count as resources, never as files.
 */

describe('importOutcome', () => {
  test('property: written = accepted entries, and any failure ⇒ partial', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 30 }),
        fc.nat({ max: 30 }),
        fc.string({ minLength: 1 }),
        (okCount, failCount, title) => {
          const entries = entriesOf(okCount, failCount)
          const outcome = importOutcome(okCount + failCount, title, entries)

          expect(outcome.attempted).toBe(okCount + failCount)
          expect(writtenCount(outcome)).toBe(okCount)
          expect(isPartialOutcome(outcome)).toBe(failCount > 0)
          // Every result is tagged with its unit's title for the batch view.
          expect(outcome.results.every((result) => result.title === title)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('is complete when every entry is 2xx, partial with any non-2xx', () => {
    expect(isPartialOutcome(importOutcome(2, 'a.har', entriesOf(2, 0)))).toBe(false)
    expect(isPartialOutcome(importOutcome(2, 'a.har', entriesOf(1, 1)))).toBe(true)
  })
})

describe('summarizeBatch and isPartialBatch', () => {
  it('sums written, attempted, and excluded, and counts imported against total files', () => {
    const batch = batchOf([
      imported('a', 3, 0, 2),
      imported('b', 1, 1, 0),
      { _tag: 'skipped', id: 'd', title: 'd.har', reason: 'nothing' },
    ])
    const summary = summarizeBatch(batch)
    expect(summary.written).toBe(4) // 3 + 1
    expect(summary.attempted).toBe(5) // 3 + 2
    expect(summary.excluded).toBe(2)
    expect(summary.importedFiles).toBe(2)
    expect(summary.totalFiles).toBe(3)
  })

  it('counts a linked record as a resource, not a file', () => {
    const batch = batchOf([imported('a', 2, 0)], linkedResults(1, 1))
    const summary = summarizeBatch(batch)
    expect(summary.written).toBe(3) // 2 + 1
    expect(summary.attempted).toBe(4) // 2 + 2
    expect(summary.importedFiles).toBe(1)
    expect(summary.totalFiles).toBe(1)
  })

  it('is partial when any resource failed to write, complete otherwise', () => {
    expect(isPartialBatch(batchOf([imported('a', 3, 0)]))).toBe(false)
    // A skipped file alone is not a failure — an empty review is ordinary data.
    expect(
      isPartialBatch(
        batchOf([
          imported('a', 3, 0),
          { _tag: 'skipped', id: 'b', title: 'b.har', reason: 'nothing' },
        ])
      )
    ).toBe(false)
    // A rejected resource (the source-file archive counts, since it writes in
    // the same transaction) makes the whole batch partial.
    expect(isPartialBatch(batchOf([imported('a', 2, 1)]))).toBe(true)
    // So does a rejected linked record.
    expect(isPartialBatch(batchOf([imported('a', 2, 0)], linkedResults(0, 1)))).toBe(true)
  })
})

describe('wentUnanswered', () => {
  it.each([
    ['400 Bad Request', false],
    ['403 Forbidden', false],
    ['500 Internal Server Error', true],
    ['504 Gateway Timeout', true],
    [NO_RESPONSE_STATUS, true],
  ])('reads a transaction every entry of which failed with %s as unanswered: %s', (status, is) => {
    expect(wentUnanswered(batchOf([fileWith('a', [outcome('Patient/p1', status, false)])]))).toBe(
      is
    )
  })

  it('reads a transaction that landed as answered', () => {
    expect(wentUnanswered(batchOf([imported('a', 2, 0)], linkedResults(1, 0)))).toBe(false)
  })
})

describe('groupResultsByStatus', () => {
  it('groups across the whole batch and sorts failures first, then by ascending code', () => {
    const batch = batchOf([
      fileWith('a', [
        outcome('Patient/p1', '201 Created', true),
        outcome('Observation/o1', '404 Not Found', false),
      ]),
      fileWith('b', [
        outcome('Patient/p2', '200 OK', true),
        outcome('Observation/o2', '422 Unprocessable Entity', false),
        outcome('Observation/o3', '404 Not Found', false),
      ]),
    ])

    const groups = groupResultsByStatus(batch)

    // Failures first (404 before 422), then successes (200 before 201).
    expect(groups.map((group) => group.status)).toEqual([
      '404 Not Found',
      '422 Unprocessable Entity',
      '200 OK',
      '201 Created',
    ])
    // The 404 group collects that status from every file, in encounter order.
    expect(groups[0]?.results.map((result) => result.target.id)).toEqual(['o1', 'o3'])
    expect(groups[0]?.ok).toBe(false)
  })

  it('flattens the linked records and the imported files, skipping skipped files', () => {
    const batch = batchOf(
      [
        fileWith('a', [outcome('Patient/p1', '201 Created', true)]),
        { _tag: 'skipped', id: 'c', title: 'c.har', reason: 'nothing' },
      ],
      linkedResults(1, 0)
    )
    expect(allResults(batch).map((result) => result.title)).toEqual(['Linked records', 'a.har'])
    expect(groupResultsByStatus(batch).map((group) => group.status)).toEqual(['201 Created'])
  })
})

// Helpers

/** A batch outcome of `files` and the `linked` records' results (none by default). */
const batchOf = (
  files: readonly FileImportResult[],
  linked: readonly ResourceResult[] = []
): BatchOutcome => ({ files, linked })

/** `okCount` accepted linked records then `failCount` rejected ones, titled as the linked group. */
const linkedResults = (okCount: number, failCount: number): readonly ResourceResult[] =>
  entriesOf(okCount, failCount).map((entry) => ({ ...entry, title: 'Linked records' }))

/** `okCount` accepted entries then `failCount` rejected ones, shaped like the sink's records. */
const entriesOf = (okCount: number, failCount: number): readonly BatchEntryOutcome[] => [
  ...Array.from({ length: okCount }, (_, index): BatchEntryOutcome => ({
    target: { label: 'Observation', id: `ok-${index}` },
    status: '201 Created',
    ok: true,
    issues: [],
  })),
  ...Array.from({ length: failCount }, (_, index): BatchEntryOutcome => ({
    target: { label: 'Observation', id: `bad-${index}` },
    status: '422 Unprocessable Entity',
    ok: false,
    issues: [{ severity: 'error', code: 'invariant', text: `entry ${index} rejected` }],
  })),
]

/** One `BatchEntryOutcome` for `Type/id` with the given status. */
const outcome = (typeId: string, status: string, ok: boolean): BatchEntryOutcome => {
  const [label = 'Observation', id = typeId] = typeId.split('/')
  return { target: { label, id }, status, ok, issues: [] }
}

/** An `imported` file result writing `okCount` accepted and `failCount` rejected resources. */
const imported = (
  id: string,
  okCount: number,
  failCount: number,
  excluded = 0
): FileImportResult => ({
  _tag: 'imported',
  id,
  title: `${id}.har`,
  outcome: importOutcome(okCount + failCount, `${id}.har`, entriesOf(okCount, failCount), excluded),
})

/** An `imported` file result carrying the given explicit per-entry outcomes. */
const fileWith = (id: string, entries: readonly BatchEntryOutcome[]): FileImportResult => ({
  _tag: 'imported',
  id,
  title: `${id}.har`,
  outcome: importOutcome(entries.length, `${id}.har`, entries),
})
