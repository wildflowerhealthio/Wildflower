import {
  foundOf,
  secondsAt,
  type SpanFields,
} from '@wildflowerhealthio/derivation-core/test-helpers'
import { decodeFhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { sourceRowsOf as sourceRowsOnServerOf } from './-source-rows.ts'

const FHIR_BASE_URL = decodeFhirBaseUrl('https://fhir.example/r4')

const sourceRowsOf = sourceRowsOnServerOf(FHIR_BASE_URL)

const spanAt = (start: string, end: string, versionId: string): SpanFields => ({
  activity: 'sleeping',
  startSeconds: secondsAt(start),
  endSeconds: secondsAt(end),
  versionId,
  watchToken: 'first-watch',
  status: 'final',
})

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
    const gone = 'Observation/no-longer-on-the-server'

    const rows = sourceRowsOf(
      [kept, added],
      Option.some([
        `${literalReferenceOf(kept)}/_history/1`,
        `${literalReferenceOf(dropped)}/_history/1`,
        gone,
      ]),
      [kept, added, dropped]
    )

    expect(
      rows.map(({ reference, found, countsNow, versionWhenSaved, countedWhenSaved }) => [
        reference,
        Option.isSome(found),
        countsNow,
        Option.getOrNull(versionWhenSaved),
        countedWhenSaved,
      ])
    ).toEqual([
      [literalReferenceOf(kept), true, true, '1', true],
      [literalReferenceOf(added), true, true, null, false],
      [literalReferenceOf(dropped), true, false, '1', true],
      [gone, false, false, null, true],
    ])
  })

  it('should say nothing of when saved where there is no Provenance', () => {
    const [span] = foundOf([spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00', '1')])
    if (span === undefined) throw new Error('a span is found')

    expect(
      sourceRowsOf([span], Option.none(), [span]).map(({ countedWhenSaved }) => countedWhenSaved)
    ).toEqual([false])
  })

  it('should match a source the Provenance names by an absolute, versioned reference under the server once', () => {
    const [span] = foundOf([spanAt('2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00', '3')])
    if (span === undefined) throw new Error('a span is found')

    const rows = sourceRowsOf(
      [span],
      Option.some([`${FHIR_BASE_URL}/${literalReferenceOf(span)}/_history/2`]),
      [span]
    )

    expect(
      rows.map(({ reference, countsNow, versionWhenSaved, countedWhenSaved }) => [
        reference,
        countsNow,
        Option.getOrNull(versionWhenSaved),
        countedWhenSaved,
      ])
    ).toEqual([[literalReferenceOf(span), true, '2', true]])
  })
})
