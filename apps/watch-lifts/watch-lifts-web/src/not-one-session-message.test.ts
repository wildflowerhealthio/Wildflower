import type { Session, WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { describe, expect, it } from 'vite-plus/test'

import { notOneSessionMessage } from './not-one-session-message.ts'

const pounds = (value: number): Session.LoadWithUnit => ({ value, unit: '[lb_av]' })

/** Ruth, whose day is a squat. */
const RUTH: WorkoutDue.PlannedLifter = {
  patient: { patientId: 'ruth', displayName: 'Ruth Ito', watchNames: ['Ruth'] },
  programTitle: 'StrongLifts 5×5',
  dayLabel: 'A',
  plannedExercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      load: pounds(60),
      sets: 5,
      reps: 5,
      exerciseRequestId: 'request-squat',
    },
  ],
}

const CHLOE: WorkoutDue.PlannedLifter = {
  ...RUTH,
  patient: { patientId: 'chloe', displayName: 'Chloe Ito', watchNames: ['Chloe'] },
}

describe('notOneSessionMessage', () => {
  it.each<[string, Session.NotOneSession, string]>([
    [
      'too many lifters',
      { kind: 'NoLifterOrTooMany', lifterCount: 3 },
      'The watch takes one or two lifters, and 3 are chosen. Choose one or two.',
    ],
    [
      'a day with no exercises',
      { kind: 'NoExerciseOrTooMany', exerciseIds: [] },
      'The day due has no exercises, so there is nothing to send. Check the program in Strength.',
    ],
    [
      'more exercises than the watch holds',
      { kind: 'NoExerciseOrTooMany', exerciseIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
      "Together these workouts have 7 exercises, and the watch holds 6. To send one lifter's workout alone, choose only that lifter.",
    ],
    [
      'loads in two units',
      {
        kind: 'MixedUnits',
        barUnit: 'kg',
        loads: [{ lifterName: 'Ruth', exerciseId: 'squat', load: pounds(60) }],
      },
      "The watch takes one unit for the bar, and these loads are not all in kilograms: Ruth's Squat (60 lb). To send one lifter's workout alone, choose only that lifter. Or change the unit of the weights in Strength.",
    ],
    [
      'a load not in halves',
      {
        kind: 'LoadNotInHalves',
        loads: [{ lifterName: 'Ruth', exerciseId: 'squat', load: pounds(61.25) }],
      },
      "The watch takes loads in whole and half units, and these are neither: Ruth's Squat (61.25 lb). Change them in Strength, then open this page again.",
    ],
    [
      'sets, reps or a load past what the watch holds',
      { kind: 'PastACap', lifterName: 'Ruth', exerciseId: 'squat' },
      "Ruth's Squat is more than the watch holds: up to 8 sets of 99 reps, at up to 999.5. Change it in Strength, then open this page again.",
    ],
    [
      'a bar the watch cannot take',
      { kind: 'BarWeightNotSendable', barWeight: pounds(44.25) },
      "The watch can't take a bar of 44.25 lb.",
    ],
  ])('should say %s in plain words, of two lifters', (_, notOneSession, message) => {
    expect(notOneSessionMessage(notOneSession, [RUTH, CHLOE])).toBe(message)
  })

  // Nobody to untick: the advice to send one lifter alone is for two.
  it.each<[string, Session.NotOneSession, string]>([
    [
      'more exercises than the watch holds',
      { kind: 'NoExerciseOrTooMany', exerciseIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
      'This workout has 7 exercises, and the watch holds 6. Take some out of the day in Strength, then open this page again.',
    ],
    [
      'loads in two units',
      {
        kind: 'MixedUnits',
        barUnit: 'kg',
        loads: [{ lifterName: 'Ruth', exerciseId: 'squat', load: pounds(60) }],
      },
      "The watch takes one unit for the bar, and these loads are not all in kilograms: Ruth's Squat (60 lb). Change the unit of the weights in Strength.",
    ],
  ])(
    'should say %s of a lifter alone without telling them to untick one',
    (_, notOneSession, message) => {
      expect(notOneSessionMessage(notOneSession, [RUTH])).toBe(message)
    }
  )

  it('should name an exercise no lifter has by its id', () => {
    expect(
      notOneSessionMessage({ kind: 'PastACap', lifterName: 'Ruth', exerciseId: 'curl' }, [RUTH])
    ).toContain("Ruth's curl is more")
  })
})
