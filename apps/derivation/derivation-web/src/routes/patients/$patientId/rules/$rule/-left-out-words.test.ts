import { Derivation, SleepPerDay } from '@wildflowerhealthio/derivation-core'
import {
  foundOf,
  PATIENT_ID,
  secondsAt,
  storedUnendedSpanOf,
} from '@wildflowerhealthio/derivation-core/test-helpers'
import { describe, expect, it } from 'vite-plus/test'

import { leftOutLineOf, plainReasonOf } from './-left-out-words.ts'

describe('leftOutLineOf', () => {
  it('should say which span was left out, by its kind and start, and why in plain words', () => {
    const unended = storedUnendedSpanOf({
      activity: 'sleeping',
      startSeconds: secondsAt('2026-12-21T22:15:00-05:00'),
      endSeconds: secondsAt('2026-12-21T22:45:00-05:00'),
      versionId: '1',
      watchToken: 'first-watch',
      status: 'final',
    })
    const { leftOut } = Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, [unended])

    expect(leftOut.map(leftOutLineOf)).toEqual([
      'Sleeping, starting Mon 21 Dec 2026 22:15: it has no end time yet.',
    ])
  })

  it("should give another patient's span's reason as it is", () => {
    const [othersSpan] = foundOf([
      {
        activity: 'sleeping',
        startSeconds: secondsAt('2026-12-21T22:15:00-05:00'),
        endSeconds: secondsAt('2026-12-22T06:00:00-05:00'),
        versionId: '1',
        watchToken: 'first-watch',
        status: 'final',
      },
    ])
    if (othersSpan === undefined) throw new Error('a span is found')
    const { leftOut } = Derivation.decodeSources(SleepPerDay.derivation, 'p-2', [othersSpan])

    expect(leftOut.map(leftOutLineOf)).toEqual([
      'Sleeping, starting Mon 21 Dec 2026 22:15: is not about Patient/p-2.',
    ])
  })
})

describe('plainReasonOf', () => {
  it('should put a missing end in plain words and leave a summary it does not know as it is', () => {
    expect([
      plainReasonOf('effectivePeriod.end: Expected DateTimeUtcFromSelf, actual null'),
      plainReasonOf('status: Expected "final", actual "half-synced"'),
    ]).toEqual(['it has no end time yet', 'status: Expected "final", actual "half-synced"'])
  })
})
