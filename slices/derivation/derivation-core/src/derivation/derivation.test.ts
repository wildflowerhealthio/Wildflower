import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import type { DerivedObservation } from '../index.ts'

import { Derivation, SleepPerDay } from '../index.ts'
import {
  foundOf,
  OTHER_PATIENT_ID,
  PATIENT_ID,
  secondsAt,
  storedSpanOf,
} from '../sleep-spans.test-helpers.ts'

/** What the rule makes of one night's span, as made. */
const madeNight = (): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(
    SleepPerDay.derivation,
    Derivation.decodeSources(
      SleepPerDay.derivation,
      PATIENT_ID,
      foundOf([
        {
          activity: 'sleeping',
          startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
          endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
          versionId: '1',
          watchToken: 'first-watch',
          status: 'final',
        },
      ])
    ).decoded,
    Derivation.contextFor(PATIENT_ID)
  )

describe('Derivation.derivedCodeOf', () => {
  it("should give each value the rule makes its own code, and a source none of the rule's", () => {
    const made = madeNight()
    const [span] = foundOf([
      {
        activity: 'sleeping',
        startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
        endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
        versionId: '1',
        watchToken: 'first-watch',
        status: 'final',
      },
    ])
    const codeOf = Derivation.derivedCodeOf(SleepPerDay.derivation)
    expect(span).toBeDefined()

    expect({
      made: made.map(({ observation }) => Option.map(codeOf(observation), ({ code }) => code)),
      source: Option.flatMap(Option.fromNullable(span), codeOf),
    }).toEqual({
      made: [Option.some('night-sleep'), Option.some('night-restful-sleep')],
      source: Option.none(),
    })
  })
})

describe('Derivation.isAboutPatient', () => {
  it("should say a resource is the patient's its subject names, and not another's", () => {
    const span = {
      activity: 'sleeping',
      startSeconds: secondsAt('2026-12-25T23:00:00-05:00'),
      endSeconds: secondsAt('2026-12-26T07:00:00-05:00'),
      versionId: '1',
      watchToken: 'first-watch',
      status: 'final',
    } as const
    const isAboutPatient = Derivation.isAboutPatient(PATIENT_ID)

    expect({
      own: isAboutPatient(storedSpanOf(span)),
      otherPatients: isAboutPatient(storedSpanOf(span, OTHER_PATIENT_ID)),
    }).toEqual({ own: true, otherPatients: false })
  })
})
