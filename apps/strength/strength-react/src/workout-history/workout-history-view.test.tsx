import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseRequest,
  PerformedWorkout,
  type PlannedWorkout,
  StrongLifts5x5,
  SubmittedWorkout,
  WorkoutHeartRate,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import {
  afterLoadChange,
  afterPacedWorkout,
  afterWorkout,
  latestSubmittedWorkoutOf,
  type LifterRecord,
  made,
  type PacedSet,
  progressionCaseArb,
  someOrFail,
  startedLifterRecord,
  submittedSetsOf,
  withSubmitted,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime, Duration, FastCheck as fc, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ChangeableLatestWorkout } from './latest-workout-change.ts'
import { WorkoutHistoryView } from './workout-history-view.tsx'

// jsdom has no native `<dialog>`: `showModal` and `close` are modelled as the
// `open` attribute, and the original descriptors are put back after each test.
const dialogMethodDescriptors = (['showModal', 'close'] as const).map(
  (method) =>
    [method, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method)] as const
)

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // Pin a UTC-negative zone so nothing depends on the machine running the
  // suite: America/Los_Angeles is UTC-7 in September, so a workout started
  // at 00:30Z on the 23rd started there on the evening of the 22nd.
  vi.stubEnv('TZ', 'America/Los_Angeles')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  for (const [method, descriptor] of dialogMethodDescriptors) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, method)
    else Object.defineProperty(HTMLDialogElement.prototype, method, descriptor)
  }
})

describe('WorkoutHistoryView', () => {
  it('should draw each measured set’s heart rate rising and coming down once the workout is opened, and say how far', async () => {
    // Two squat sets of a minute, 3 minutes apart: from 100 beats, up 1 every 5 seconds in a
    // set and for 10 seconds after it, then down 1.
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [
          { reps: 5, restSeconds: 0, tookSeconds: 60, isTimed: true },
          { reps: 5, restSeconds: 180, tookSeconds: 60, isTimed: true },
        ],
        'bench-press': [{ reps: 5, restSeconds: 300, tookSeconds: 60, isTimed: true }],
      },
    })
    const beatsAt = (sample: number): number => (sample < 14 ? 100 + sample : 127 - sample)
    render(
      <WorkoutHistoryView
        {...historyProps(
          withHeartRate(
            lifterRecord,
            Array.from({ length: 48 }, (_, sample) => beatsAt(sample))
          )
        )}
      />
    )
    expect(screen.queryByRole('region', { name: 'Squat heart rate' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /Workout A/ }))

    const heartRate = screen.getByRole('region', { name: 'Squat heart rate' })
    // One value scale: the set alone, 100 to 111, would be ticked from higher up.
    const duringSet = valueTicksOf(
      within(heartRate).getByRole('figure', { name: 'During the set' })
    )
    const restAfter = valueTicksOf(
      within(heartRate).getByRole('figure', { name: 'Resting after it' })
    )
    expect(duringSet).toEqual(restAfter)
    expect(Number(duringSet[0])).toBeLessThanOrEqual(80)
    expect(
      within(heartRate)
        .getAllByRole('row')
        .map((row) =>
          within(row)
            .queryAllByRole('cell')
            .map(({ textContent }) => textContent)
        )
    ).toEqual([[], ['1', '113', '80']])
    // Nothing was measured by the bench press.
    expect(screen.queryByRole('region', { name: 'Bench Press heart rate' })).toBeNull()
  })

  it('should end the recovery of a lift’s last set where the warm-up for the next starts, and draw the warm-up as no set', async () => {
    // A squat set of a minute; a warm-up for the bench press from 2:00 to
    // 3:00, then its set at 5:00. Down from 120 after the squat to 109 by the
    // warm-up, 140 during it, 80 after it.
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [{ reps: 5, restSeconds: 0, tookSeconds: 60, isTimed: true }],
        'bench-press': [{ reps: 5, restSeconds: 240, tookSeconds: 60, isTimed: true }],
      },
    })
    const start = WorkoutProcedure.startOf(
      someOrFail(Arr.head(PerformedWorkout.forEachCompleted(lifterRecord))).workoutProcedure
    )
    const beatsAt = (sample: number): number => {
      if (sample < 12) return 100 + sample
      if (sample < 24) return 132 - sample
      if (sample < 36) return 140
      return sample < 60 ? 80 : 100
    }
    render(
      <WorkoutHistoryView
        {...historyProps(
          withHeartRate(
            lifterRecord,
            Array.from({ length: 72 }, (_, sample) => beatsAt(sample)),
            {
              'sr-bench-press': {
                start: DateTime.add(start, { seconds: 120 }),
                end: DateTime.add(start, { seconds: 180 }),
              },
            }
          )
        )}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: /Workout A/ }))

    const rowsOf = (exerciseName: string): readonly (readonly (string | null)[])[] =>
      within(screen.getByRole('region', { name: `${exerciseName} heart rate` }))
        .getAllByRole('row')
        .map((row) =>
          within(row)
            .queryAllByRole('cell')
            .map(({ textContent }) => textContent)
        )
    expect(rowsOf('Squat')).toEqual([[], ['1', '120', '109']])
    expect(rowsOf('Bench Press')).toEqual([[], ['1', '100', '–']])
  })

  it('should leave out the chart of the rests when no rest was measured', async () => {
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [{ reps: 5, restSeconds: 0, tookSeconds: 60, isTimed: true }],
      },
    })
    render(
      <WorkoutHistoryView
        {...historyProps(withHeartRate(lifterRecord, [100, 101, 102, 103, 104, 105]))}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: /Workout A/ }))

    const heartRate = screen.getByRole('region', { name: 'Squat heart rate' })
    expect(within(heartRate).getAllByRole('figure')).toEqual([
      within(heartRate).getByRole('figure', { name: 'During the set' }),
    ])
  })

  it('should say so when no workout is completed', () => {
    render(<WorkoutHistoryView {...historyProps(strongLifts)} />)

    expect(screen.getByText(/No workouts yet/)).toBeDefined()
  })

  it('should list each workout newest first, under its day and the local date it started', () => {
    // Workouts start 17:30Z a day apart from Monday 21 September: 10:30 in Los Angeles.
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }),
      setRepsByExerciseId: {},
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(workoutHeadings()).toEqual([
      'Workout B · Tue, Sep 22, 2026',
      'Workout A · Mon, Sep 21, 2026',
    ])
  })

  it('should show each exercise with its load and reps per set, badged met, failed or skipped', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 4, 3], 'bench-press': [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(rowOf('Squat').textContent).toContain('45 lb 5/5/5/4/3')
    expect(badgeOf('Squat')).toBe('Error: Failed')
    expect(rowOf('Bench Press').textContent).toContain('45 lb 5/5/5/5/5')
    expect(badgeOf('Bench Press')).toBe('Success: Met')
    expect(rowOf('Barbell Row').textContent).toContain('No sets')
    expect(badgeOf('Barbell Row')).toBe('Skipped')
  })

  it('should mark a set not clean among five fives, and say which under the reps, the lift failed', () => {
    const lifterRecord = withSubmitted({
      lifterRecord: strongLifts,
      submitted: submittedSetsOf({
        lifterRecord: strongLifts,
        setsByExerciseId: {
          squat: [clean, clean, notClean, clean, clean],
          'bench-press': [clean, clean, clean, clean, clean],
        },
      }),
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(rowOf('Squat').textContent).toContain('45 lb 5/5/5/5/5')
    expect(within(rowOf('Squat')).getByRole('paragraph').textContent).toBe('set 3 not clean')
    expect(markedRepsOf(rowOf('Squat'))).toEqual(['5'])
    expect(badgeOf('Squat')).toBe('Error: Failed')
    expect(rowOf('Bench Press').textContent).not.toContain('not clean')
    expect(markedRepsOf(rowOf('Bench Press'))).toEqual([])
    expect(badgeOf('Bench Press')).toBe('Success: Met')
  })

  it('should name an extra set that was not clean beside a met lift, which it does not fail', () => {
    const lifterRecord = withSubmitted({
      lifterRecord: strongLifts,
      submitted: submittedSetsOf({
        lifterRecord: strongLifts,
        setsByExerciseId: { squat: [clean, clean, clean, clean, clean, notClean] },
      }),
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(within(rowOf('Squat')).getByRole('paragraph').textContent).toBe('set 6 not clean')
    expect(markedRepsOf(rowOf('Squat'))).toEqual(['5'])
    expect(badgeOf('Squat')).toBe('Success: Met')
  })

  it('should say nothing of form when every set was clean', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 4, 3], 'bench-press': [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(screen.queryByText(/not clean/)).toBeNull()
    expect(markedRepsOf(rowOf('Squat'))).toEqual([])
    expect(markedRepsOf(rowOf('Bench Press'))).toEqual([])
  })

  it('should keep showing an earlier workout at the load it was done at once that load is changed by hand', () => {
    // Workout A fails the squat at 45 lb; the lifter changes it to 60 lb and meets that in workout B.
    const lifterRecord = afterWorkout({
      lifterRecord: afterLoadChange({
        lifterRecord: afterWorkout({
          lifterRecord: strongLifts,
          setRepsByExerciseId: { squat: [5, 5, 5, 4, 3] },
        }),
        exerciseId: 'squat',
        value: 60,
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    const [workoutB, workoutA] = screen.getAllByRole('heading', { level: 3 })
    expect([workoutB?.textContent, workoutA?.textContent]).toEqual([
      'Workout B · Tue, Sep 22, 2026',
      'Workout A · Mon, Sep 21, 2026',
    ])
    const [squatInB, squatInA] = screen.getAllByText('Squat').map((name) => name.closest('li'))
    expect(squatInB?.textContent).toContain('60 lb 5/5/5/5/5')
    expect(squatInB?.textContent).toContain('Met')
    expect(squatInA?.textContent).toContain('45 lb 5/5/5/4/3')
    expect(squatInA?.textContent).toContain('Failed')
  })

  it('should name a set by its own exercise, unbadged, when its ExerciseRequest is not passed', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} exerciseRequests={[]} />)

    expect(rowOf('Squat').textContent).toContain('5/5/5/5/5')
    expect(within(rowOf('Squat')).queryByRole('status')).toBeNull()
    expect(screen.queryByText('Bench Press')).toBeNull()
  })

  it('should list every completed workout once, badged as ExerciseRequest.isMetBy judges it', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        render(
          <WorkoutHistoryView
            workoutProcedures={progressionCase.workoutProcedures}
            heartRateObservations={[]}
            exerciseSetObservations={progressionCase.exerciseSetObservations}
            exerciseRequests={[progressionCase.exerciseRequest]}
          />
        )
        try {
          const attempts = ExerciseRequest.attemptsAt(
            progressionCase.exerciseRequest,
            progressionCase
          )
          expect(workoutHeadings().length).toBe(
            WorkoutProcedure.completedByStart(progressionCase.workoutProcedures).length
          )
          expect(screen.queryAllByRole('status').map((badge) => badge.textContent?.trim())).toEqual(
            Arr.reverse(attempts).map((attempt) =>
              ExerciseRequest.isMetBy(progressionCase.exerciseRequest, attempt)
                ? 'Success: Met'
                : 'Error: Failed'
            )
          )
        } finally {
          cleanup()
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})

describe('WorkoutHistoryView of a workout with timed sets', () => {
  it('should say how long it took, draw its sets on time, and note the rest before the first short one', () => {
    render(<WorkoutHistoryView {...historyProps(timedWorkout)} />)

    expect(workoutHeadings()).toEqual(['Workout A · Mon, Sep 21, 2026 60 min'])
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('table')).toBeNull()
    expect(drawingOf('Squat')).toBe(
      '5, 5, 5, and 5 reps. Rest between sets: 2 minutes 50 seconds, not known, and 6 minutes 30 seconds since set 2. Set 3 not timed.'
    )
    expect(drawingOf('Bench Press')).toBe(
      '5, 5, and 4 (short) reps. Rest between sets: 2 minutes 30 seconds and 1 minute 35 seconds.'
    )
    expect(rowOf('Bench Press').textContent).toContain('1:35 before the 4')
    expect(rowOf('Squat').textContent).not.toContain('before the')
    // One set has no other to be drawn beside.
    expect(within(rowOf('Barbell Row')).queryByRole('img')).toBeNull()
    expect(rowOf('Barbell Row').textContent).toContain('65 lb 5')
  })

  it('should open to a table of the times under each drawing, the noted rest now in its cell, and close again', async () => {
    const user = userEvent.setup()
    render(<WorkoutHistoryView {...historyProps(timedWorkout)} />)
    const toggle = screen.getByRole('button', { name: /^Workout A/ })

    await user.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(tableOf('Squat')).toEqual([
      ['1', '5', '28 s', ''],
      ['2', '5', '30 s', '2:50'],
      ['3', '5', 'not timed', ''],
      ['4', '5', '34 s', '6:30 since set 2'],
    ])
    expect(tableOf('Bench Press')).toEqual([
      ['1', '5', '24 s', '4:45 after Squat'],
      ['2', '5', '26 s', '2:30'],
      ['3', '4', '41 s', '1:35'],
    ])
    expect(shownTextOf(rowOf('Barbell Row'))).toContain('Took 22 s, 5:00 after Bench Press.')
    expect(rowOf('Bench Press').textContent).not.toContain('before the')
    expect(screen.getAllByRole('img')).toHaveLength(2)
    expect(within(rowOf('Bench Press')).getByText('4 minutes 45 seconds')).toBeDefined()

    await user.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('should dot under the figure of a set not clean in the drawing, timed or not, say so in words, and name it in its table row', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [
          paced(28, 60),
          paced(30, 170),
          { ...paced(31, 180), isTimed: false, isClean: false },
        ],
        'bench-press': [paced(24, 285), { ...paced(41, 95), reps: 4, isClean: false }],
      },
    })
    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(drawingOf('Squat')).toBe(
      '5, 5, and 5 (not clean) reps. Rest between sets: 2 minutes 50 seconds and not known. Set 3 not timed.'
    )
    expect(drawingOf('Bench Press')).toBe(
      '5 and 4 (short, not clean) reps. Rest between sets: 1 minute 35 seconds.'
    )
    expect(notCleanDotsIn(rowOf('Squat'))).toBe(1)
    expect(notCleanDotsIn(rowOf('Bench Press'))).toBe(1)
    expect(within(rowOf('Squat')).getByRole('paragraph').textContent).toBe('set 3 not clean')
    expect(badgeOf('Squat')).toBe('Error: Failed')

    await user.click(screen.getByRole('button'))

    expect(tableOf('Squat')).toEqual([
      ['1', '5', '28 s', ''],
      ['2', '5', '30 s', '2:50'],
      ['3', '5 not clean', 'not timed', ''],
    ])
    expect(tableOf('Bench Press').map(([, reps]) => reps)).toEqual(['5', '4 not clean'])
  })

  it('should say in a line what is timed of a lift with one timed set or none, and nothing of a skipped one', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [paced(28, 60), { ...paced(30, 170), isTimed: false }],
        'bench-press': [{ ...paced(24, 285), isTimed: false }],
      },
    })
    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    await user.click(screen.getByRole('button'))

    expect(shownTextOf(rowOf('Squat'))).toContain('Set 1 took 28 s. The others were not timed.')
    expect(shownTextOf(rowOf('Bench Press'))).toContain('Set not timed.')
    expect(within(rowOf('Barbell Row')).queryByRole('paragraph')).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('should offer nothing to open, and no length, on a workout with no timed set beside one that has', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: timedWorkout,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(workoutHeadings()).toEqual([
      'Workout B · Tue, Sep 22, 2026',
      'Workout A · Mon, Sep 21, 2026 60 min',
    ])
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})

describe('WorkoutHistoryView with a latest workout to change', () => {
  it('should offer Correct and Remove under the latest workout and no other', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    const [latestWorkout, earlierWorkout] = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.closest('div'))
    expect(latestWorkout?.textContent).toMatch(/^Workout B · /)
    expect(within(someOrFail(Option.fromNullable(earlierWorkout))).queryByRole('button')).toBeNull()
    await user.click(
      within(someOrFail(Option.fromNullable(latestWorkout))).getByRole('button', {
        name: 'Correct',
      })
    )
    expect(latestWorkoutChange.startCorrection).toHaveBeenCalledOnce()
  })

  it('should ask before removing, saying each load that goes back and the day due, and remove only once confirmed', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] },
    })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)
    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Remove' }))

    const dialog = screen.getByRole('dialog', { name: 'Remove Workout?' })
    expect(latestWorkoutChange.startRemoval).toHaveBeenCalledOnce()
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      'Workout A · Mon, Sep 21, 2026 and its 10 sets come off your record. Squat goes back to 45 lb and Bench Press goes back to 45 lb, and Workout A is due again.'
    )
    expect(latestWorkoutChange.removeWorkout).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))
    expect(latestWorkoutChange.removeWorkout).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should say no load changes when the workout held every lift', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4] },
    })
    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChangeOf(lifterRecord))}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Remove' }))

    expect(screen.getByRole('dialog').textContent).toContain(
      'and its 5 sets come off your record. No load changes, and Workout A is due again.'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should say why, with no action, when the workout can no longer be changed', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          kind: 'unchangeable',
          procedureId: 'workout-0',
          whyNot: 'A later workout has started, so this one can no longer be changed.',
        })}
      />
    )

    expect(
      screen.getByText('A later workout has started, so this one can no longer be changed.')
    ).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('should close the question for good once the workout can no longer be changed, so only a tap opens it again', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)
    const { rerender } = render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getByRole('dialog')).toBeDefined()

    // A later read refuses the removal, then another allows it again.
    rerender(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          kind: 'unchangeable',
          procedureId: latestWorkoutChange.procedureId,
          whyNot: 'A later workout has started.',
        })}
      />
    )
    rerender(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    expect(screen.getByRole('button', { name: 'Remove' })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should show a failed removal above the actions, both disabled while a write is under way', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          ...latestWorkoutChangeOf(lifterRecord),
          pending: true,
          error: new Error('The server refused the change'),
        })}
      />
    )

    const alert = screen.getByRole('alert')
    const [correct, remove] = screen.getAllByRole('button')
    expect(alert.textContent).toContain('The server refused the change')
    expect([correct?.textContent, remove?.textContent]).toEqual(['Correct', 'Remove'])
    expect([correct, remove].map((button) => button?.hasAttribute('disabled'))).toEqual([
      true,
      true,
    ])
    expect(
      alert.compareDocumentPosition(someOrFail(Option.fromNullable(correct))) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
  })
})

// Helpers

/** The latest workout of a lifter's record as one to correct or remove, its callbacks spies. */
const latestWorkoutChangeOf = (lifterRecord: LifterRecord): ChangeableLatestWorkout => {
  const submittedWorkout = latestSubmittedWorkoutOf(lifterRecord)
  return {
    kind: 'changeable',
    procedureId: submittedWorkout.workoutProcedure.id,
    submittedWorkout,
    removed: made(
      SubmittedWorkout.remove({
        submittedWorkout,
        workoutProcedures: lifterRecord.workoutProcedures,
      })
    ),
    startRemoval: vi.fn(),
    startCorrection: vi.fn(),
    removeWorkout: vi.fn(),
    pending: false,
  }
}

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** A timed set of five. */
const paced = (tookSeconds: number, restSeconds: number): PacedSet => ({
  reps: 5,
  tookSeconds,
  restSeconds,
  isTimed: true,
})

/** One workout: a squat with a set not timed, a bench press short after a short rest, and one row set. */
const timedWorkout = afterPacedWorkout({
  lifterRecord: strongLifts,
  pacedSetsByExerciseId: {
    squat: [paced(28, 60), paced(30, 170), { ...paced(30, 180), isTimed: false }, paced(34, 180)],
    'bench-press': [paced(24, 285), paced(26, 150), { ...paced(41, 95), reps: 4 }],
    'barbell-row': [paced(22, 300)],
  },
})

/** A set entered clean, and one that was not, neither timed. */
const clean: PlannedWorkout.PerformedSet = { reps: 5, isClean: true, span: Option.none() }
const notClean: PlannedWorkout.PerformedSet = { ...clean, isClean: false }

// The not-clean marks are purely visual (the words beside them are what a
// screen reader hears), so they are found by their class.

/** The reps under the not-clean mark in `row`, in order. */
const markedRepsOf = (row: HTMLElement): readonly (string | null)[] =>
  [...row.querySelectorAll('[class*="not-clean-reps"]')].map(({ textContent }) => textContent)

/** How many figures in the drawing in `row` are dotted under as not clean. */
const notCleanDotsIn = (row: HTMLElement): number =>
  row.querySelectorAll('[class*="not-clean-dots"]').length

/** What an element shows on the page, without what only a screen reader is told. */
const shownTextOf = (element: Element): string => {
  const copy = document.createElement('div')
  copy.innerHTML = element.innerHTML
  for (const hidden of copy.querySelectorAll('.sr-only')) hidden.remove()
  return copy.textContent ?? ''
}

/** What the drawing of the named exercise says. */
const drawingOf = (exerciseName: string): string | null =>
  within(rowOf(exerciseName)).getByRole('img').getAttribute('aria-label')

/** What the table of the named exercise shows, row by row. */
const tableOf = (exerciseName: string): readonly (readonly string[])[] =>
  within(screen.getByRole('table', { name: `${exerciseName} sets` }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell').map(shownTextOf))

/** The values a heart rate chart's scale is labelled with. */
const valueTicksOf = (figure: HTMLElement): readonly (string | null)[] =>
  [...figure.querySelectorAll('g[aria-label="y-axis tick label"] text')].map(
    ({ textContent }) => textContent
  )

/**
 * `lifterRecord` with the heart rate of its first workout, `beats` from its
 * start, one every 5 seconds, and over the warm-ups of `warmUpSpans`.
 */
const withHeartRate = (
  lifterRecord: LifterRecord,
  beats: readonly number[],
  warmUpSpans: WorkoutHeartRate.WarmUpSpansByServiceRequestId = {}
): LifterRecord => {
  const performedWorkout = someOrFail(Arr.head(PerformedWorkout.forEachCompleted(lifterRecord)))
  return {
    ...lifterRecord,
    heartRateObservations: made(
      WorkoutHeartRate.observationsOf({
        workoutHeartRate: {
          trace: {
            start: WorkoutProcedure.startOf(performedWorkout.workoutProcedure),
            period: Duration.seconds(5),
            samples: beats.map(Option.some),
          },
          mintId: (index) => `hr-${index}`,
        },
        performedWorkout,
        warmUpSpans,
      })
    ),
  }
}

/** WorkoutHistoryView props for a lifter's record. */
const historyProps = (lifterRecord: LifterRecord): Parameters<typeof WorkoutHistoryView>[0] => ({
  workoutProcedures: lifterRecord.workoutProcedures,
  exerciseSetObservations: lifterRecord.exerciseSetObservations,
  heartRateObservations: lifterRecord.heartRateObservations,
  exerciseRequests: lifterRecord.exerciseRequests,
})

/** The workout headings, in order. */
const workoutHeadings = (): readonly (string | null)[] =>
  screen.queryAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)

/** The row of the named exercise; there must be exactly one. */
const rowOf = (exerciseName: string): HTMLElement => {
  const row = screen.getByText(exerciseName).closest('li')
  if (row === null) throw new Error(`no row for ${exerciseName}`)
  return row
}

/** The badge text of the named exercise's row, with its tone's screen-reader prefix. */
const badgeOf = (exerciseName: string): string | undefined =>
  within(rowOf(exerciseName)).getByRole('status').textContent?.trim()
