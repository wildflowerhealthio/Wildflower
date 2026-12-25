import { Duration } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRest, formatTook, restInWords, tookInWords } from './duration-format.ts'

describe('formatRest and restInWords', () => {
  it('should show and say the same rest, to the nearest five seconds', () => {
    expect(
      [0, 2, 3, 57, 58, 62, 150, 152.5, 720, 3725].map((seconds) => {
        const rest = Duration.seconds(seconds)
        return [formatRest(rest), restInWords(rest)]
      })
    ).toEqual([
      ['0:00', '0 seconds'],
      ['0:00', '0 seconds'],
      ['0:05', '5 seconds'],
      ['0:55', '55 seconds'],
      ['1:00', '1 minute'],
      ['1:00', '1 minute'],
      ['2:30', '2 minutes 30 seconds'],
      ['2:35', '2 minutes 35 seconds'],
      ['12:00', '12 minutes'],
      ['62:05', '62 minutes 5 seconds'],
    ])
  })
})

describe('formatTook and tookInWords', () => {
  it('should show and say a set to the second', () => {
    expect(
      [1, 33.6, 95].map((seconds) => {
        const took = Duration.seconds(seconds)
        return [formatTook(took), tookInWords(took)]
      })
    ).toEqual([
      ['1 s', '1 second'],
      ['34 s', '34 seconds'],
      ['95 s', '1 minute 35 seconds'],
    ])
  })
})
