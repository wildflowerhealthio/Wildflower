import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import {
  type FinishedWorkout,
  PhoneSettings,
  type Session,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { afterEach, describe, expect, it, type vi } from 'vite-plus/test'

import {
  ADA,
  GRACE,
  liftersServer,
  type LiftersServer,
  seedLifterDueDayB,
  seedStartedLifter,
} from './lifters-server.test-helpers.ts'
import { chosenLiftersStarting, mountSessionPage } from './session-page.test-helpers.ts'

/** Generous, as in `session-page.test.tsx`: a file's first test also loads and first renders the page. */
const PAGE_TIMEOUT_MILLIS = 30_000

/** How long a read or a write may take to land on a loaded runner. */
const SETTLED = { timeout: 10_000 }

const SESSION_ID = '0123456789abcdef'
const STARTED_AT = Date.UTC(2026, 8, 20, 17, 30) / 1000

/** The day A both seeded lifters are due, as the page sent it to the watch. */
const DAY_A: Session.OfRecords = {
  id: SESSION_ID,
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [ADA, GRACE].map(({ given, patientId }) => ({ name: given, patientId })),
  exercises: [
    { exerciseId: 'squat', name: 'Squat', load: 45 },
    { exerciseId: 'bench-press', name: 'Bench Press', load: 45 },
    { exerciseId: 'barbell-row', name: 'Barbell Row', load: 65 },
  ].map(({ exerciseId, name, load }) => ({
    exerciseId,
    name,
    planned: [ADA, GRACE].map(({ patientId }) => ({
      load,
      sets: 5,
      reps: 5,
      exerciseRequestId: `sr-${patientId}-${exerciseId}`,
    })),
  })),
}

/** A lifter's finished day A: every squat and bench rep, one row set short. */
const finishedBy = (lifterIndex: number): FinishedWorkout.Waiting => ({
  session: DAY_A,
  finishedWorkout: {
    sessionId: SESSION_ID,
    lifterIndex,
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + 3600,
    setRepsByExerciseIndex: [
      [5, 5, 5, 5, 5],
      [5, 5, 5, 5, 5],
      [5, 5, 5, 5, 3],
    ],
    setTimesByExerciseIndex: [],
    heartRate: null,
  },
})

/** What the phone keeps once the page has handed back through `navigate`, having had `waiting`. */
const keptAfter = (
  navigate: ReturnType<typeof vi.fn<(url: string) => void>>,
  waiting: ReadonlyArray<FinishedWorkout.Waiting>
): PhoneSettings.Kept =>
  PhoneSettings.afterResponse(
    { ...PhoneSettings.DEFAULT, sent: [DAY_A], waiting, written: [] },
    (navigate.mock.lastCall?.[0] ?? '').slice(ReturnTarget.DEFAULT.length)
  )

/** The finished workout headed `Ada, …`, once its write has settled. */
const workoutOf = async (name: string): Promise<HTMLElement> => {
  const heading = await screen.findByRole('heading', { name: new RegExp(`^${name}, `) }, SETTLED)
  const article = heading.closest('article')
  if (article === null) throw new Error(`no workout headed ${name}`)
  return article
}

/**
 * Whether a workout's reps are in view without a tap. Read off the `details`
 * they fold into: jsdom does not hide what a closed one holds.
 */
const areRepsInView = (article: HTMLElement): boolean =>
  within(article).getByRole('table').closest('details')?.open ?? true

const rowsOf = (article: HTMLElement): readonly string[] =>
  within(article)
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' | '))

/** The page's buttons that are filled, by name: its main one, or none. */
const mainButtons = (): readonly (string | null)[] =>
  screen
    .getAllByRole('button')
    .filter(({ classList }) => classList.contains('filled'))
    .map(({ textContent }) => textContent)

/** The names of the lifters whose workouts are shown, top to bottom. */
const lifterNamesInOrder = (): readonly string[] =>
  screen
    .getAllByRole('heading', { level: 3 })
    .map(({ textContent }) => textContent.replace(/,.*/, ''))

const serverWithBoth = (): LiftersServer => {
  const liftersOn = liftersServer()
  seedStartedLifter(liftersOn, ADA)
  seedStartedLifter(liftersOn, GRACE)
  return liftersOn
}

afterEach(() => {
  cleanup()
})

describe('the workouts waiting on the phone', { timeout: PAGE_TIMEOUT_MILLIS }, () => {
  it('should be written to both records, then the next day offered at the loads they decided', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const waiting = [finishedBy(0), finishedBy(1)]

    // Act
    const navigate = mountSessionPage(liftersOn, {
      waiting,
      chosenLifters: chosenLiftersStarting(['ada', 'grace']),
    })

    // Assert — saved, with each decision
    const adas = await workoutOf('Ada')
    expect(within(adas).getByText("Saved to Ada's record.")).toBeDefined()
    expect(
      within(adas).getByText(
        'Next time: Squat up to 50 lb, Bench Press up to 50 lb, Barbell Row stays at 65 lb.'
      )
    ).toBeDefined()

    // Assert — the reps folded away, and one tap from being read
    expect(areRepsInView(adas)).toBe(false)
    await user.click(within(adas).getByText("Ada's reps"))
    expect(areRepsInView(adas)).toBe(true)
    expect(rowsOf(adas)).toStrictEqual([
      'Exercise | Reps',
      'Squat | 45 lb 5/5/5/5/5',
      'Bench Press | 45 lb 5/5/5/5/5',
      'Barbell Row | 65 lb 5/5/5/5/3',
    ])
    expect(within(await workoutOf('Grace')).getByText("Saved to Grace's record.")).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toStrictEqual(['transaction', 'transaction'])
    expect(liftersOn.storedOf('Procedure')).toHaveLength(2)
    expect(liftersOn.storedOf('Observation')).toHaveLength(30)

    // Assert — day B, with the squat moved up
    expect(
      await screen.findByRole('heading', { name: 'Next workout: day B' }, SETTLED)
    ).toBeDefined()
    expect(screen.getByRole('row', { name: /^Squat 50 lb 5 × 5 50 lb 5 × 5$/ })).toBeDefined()

    // Assert — finishing is the main button, the next workout's send is not
    expect(screen.getByRole('button', { name: 'Send to watch' })).toBeDefined()
    expect(mainButtons()).toStrictEqual(['Done'])

    // Act
    await user.click(screen.getByRole('button', { name: 'Send to watch' }))

    // Assert — the phone has the next session, and no workout waiting
    const kept = keptAfter(navigate, waiting)
    expect(kept.waiting).toStrictEqual([])
    expect(kept.sent.at(-1)?.exercises.map(({ exerciseId }) => exerciseId)).toStrictEqual([
      'squat',
      'overhead-press',
      'deadlift',
    ])
  })

  it('should put each set on the record over its own time, and over the workout when that is not known', async () => {
    // Arrange: the time of the first squat set known, and of no other.
    const liftersOn = serverWithBoth()
    const { session, finishedWorkout } = finishedBy(0)
    const waiting: ReadonlyArray<FinishedWorkout.Waiting> = [
      {
        session,
        finishedWorkout: {
          ...finishedWorkout,
          setTimesByExerciseIndex: [
            [
              { enteredAt: STARTED_AT + 100, tookSeconds: 40 },
              { enteredAt: STARTED_AT + 300, tookSeconds: null },
            ],
          ],
        },
      },
    ]

    // Act
    mountSessionPage(liftersOn, { waiting, chosenLifters: chosenLiftersStarting(['ada']) })
    await workoutOf('Ada')

    // Assert
    const [first, ...others] = liftersOn.storedOf('Observation')
    expect(first).toMatchObject({
      effectivePeriod: { start: '2026-09-20T17:31:00.000Z', end: '2026-09-20T17:31:40.000Z' },
    })
    expect(others).toHaveLength(14)
    for (const other of others) {
      expect(other).toMatchObject({
        effectivePeriod: { start: '2026-09-20T17:30:00.000Z', end: '2026-09-20T18:30:00.000Z' },
      })
    }
  })

  it('should be left alone when an earlier visit wrote them, and the phone told', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const waiting = [finishedBy(0)]
    mountSessionPage(liftersOn, { waiting })
    await screen.findByText("Saved to Ada's record.", undefined, SETTLED)
    cleanup()

    // Act
    const navigate = mountSessionPage(liftersOn, { waiting })
    await screen.findByText("Saved to Ada's record earlier.", undefined, SETTLED)
    await user.click(screen.getByRole('button', { name: 'Done' }))

    // Assert
    expect(liftersOn.submittedBundleTypes).toHaveLength(1)
    expect(keptAfter(navigate, waiting)).toMatchObject({
      sent: [DAY_A],
      waiting: [],
      written: [{ sessionId: SESSION_ID, lifterIndex: 0 }],
    })
  })

  it('should not come back once the lifter has removed them from their record in Strength', async () => {
    // Arrange
    const liftersOn = serverWithBoth()
    liftersOn.seed({
      resourceType: 'Procedure',
      id: `wl-${SESSION_ID}-0`,
      status: 'entered-in-error',
      subject: { reference: 'Patient/ada' },
    })

    // Act
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })

    // Assert
    expect(
      await screen.findByText("Saved to Ada's record earlier.", undefined, SETTLED)
    ).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
  })

  it('should stay on the phone when the server refuses, and be written on a retry', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('refusing')
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })

    // Assert — nothing written, and nothing to tell the phone
    expect(
      await screen.findByText(/Not saved yet, and still on this phone/, undefined, SETTLED)
    ).toBeDefined()
    expect(liftersOn.storedOf('Procedure')).toStrictEqual([])
    expect(screen.getByText(/may be the workout already done/)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
    expect(mainButtons()).toStrictEqual(['Try saving again'])

    // Act
    liftersOn.answerWritesBy('storing')
    await user.click(screen.getByRole('button', { name: 'Try saving again' }))

    // Assert
    expect(await screen.findByText("Saved to Ada's record.", undefined, SETTLED)).toBeDefined()
    expect(screen.queryByText(/may be the workout already done/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined()
  })

  it('should be found on the record, not written twice, after an answer that was lost', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('storingUnanswered')
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })
    await screen.findByText(/Not saved yet/, undefined, SETTLED)

    // Act
    await user.click(screen.getByRole('button', { name: 'Try saving again' }))

    // Assert
    expect(
      await screen.findByText("Saved to Ada's record earlier.", undefined, SETTLED)
    ).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toHaveLength(1)
  })

  it('should say why one the record has moved past is not written, and leave the phone only when removed', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    const waiting = [finishedBy(0)]
    const navigate = mountSessionPage(liftersOn, { waiting })

    // Assert — why, and the reps to enter by hand
    const adas = await workoutOf('Ada')
    expect(within(adas).getByText(/the workout Ada is due has changed/)).toBeDefined()
    expect(rowsOf(adas)[3]).toBe('Barbell Row | 65 lb 5/5/5/5/3')
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()

    // Act — removed, kept after all, then removed
    await user.click(screen.getByRole('button', { name: 'Remove from this phone' }))
    await user.click(screen.getByRole('button', { name: 'Keep on this phone' }))
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Remove from this phone' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))

    // Assert
    expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
  })

  it.each([
    { whose: 'the only one', lifterIndexes: [1], buttonNames: ['Send to watch'] },
    { whose: 'one of two', lifterIndexes: [0, 1], buttonNames: ['Done', 'Send to watch'] },
  ])(
    'should leave no button the main one when the write of $whose broke',
    async ({ lifterIndexes, buttonNames }) => {
      // Arrange
      const liftersOn = serverWithBoth()
      liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-1`, () => {
        throw new Error('The write broke.')
      })

      // Act
      mountSessionPage(liftersOn, {
        waiting: lifterIndexes.map(finishedBy),
        chosenLifters: chosenLiftersStarting(['ada']),
      })

      // Assert
      expect(await screen.findByText('The write broke.', undefined, SETTLED)).toBeDefined()
      await screen.findByRole('button', { name: 'Send to watch' }, SETTLED)
      expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toStrictEqual(
        buttonNames
      )
      expect(mainButtons()).toStrictEqual([])
    }
  )

  it('should show one not saved in full, above one that is', async () => {
    // Arrange — Grace's record has moved past the workout, Ada's has not
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedLifterDueDayB(liftersOn, GRACE)

    // Act
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), finishedBy(1)] })

    // Assert
    const graces = await workoutOf('Grace')
    expect(lifterNamesInOrder()).toStrictEqual(['Grace', 'Ada'])
    expect(within(graces).getByText(/the workout Grace is due has changed/)).toBeDefined()
    expect(areRepsInView(graces)).toBe(true)
    expect(within(graces).getByRole('button', { name: 'Remove from this phone' })).toBeDefined()
    expect(areRepsInView(await workoutOf('Ada'))).toBe(false)
  })

  /** Ada's next workout, day B, at the loads her day A decides. */
  const adasDayB = (): FinishedWorkout.Waiting => {
    const sessionId = 'fedcba9876543210'
    const session: Session.OfRecords = {
      ...DAY_A,
      id: sessionId,
      lifters: [{ name: 'Ada', patientId: 'ada' }],
      exercises: [
        ['squat', 'Squat', 50, 5, `wl-${SESSION_ID}-0-0-next`] as const,
        ['overhead-press', 'Overhead Press', 45, 5, 'sr-ada-overhead-press'] as const,
        ['deadlift', 'Deadlift', 95, 1, 'sr-ada-deadlift'] as const,
      ].map(([exerciseId, name, load, sets, exerciseRequestId]) => ({
        exerciseId,
        name,
        planned: [{ load, sets, reps: 5, exerciseRequestId }],
      })),
    }
    return {
      session,
      finishedWorkout: {
        sessionId,
        lifterIndex: 0,
        startedAt: STARTED_AT + 2 * 86_400,
        endedAt: STARTED_AT + 2 * 86_400 + 3600,
        setRepsByExerciseIndex: [[5, 5, 5, 5, 5], [5, 5, 5, 5, 5], [5]],
        setTimesByExerciseIndex: [],
        heartRate: null,
      },
    }
  }

  it('should be written in the order performed, each on what the last decided', async () => {
    // Arrange — the later one first in the phone's list
    const liftersOn = serverWithBoth()

    // Act
    mountSessionPage(liftersOn, { waiting: [adasDayB(), finishedBy(0)] })

    // Assert
    expect(await screen.findAllByText("Saved to Ada's record.", undefined, SETTLED)).toHaveLength(2)
    expect(screen.getByText(/^Next time: Squat up to 55 lb, /)).toBeDefined()
    expect(liftersOn.storedOf('Procedure')).toHaveLength(2)
  })

  it('should not try a later workout once an earlier one of the lifter fails', async () => {
    // Arrange
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('refusing')

    // Act
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), adasDayB()] })

    // Assert
    expect(await screen.findAllByText(/Not saved yet/, undefined, SETTLED)).toHaveLength(2)
    expect(liftersOn.submittedBundleTypes).toHaveLength(1)
  })

  it('should stay on the phone when one removed is found failed on a retry', async () => {
    // Arrange — one refused and removed beside a later one that failed
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    const dayB = adasDayB()
    const dayBAtFirstLoads: FinishedWorkout.Waiting = {
      ...dayB,
      session: {
        ...dayB.session,
        exercises: dayB.session.exercises.map((exercise) => ({
          ...exercise,
          planned: exercise.planned.map(
            (planned) =>
              planned && { ...planned, exerciseRequestId: `sr-ada-${exercise.exerciseId}` }
          ),
        })),
      },
    }
    liftersOn.answerWritesBy('refusing')
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), dayBAtFirstLoads] })
    await user.click(await screen.findByRole('button', { name: 'Remove from this phone' }, SETTLED))
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined()

    // Act
    liftersOn.failTrainingOf('ada')
    await user.click(screen.getByRole('button', { name: 'Try saving again' }))

    // Assert
    expect(
      await screen.findAllByText(
        /still on this phone\. The server answered 403/,
        undefined,
        SETTLED
      )
    ).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
  })

  it("should be written though another lifter's program does not decode", async () => {
    // Arrange
    const liftersOn = serverWithBoth()
    liftersOn.seed({ resourceType: 'PlanDefinition', id: 'pd-broken', status: 'active' })

    // Act
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })

    // Assert
    expect(await screen.findByText("Saved to Ada's record.", undefined, SETTLED)).toBeDefined()
  })

  it("should not be written when one of the lifter's own workouts does not decode", async () => {
    // Arrange
    const liftersOn = serverWithBoth()
    liftersOn.seed({
      resourceType: 'Procedure',
      id: 'procedure-unreadable',
      status: 'completed',
      subject: { reference: 'Patient/ada' },
    })

    // Act
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })

    // Assert
    expect(
      await screen.findByText(/some of Ada's training could not be read/, undefined, SETTLED)
    ).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
  })

  it('should say to sign in elsewhere on a server without the lifter', async () => {
    mountSessionPage(liftersServer(), { waiting: [finishedBy(0)] })
    expect(
      await screen.findByText(/Ada has no Strength program on this server/, undefined, SETTLED)
    ).toBeDefined()
  })

  it('should not be written from a page a foreign address opened', async () => {
    // Arrange
    const liftersOn = serverWithBoth()

    // Act
    mountSessionPage(liftersOn, {
      waiting: [finishedBy(0)],
      returnTo: 'https://elsewhere.example/',
    })

    // Assert
    expect(await screen.findByText(/not the Pebble app/)).toBeDefined()
    expect(liftersOn.server.requests).toStrictEqual([])
  })
})
