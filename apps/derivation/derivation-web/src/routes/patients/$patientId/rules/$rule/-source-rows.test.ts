import {
  foundOf,
  secondsAt,
  type SpanFields,
} from '@wildflowerhealthio/derivation-core/test-helpers'
import { decodeFhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { SourcesFound } from '../../-left-out.ts'
import { type SourceRow, sourceRowsOf as sourceRowsOnServerOf } from './-source-rows.ts'
import { versionNowTextOf, versionWhenSavedTextOf } from './-source-standing-words.ts'

const FHIR_BASE_URL = decodeFhirBaseUrl('https://fhir.example/r4')

const sourceRowsOf = sourceRowsOnServerOf(FHIR_BASE_URL)

const spanAt = (
  start: string,
  end: string,
  versionId: string,
  fields: Partial<SpanFields> = {}
): SpanFields => ({
  activity: 'sleeping',
  startSeconds: secondsAt(start),
  endSeconds: secondsAt(end),
  versionId,
  watchToken: 'first-watch',
  status: 'final',
  ...fields,
})

/** What the searches found when the rule read all of `read` and nothing else. */
const allRead = (read: ReadonlyArray<FhirResourceWithId>): SourcesFound => ({
  read,
  unreadable: [],
  found: read,
})

/** Each row as the table words it: its reference, its version now, and when saved. */
const wordsOf = (
  rows: ReadonlyArray<SourceRow>
): ReadonlyArray<readonly [string, string, string]> =>
  rows.map((row) => [row.reference, versionNowTextOf(row, true), versionWhenSavedTextOf(row)])

const named = (fields: unknown): IdentifierAndReference.ReferenceType =>
  Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)(fields)

describe('sourceRowsOf', () => {
  it('should pair each source now with its version when saved, and keep the saved ones that count no more', () => {
    const [kept, added, dropped] = foundOf([
      spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T03:00:00-05:00', '2'),
      spanAt('2026-12-26T03:20:00-05:00', '2026-12-26T07:00:00-05:00', '1'),
      spanAt('2026-12-26T14:00:00-05:00', '2026-12-26T14:20:00-05:00', '1'),
    ])
    if (kept === undefined || added === undefined || dropped === undefined) {
      throw new Error('three spans are found')
    }
    const missing = 'Observation/not-among-what-was-found'

    const rows = sourceRowsOf(
      [kept, added],
      Option.some([
        `${literalReferenceOf(kept)}/_history/1`,
        `${literalReferenceOf(dropped)}/_history/1`,
        missing,
      ]),
      [],
      allRead([kept, added, dropped])
    )

    expect(wordsOf(rows)).toEqual([
      [literalReferenceOf(kept), '2', '1'],
      [literalReferenceOf(added), '1', 'counts now, not when saved'],
      [literalReferenceOf(dropped), '1, counts no more', '1'],
      [missing, "not among what the rule's searches found", 'not given'],
    ])
  })

  it('should say a source still on the server is retracted, unreadable or no longer read, not missing', () => {
    const [kept, retracted, walk, unreadable, unnamedButRead] = foundOf([
      spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T03:00:00-05:00', '1'),
      spanAt('2026-12-26T03:20:00-05:00', '2026-12-26T07:00:00-05:00', '3', {
        status: 'entered-in-error',
      }),
      spanAt('2026-12-26T09:00:00-05:00', '2026-12-26T09:30:00-05:00', '2', { activity: 'walk' }),
      spanAt('2026-12-26T10:00:00-05:00', '2026-12-26T10:30:00-05:00', '4'),
      spanAt('2026-12-26T14:00:00-05:00', '2026-12-26T14:20:00-05:00', '1'),
    ])
    if (
      kept === undefined ||
      retracted === undefined ||
      walk === undefined ||
      unreadable === undefined ||
      unnamedButRead === undefined
    ) {
      throw new Error('five spans are found')
    }

    const rows = sourceRowsOf(
      [kept],
      Option.some([kept, retracted, walk, unreadable].map(literalReferenceOf)),
      [named({ reference: literalReferenceOf(unnamedButRead) })],
      {
        read: [kept, unnamedButRead],
        unreadable: [unreadable],
        found: [kept, retracted, walk, unreadable, unnamedButRead],
      }
    )

    expect(wordsOf(rows)).toEqual([
      [literalReferenceOf(kept), '1', 'not given'],
      [literalReferenceOf(retracted), '3, retracted (entered in error)', 'not given'],
      [literalReferenceOf(walk), '2, no longer one the rule reads', 'not given'],
      [literalReferenceOf(unreadable), '4, could not be read', 'not given'],
      [literalReferenceOf(unnamedButRead), '1, does not count', 'named by the saved value only'],
    ])
  })

  it('should say nothing of when saved where there is no Provenance', () => {
    const [span] = foundOf([spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00', '1')])
    if (span === undefined) throw new Error('a span is found')

    expect(
      sourceRowsOf([span], Option.none(), [], allRead([span])).map((row) =>
        versionWhenSavedTextOf(row)
      )
    ).toEqual(['counts now, not when saved'])
  })

  it('should match a source the Provenance names by an absolute, versioned reference under the server once', () => {
    const [span] = foundOf([spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00', '3')])
    if (span === undefined) throw new Error('a span is found')

    const rows = sourceRowsOf(
      [span],
      Option.some([`${FHIR_BASE_URL}/${literalReferenceOf(span)}/_history/2`]),
      [],
      allRead([span])
    )

    expect(wordsOf(rows)).toEqual([[literalReferenceOf(span), '3', '2']])
  })

  it('should add, last and once, each source only the saved value names, keyed by what it says', () => {
    const [span] = foundOf([spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00', '1')])
    if (span === undefined) throw new Error('a span is found')
    const notFound = "not among what the rule's searches found, named by the saved value only"

    const rows = sourceRowsOf(
      [span],
      Option.some([literalReferenceOf(span)]),
      [
        named({ reference: `${FHIR_BASE_URL}/${literalReferenceOf(span)}` }),
        named({ reference: 'Observation/named-by-hand' }),
        named({ reference: 'Observation/named-by-hand' }),
        named({ identifier: { system: 'https://watch.example/spans', value: 'a' } }),
        named({ identifier: { system: 'https://watch.example/spans', value: 'b' } }),
        named({ display: 'A night by hand' }),
      ],
      allRead([span])
    )

    expect(
      rows.map((row) => [row.reference, versionNowTextOf(row, false), versionWhenSavedTextOf(row)])
    ).toEqual([
      [literalReferenceOf(span), '1', 'not given'],
      ['Observation/named-by-hand', notFound, 'named by the saved value only'],
      ['identifier https://watch.example/spans|a', notFound, 'named by the saved value only'],
      ['identifier https://watch.example/spans|b', notFound, 'named by the saved value only'],
      ['"A night by hand"', notFound, 'named by the saved value only'],
    ])
  })
})
