import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildSmartQueryClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerInTurn,
  answerStatus,
  neverAnswer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import {
  type FinishedWorkout,
  PhoneSettings,
  type Session,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { Deferred, Effect, Schema } from 'effect'
import { afterEach, describe, expect, it, type vi } from 'vite-plus/test'

import {
  ADA,
  GRACE,
  liftersServer,
  type LiftersServer,
  seedDayAWithNoSets,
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
    warmUpTimesByExerciseIndex: [],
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

/** Press the save of the workout headed `Ada, …`, or its retry, and wait for it to settle. */
const saveWorkoutOf = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string
): Promise<HTMLElement> => {
  const article = await workoutOf(name)
  await user.click(
    within(article).getByRole('button', {
      name: new RegExp(`^(Save to ${name}'s record|Try saving again)$`),
    })
  )
  await waitFor(() => {
    expect(within(article).queryByRole('button', { name: 'Saving…' })).toBeNull()
  }, SETTLED)
  return article
}

/** An `Observation` as far as its reps and form are read here; a heart rate has no `valueInteger`. */
const StoredSet = Schema.Struct({
  id: Schema.String,
  valueInteger: Schema.optional(Schema.Number),
  component: Schema.optional(
    Schema.Array(Schema.Struct({ valueBoolean: Schema.optional(Schema.Boolean) }))
  ),
})

/** The reps and form of each `Observation` stored for a set, in the order stored. */
const setsStored = (liftersOn: LiftersServer): readonly unknown[] =>
  liftersOn
    .storedOf('Observation')
    .map((resource) => Schema.decodeUnknownSync(StoredSet)(resource))
    .flatMap(({ id, valueInteger, component = [] }) =>
      valueInteger === undefined
        ? []
        : [
            {
              id,
              reps: valueInteger,
              isClean: component.every(({ valueBoolean }) => valueBoolean !== false),
            },
          ]
    )

afterEach(() => {
  cleanup()
})

describe('the workouts waiting on the phone', { timeout: PAGE_TIMEOUT_MILLIS }, () => {
  it('should open each unsaved with its sets to check, write nothing before its save, and offer no next workout until both are saved', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const waiting = [finishedBy(0), finishedBy(1)]

    // Act
    const navigate = mountSessionPage(liftersOn, {
      waiting,
      chosenLifters: chosenLiftersStarting(['ada', 'grace']),
    })

    // Assert — each to check, over its own save, the first the main button
    const adas = await workoutOf('Ada')
    const graces = await workoutOf('Grace')
    for (const [article, name] of [
      [adas, 'Ada'],
      [graces, 'Grace'],
    ] as const) {
      expect(within(article).getByText('Check the sets, then save.')).toBeDefined()
      expect(
        within(article).getByRole('button', { name: `Save to ${name}'s record` })
      ).toBeDefined()
      expect(
        within(article).getByRole('button', { name: 'Barbell Row set 5: 3 reps' })
      ).toBeDefined()
    }
    expect(mainButtons()).toStrictEqual(["Save to Ada's record"])
    expect(
      await screen.findByText(
        'The next workout is shown once the finished workouts above are saved.',
        undefined,
        SETTLED
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
    expect(liftersOn.storedOf('Procedure')).toStrictEqual([])
    expect(liftersOn.storedOf('Observation')).toStrictEqual([])

    // Act — Ada's saved
    await saveWorkoutOf(user, 'Ada')

    // Assert — focus on what came of it, not dropped to the page
    expect(document.activeElement).toBe(within(adas).getByRole('heading', { level: 3 }))

    // Assert — Ada's saved, with each decision, Grace's still to save, and still no next workout
    expect(within(adas).getByText("Saved to Ada's record.")).toBeDefined()
    expect(
      within(adas).getByText(
        'Next time: Squat up to 50 lb, Bench Press up to 50 lb, Barbell Row stays at 65 lb.'
      )
    ).toBeDefined()
    expect(lifterNamesInOrder()).toStrictEqual(['Ada', 'Grace'])
    expect(mainButtons()).toStrictEqual(["Save to Grace's record"])
    expect(
      screen.getByText('The next workout is shown once the finished workout above is saved.')
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()
    expect(liftersOn.submittedBundleTypes).toStrictEqual(['transaction'])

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

    // Act — Grace's saved
    await saveWorkoutOf(user, 'Grace')

    // Assert — both written, one transaction each
    expect(within(graces).getByText("Saved to Grace's record.")).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toStrictEqual(['transaction', 'transaction'])
    expect(liftersOn.storedOf('Procedure')).toHaveLength(2)
    expect(liftersOn.storedOf('Observation')).toHaveLength(30)

    // Assert — day B, with the squat moved up
    expect(
      await screen.findByRole('heading', { name: 'Next workout: day B' }, SETTLED)
    ).toBeDefined()
    expect(screen.getByRole('row', { name: /^Squat 50 lb 5 × 5 50 lb 5 × 5$/ })).toBeDefined()

    // Assert — finishing is the main button, the next workout's send is not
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

  it('should write the reps and the mark as changed, once, under the ids and times the watch sent', async () => {
    // Arrange: the time of the first squat set known, and of no other.
    const user = userEvent.setup()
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
    mountSessionPage(liftersOn, { waiting, chosenLifters: chosenLiftersStarting(['ada']) })
    const adas = await workoutOf('Ada')

    // Act — the first squat set made but not clean; the last row set a rep more, then one back
    await user.click(within(adas).getByRole('button', { name: 'Squat set 1: 5 reps' }))
    await user.click(within(adas).getByRole('button', { name: 'Not clean', pressed: false }))
    await user.click(within(adas).getByRole('button', { name: 'Barbell Row set 5: 3 reps' }))
    await user.click(within(adas).getByRole('button', { name: 'One rep more' }))
    await user.click(within(adas).getByRole('button', { name: 'One rep more' }))
    await user.click(within(adas).getByRole('button', { name: 'One rep fewer' }))

    // Assert — the changes shown before the save
    expect(
      within(adas).getByRole('button', { name: 'Squat set 1: 5 reps, not clean' })
    ).toBeDefined()
    expect(within(adas).getByRole('group', { name: 'Barbell Row set 5' })).toBeDefined()
    expect(within(adas).getByText('4 reps')).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])

    // Act
    await saveWorkoutOf(user, 'Ada')

    // Assert — written once, the squat held for the set not clean
    expect(liftersOn.submittedBundleTypes).toStrictEqual(['transaction'])
    expect(
      within(adas).getByText(
        'Next time: Squat stays at 45 lb, Bench Press up to 50 lb, Barbell Row stays at 65 lb.'
      )
    ).toBeDefined()
    expect(setsStored(liftersOn)).toStrictEqual(
      [
        [5, 5, 5, 5, 5],
        [5, 5, 5, 5, 5],
        [5, 5, 5, 5, 4],
      ].flatMap((setReps, exerciseIndex) =>
        setReps.map((reps, setIndex) => ({
          id: `wl-${SESSION_ID}-0-${exerciseIndex}-0${setIndex}`,
          reps,
          isClean: exerciseIndex !== 0 || setIndex !== 0,
        }))
      )
    )
    await user.click(within(adas).getByText("Ada's reps"))
    expect(rowsOf(adas)).toStrictEqual([
      'Exercise | Reps',
      'Squat | 45 lb 5/5/5/5/5, set 1 not clean',
      'Bench Press | 45 lb 5/5/5/5/5',
      'Barbell Row | 65 lb 5/5/5/5/4',
    ])

    // Assert — each set over the watch's time for it, and over the workout when that is not known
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

  it('should write nothing on a second visit, and show the reps as the watch sent them', async () => {
    // Arrange — saved with a set changed, and the page closed without a hand-back
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const waiting = [finishedBy(0)]
    mountSessionPage(liftersOn, { waiting })
    const firstVisit = await workoutOf('Ada')
    await user.click(within(firstVisit).getByRole('button', { name: 'Barbell Row set 5: 3 reps' }))
    await user.click(within(firstVisit).getByRole('button', { name: 'One rep more' }))
    await saveWorkoutOf(user, 'Ada')
    cleanup()

    // Act
    const navigate = mountSessionPage(liftersOn, { waiting })
    const adas = await workoutOf('Ada')

    // Assert
    expect(within(adas).getByText("Saved to Ada's record earlier.")).toBeDefined()
    expect(within(adas).queryByRole('button', { name: /^Save to/ })).toBeNull()
    await user.click(within(adas).getByText("Ada's reps as the watch sent them"))
    expect(rowsOf(adas)[3]).toBe('Barbell Row | 65 lb 5/5/5/5/3')

    // Act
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

  it('should keep the changes through a save the server refuses, and write them on a retry', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('refusing')
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })
    const adas = await workoutOf('Ada')
    await user.click(within(adas).getByRole('button', { name: 'Bench Press set 2: 5 reps' }))
    await user.click(within(adas).getByRole('button', { name: 'Not clean' }))

    // Act
    await saveWorkoutOf(user, 'Ada')

    // Assert — nothing written, the change still there, and the save offered again
    expect(within(adas).getByText(/Not saved yet, and still on this phone/)).toBeDefined()
    expect(liftersOn.storedOf('Procedure')).toStrictEqual([])
    expect(
      within(adas).getByRole('button', { name: 'Bench Press set 2: 5 reps, not clean' })
    ).toBeDefined()
    // The sets can't be changed now: a change would not be on the record the next try finds.
    const setButtons = within(adas).getAllByRole('button', { name: / set \d+: / })
    expect(setButtons.every((setButton) => setButton.hasAttribute('disabled'))).toBe(true)
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
    expect(mainButtons()).toStrictEqual(['Try saving again'])

    // Act
    liftersOn.answerWritesBy('storing')
    await saveWorkoutOf(user, 'Ada')

    // Assert
    expect(within(adas).getByText("Saved to Ada's record.")).toBeDefined()
    expect(setsStored(liftersOn)).toContainEqual({
      id: `wl-${SESSION_ID}-0-1-01`,
      reps: 5,
      isClean: false,
    })
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined()
  })

  it('should warn that the session offered may be the workout done while its check failed, and check it again by "Try again"', async () => {
    // Arrange — the check of Ada's workout fails as the page opens
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, answerStatus(403))
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })
    const warning = 'Until it is saved, the session offered below may be the workout already done.'

    // Assert — the warning, over "Try again" as the main button, and nothing to save
    expect(await screen.findByText(warning, undefined, SETTLED)).toBeDefined()
    expect(screen.getByText(/still on this phone\. The server answered 403/)).toBeDefined()
    expect(mainButtons()).toStrictEqual(['Try again'])
    expect(screen.queryByRole('button', { name: "Save to Ada's record" })).toBeNull()

    // Act — the read recovers
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, answerStatus(404))
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    // Assert — the sets to check, and the warning and "Try again" gone
    expect(
      await screen.findByRole('button', { name: "Save to Ada's record" }, SETTLED)
    ).toBeDefined()
    expect(screen.queryByText(warning)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
  })

  it('should say a failed check is being made again, and offer no session until it has an answer', async () => {
    // Arrange — the check of Ada's workout fails, and the session is offered under the warning
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, answerStatus(403))
    mountSessionPage(liftersOn, {
      waiting: [finishedBy(0)],
      chosenLifters: chosenLiftersStarting(['ada']),
    })
    expect(await screen.findByRole('button', { name: 'Send to watch' }, SETTLED)).toBeDefined()

    // Act — the check made again never comes back
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, neverAnswer)
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    // Assert
    expect(await screen.findByRole('button', { name: 'Checking again…' })).toHaveProperty(
      'disabled',
      true
    )
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()
  })

  it("should not let the page be left by Done while another lifter's save is under way", async () => {
    // Arrange — Ada's saved, so Done is offered
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), finishedBy(1)] })
    await saveWorkoutOf(user, 'Ada')
    expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', false)

    // Act — Grace's save, whose first read never comes back
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-1`, neverAnswer)
    const graces = await workoutOf('Grace')
    await user.click(within(graces).getByRole('button', { name: "Save to Grace's record" }))

    // Assert
    expect(await within(graces).findByRole('button', { name: 'Saving…' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', true)
  })

  it('should be found on the record, not written twice, after an answer that was lost', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('storingUnanswered')
    const waiting = [finishedBy(0)]
    const navigate = mountSessionPage(liftersOn, { waiting })

    // Act
    const adas = await saveWorkoutOf(user, 'Ada')

    // Assert — found by the check after the save, with nothing to try again
    expect(
      await within(adas).findByText("Saved to Ada's record earlier.", undefined, SETTLED)
    ).toBeDefined()
    expect(within(adas).queryByRole('button', { name: 'Try saving again' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(liftersOn.submittedBundleTypes).toHaveLength(1)
    expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
  })

  it('should say a save is under way while it runs, and when it has settled', async () => {
    // Arrange — the save's first read held until the test lets it answer
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const reported: boolean[] = []
    mountSessionPage(liftersOn, {
      waiting: [finishedBy(0)],
      onSaveUnderWayChange: (isSaveUnderWay) => {
        reported.push(isSaveUnderWay)
      },
    })
    const adas = await workoutOf('Ada')
    const held = Effect.runSync(Deferred.make<void>())
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, (request) =>
      Effect.zipRight(Deferred.await(held), answerStatus(404)(request))
    )

    // Act
    await user.click(within(adas).getByRole('button', { name: "Save to Ada's record" }))

    // Assert
    expect(await within(adas).findByRole('button', { name: 'Saving…' })).toBeDefined()
    expect(reported.at(-1)).toBe(true)

    // Act
    Effect.runSync(Deferred.succeed(held, undefined))

    // Assert
    expect(
      await within(adas).findByText("Saved to Ada's record.", undefined, SETTLED)
    ).toBeDefined()
    await waitFor(() => {
      expect(reported.at(-1)).toBe(false)
    }, SETTLED)
  })

  it('should say why one the record has moved past is not written, and leave the phone only when removed', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    const waiting = [finishedBy(0)]
    const navigate = mountSessionPage(liftersOn, { waiting })

    // Assert — why, and the reps to enter by hand, with nothing to change or save
    const adas = await workoutOf('Ada')
    expect(within(adas).getByText(/the workout Ada is due has changed/)).toBeDefined()
    expect(rowsOf(adas)[3]).toBe('Barbell Row | 65 lb 5/5/5/5/3')
    expect(within(adas).queryByRole('button', { name: /^Save to|set 1/ })).toBeNull()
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
    { whose: 'the only one', lifterIndexes: [1] },
    { whose: 'one of two', lifterIndexes: [0, 1] },
  ])(
    'should leave no button the main one when the check of $whose broke',
    async ({ lifterIndexes }) => {
      // Arrange
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-1`, () => {
        throw new Error('The read broke.')
      })

      // Act
      mountSessionPage(liftersOn, {
        waiting: lifterIndexes.map(finishedBy),
        chosenLifters: chosenLiftersStarting(['ada']),
      })
      expect(await screen.findByText('The read broke.', undefined, SETTLED)).toBeDefined()
      if (lifterIndexes.includes(0)) {
        expect(mainButtons()).toStrictEqual([])
        await saveWorkoutOf(user, 'Ada')
      }

      // Assert
      await screen.findByRole('button', { name: 'Send to watch' }, SETTLED)
      expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toStrictEqual(
        lifterIndexes.includes(0) ? ['Done', 'Send to watch'] : ['Send to watch']
      )
      expect(mainButtons()).toStrictEqual([])
    }
  )

  it('should show one not saved in full, above one an earlier visit saved', async () => {
    // Arrange — Ada's saved on an earlier visit; Grace's record has moved past hers
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedLifterDueDayB(liftersOn, GRACE)
    const waiting = [finishedBy(0), finishedBy(1)]
    mountSessionPage(liftersOn, { waiting })
    await saveWorkoutOf(user, 'Ada')
    cleanup()

    // Act
    mountSessionPage(liftersOn, { waiting })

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
        warmUpTimesByExerciseIndex: [],
        heartRate: null,
      },
    }
  }

  /** The workouts headed `Ada, …`, top to bottom. */
  const adasWorkouts = async (): Promise<readonly HTMLElement[]> =>
    (await screen.findAllByRole('heading', { name: /^Ada, / }, SETTLED)).map(
      (heading) => heading.closest('article') ?? heading
    )

  it('should be saved in the order performed, each checked on what the last decided', async () => {
    // Arrange — the later one first in the phone's list
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    mountSessionPage(liftersOn, { waiting: [adasDayB(), finishedBy(0)] })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')

    // Assert — the later one waits
    expect(within(dayB).getByText("Save Ada's earlier workout above first.")).toBeDefined()
    expect(within(dayB).queryByRole('button', { name: /^Save to/ })).toBeNull()

    // Act
    await user.click(within(dayA).getByRole('button', { name: "Save to Ada's record" }))
    await user.click(
      await within(dayB).findByRole('button', { name: "Save to Ada's record" }, SETTLED)
    )

    // Assert
    expect(await screen.findAllByText("Saved to Ada's record.", undefined, SETTLED)).toHaveLength(2)
    expect(within(dayB).getByText(/^Next time: Squat up to 55 lb, /)).toBeDefined()
    expect(liftersOn.storedOf('Procedure')).toHaveLength(2)
  })

  it('should not save a later workout once an earlier one of the lifter fails', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.answerWritesBy('refusing')
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), adasDayB()] })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')

    // Act
    await user.click(within(dayA).getByRole('button', { name: "Save to Ada's record" }))

    // Assert
    expect(await within(dayA).findByText(/Not saved yet/, undefined, SETTLED)).toBeDefined()
    expect(within(dayB).getByText("Save Ada's earlier workout above first.")).toBeDefined()
    expect(liftersOn.submittedBundleTypes).toHaveLength(1)
  })

  /** Ada's day B at the loads she started at, as it is due after a day A that held every load. */
  const adasDayBAtFirstLoads = (): FinishedWorkout.Waiting => {
    const dayB = adasDayB()
    return {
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
  }

  it('should check a later workout again once the record refuses the earlier one at its save, and then offer the next', async () => {
    // Arrange — day A due as the page opens
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    mountSessionPage(liftersOn, {
      waiting: [finishedBy(0), adasDayBAtFirstLoads()],
      chosenLifters: chosenLiftersStarting(['ada']),
    })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')
    expect(within(dayB).getByText("Save Ada's earlier workout above first.")).toBeDefined()

    // Act — another day A entered before the press, so the record plans day B
    seedDayAWithNoSets(liftersOn, ADA)
    await user.click(within(dayA).getByRole('button', { name: "Save to Ada's record" }))

    // Assert — day A refused, day B now to save
    expect(
      await within(dayA).findByText(/the workout Ada is due has changed/, undefined, SETTLED)
    ).toBeDefined()
    const saveDayB = await within(dayB).findByRole(
      'button',
      { name: "Save to Ada's record" },
      SETTLED
    )
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()

    // Act
    await user.click(saveDayB)

    // Assert — nothing left to save, and the next workout offered
    expect(
      await within(dayB).findByText("Saved to Ada's record.", undefined, SETTLED)
    ).toBeDefined()
    expect(
      await screen.findByRole('heading', { name: 'Next workout: day A' }, SETTLED)
    ).toBeDefined()
    expect(screen.getByRole('button', { name: 'Send to watch' })).toBeDefined()
  })

  it('should stay saved when the check after its save fails to read an earlier one', async () => {
    // Arrange — day A refused, the record having moved past it; day B to save
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    const waiting = [finishedBy(0), adasDayBAtFirstLoads()]
    const navigate = mountSessionPage(liftersOn, { waiting })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')
    expect(within(dayA).getByText(/the workout Ada is due has changed/)).toBeDefined()

    // Act — day B saved, and the check after it fails to read day A
    liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, answerStatus(403))
    await user.click(within(dayB).getByRole('button', { name: "Save to Ada's record" }))

    // Assert
    expect(
      await within(dayA).findByText(
        /still on this phone\. The server answered 403/,
        undefined,
        SETTLED
      )
    ).toBeDefined()
    expect(within(dayB).getByText("Saved to Ada's record.")).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(
      keptAfter(navigate, waiting).waiting.map(({ finishedWorkout }) => finishedWorkout.sessionId)
    ).toStrictEqual([SESSION_ID])
  })

  it("should keep a later workout waiting while the check after the earlier one's save runs", async () => {
    // Arrange — day B's read on the check after day A's save never comes back
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    mountSessionPage(liftersOn, { waiting: [finishedBy(0), adasDayB()] })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')
    liftersOn.answerReadOf(`Procedure/wl-${adasDayB().finishedWorkout.sessionId}-0`, neverAnswer)

    // Act
    await user.click(within(dayA).getByRole('button', { name: "Save to Ada's record" }))

    // Assert — day A written, day B still waiting, not shown as its check before the save found it
    expect(
      await within(dayA).findByText("Saved to Ada's record.", undefined, SETTLED)
    ).toBeDefined()
    expect(within(dayB).getByText("Save Ada's earlier workout above first.")).toBeDefined()
    expect(within(dayB).queryByRole('button', { name: /^Save to/ })).toBeNull()
  })

  it("should check the lifter's workouts again after a save whose answer was lost, and offer the later one", async () => {
    // Arrange — day B waits for day A, whose save is stored with its answer lost
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    const waiting = [finishedBy(0), adasDayB()]
    const navigate = mountSessionPage(liftersOn, { waiting })
    const [dayA, dayB] = await adasWorkouts()
    if (dayA === undefined || dayB === undefined) throw new Error('two workouts of Ada')
    expect(within(dayB).getByText("Save Ada's earlier workout above first.")).toBeDefined()
    liftersOn.answerWritesBy('storingUnanswered')

    // Act
    await user.click(within(dayA).getByRole('button', { name: "Save to Ada's record" }))

    // Assert — day A found on the record, nothing left to remove; day B to save
    expect(
      await within(dayA).findByText("Saved to Ada's record earlier.", undefined, SETTLED)
    ).toBeDefined()
    expect(within(dayA).queryByRole('button', { name: 'Remove from this phone' })).toBeNull()
    const saveDayB = await within(dayB).findByRole(
      'button',
      { name: "Save to Ada's record" },
      SETTLED
    )

    // Act
    liftersOn.answerWritesBy('storing')
    await user.click(saveDayB)
    expect(
      await within(dayB).findByText("Saved to Ada's record.", undefined, SETTLED)
    ).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Done' }))

    // Assert — both forgotten by the phone, each written once
    expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
    expect(liftersOn.submittedBundleTypes).toHaveLength(2)
  })

  it("should be saved though another lifter's program does not decode", async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = serverWithBoth()
    liftersOn.seed({ resourceType: 'PlanDefinition', id: 'pd-broken', status: 'active' })
    mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })

    // Act
    const adas = await saveWorkoutOf(user, 'Ada')

    // Assert
    expect(within(adas).getByText("Saved to Ada's record.")).toBeDefined()
  })

  it("should not be offered to save when one of the lifter's own workouts does not decode", async () => {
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
    expect(screen.queryByRole('button', { name: "Save to Ada's record" })).toBeNull()
    expect(liftersOn.submittedBundleTypes).toStrictEqual([])
  })

  it('should say to sign in elsewhere on a server without the lifter', async () => {
    mountSessionPage(liftersServer(), { waiting: [finishedBy(0)] })
    expect(
      await screen.findByText(/Ada has no Strength program on this server/, undefined, SETTLED)
    ).toBeDefined()
  })

  it('should not be read or written from a page a foreign address opened', async () => {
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

  describe('removed from the phone', () => {
    const REMOVED_STATUS = 'Will be removed from this phone when you send a session or press Done.'

    /** Press the workout's "Remove from this phone", or its "Keep on this phone". */
    const toggleRemoved = async (
      user: ReturnType<typeof userEvent.setup>,
      article: HTMLElement
    ): Promise<void> => {
      await user.click(
        within(article).getByRole('button', { name: /^(Remove from|Keep on) this phone$/ })
      )
    }

    /** Ada's day A again, done two days later under another session: a test run before it was the first. */
    const adasDayAAgain = (): FinishedWorkout.Waiting => {
      const sessionId = 'aaaaaaaaaaaaaaaa'
      const { session, finishedWorkout } = finishedBy(0)
      return {
        session: { ...session, id: sessionId },
        finishedWorkout: {
          ...finishedWorkout,
          sessionId,
          startedAt: STARTED_AT + 2 * 86_400,
          endedAt: STARTED_AT + 2 * 86_400 + 3600,
        },
      }
    }

    it('should forget an unsaved workout removed at Done, writing nothing, and offer the next workout meanwhile', async () => {
      // Arrange
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      const waiting = [finishedBy(0)]
      const navigate = mountSessionPage(liftersOn, {
        waiting,
        chosenLifters: chosenLiftersStarting(['ada']),
      })
      const adas = await workoutOf('Ada')
      expect(mainButtons()).toStrictEqual(["Save to Ada's record"])

      // Act
      await toggleRemoved(user, adas)

      // Assert — said, its reps shown to enter by hand, and the page goes on without it
      expect(within(adas).getByText(REMOVED_STATUS)).toBeDefined()
      expect(rowsOf(adas)[3]).toBe('Barbell Row | 65 lb 5/5/5/5/3')
      expect(within(adas).queryByRole('button', { name: /^Save to/ })).toBeNull()
      expect(await screen.findByRole('button', { name: 'Send to watch' }, SETTLED)).toBeDefined()
      expect(mainButtons()).toStrictEqual(['Done'])

      // Act — kept after all
      await toggleRemoved(user, adas)

      // Assert — as it was
      expect(within(adas).queryByText(REMOVED_STATUS)).toBeNull()
      expect(mainButtons()).toStrictEqual(["Save to Ada's record"])
      expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()

      // Act
      await toggleRemoved(user, adas)
      await user.click(screen.getByRole('button', { name: 'Done' }))

      // Assert
      expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
      expect(liftersOn.submittedBundleTypes).toStrictEqual([])
    })

    it('should keep the sets as changed through a removal, and save them once kept after all', async () => {
      // Arrange — the last row set a rep more
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      mountSessionPage(liftersOn, { waiting: [finishedBy(0)] })
      const adas = await workoutOf('Ada')
      await user.click(within(adas).getByRole('button', { name: 'Barbell Row set 5: 3 reps' }))
      await user.click(within(adas).getByRole('button', { name: 'One rep more' }))

      // Act
      await toggleRemoved(user, adas)

      // Assert — the reps as changed
      expect(rowsOf(adas)[3]).toBe('Barbell Row | 65 lb 5/5/5/5/4')

      // Act
      await toggleRemoved(user, adas)
      await saveWorkoutOf(user, 'Ada')

      // Assert
      expect(within(adas).getByText("Saved to Ada's record.")).toBeDefined()
      expect(setsStored(liftersOn)).toContainEqual({
        id: `wl-${SESSION_ID}-0-2-04`,
        reps: 4,
        isClean: true,
      })
    })

    it("should let the lifter's later workout be saved, and the next offered, while an earlier one is removed", async () => {
      // Arrange
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      const waiting = [finishedBy(0), adasDayAAgain()]
      const navigate = mountSessionPage(liftersOn, {
        waiting,
        chosenLifters: chosenLiftersStarting(['ada']),
      })
      const [testRun, real] = await adasWorkouts()
      if (testRun === undefined || real === undefined) throw new Error('two workouts of Ada')
      expect(within(real).getByText("Save Ada's earlier workout above first.")).toBeDefined()

      // Act
      await toggleRemoved(user, testRun)

      // Assert — the later one to save, and the main button
      expect(within(real).queryByText("Save Ada's earlier workout above first.")).toBeNull()
      expect(mainButtons()).toStrictEqual(["Save to Ada's record"])
      expect(
        screen.getByText('The next workout is shown once the finished workout above is saved.')
      ).toBeDefined()

      // Act — kept after all, then removed again
      await toggleRemoved(user, testRun)
      expect(within(real).getByText("Save Ada's earlier workout above first.")).toBeDefined()
      expect(
        screen.getByText('The next workout is shown once the finished workouts above are saved.')
      ).toBeDefined()
      await toggleRemoved(user, testRun)
      await user.click(within(real).getByRole('button', { name: "Save to Ada's record" }))

      // Assert — the later one saved, the next workout offered, Done the main button
      expect(
        await within(real).findByText("Saved to Ada's record.", undefined, SETTLED)
      ).toBeDefined()
      expect(
        await screen.findByRole('heading', { name: 'Next workout: day B' }, SETTLED)
      ).toBeDefined()
      expect(mainButtons()).toStrictEqual(['Done'])

      // Act
      await user.click(screen.getByRole('button', { name: 'Done' }))

      // Assert — both gone from the phone, only the later one written
      expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
      expect(liftersOn.storedOf('Procedure')).toMatchObject([{ id: 'wl-aaaaaaaaaaaaaaaa-0' }])
    })

    it('should stay saved when an earlier one whose save failed is kept after all', async () => {
      // Arrange — the earlier one's save failed, and it is removed; the later one saved
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      mountSessionPage(liftersOn, { waiting: [finishedBy(0), adasDayAAgain()] })
      const [testRun, real] = await adasWorkouts()
      if (testRun === undefined || real === undefined) throw new Error('two workouts of Ada')
      liftersOn.answerWritesBy('refusing')
      await user.click(within(testRun).getByRole('button', { name: "Save to Ada's record" }))
      expect(await within(testRun).findByText(/Not saved yet/, undefined, SETTLED)).toBeDefined()
      await toggleRemoved(user, testRun)
      liftersOn.answerWritesBy('storing')
      await user.click(within(real).getByRole('button', { name: "Save to Ada's record" }))
      expect(
        await within(real).findByText("Saved to Ada's record.", undefined, SETTLED)
      ).toBeDefined()

      // Act
      await toggleRemoved(user, testRun)

      // Assert
      expect(within(real).getByText("Saved to Ada's record.")).toBeDefined()
      expect(within(real).queryByText("Save Ada's earlier workout above first.")).toBeNull()
    })

    it('should read the record again for the next workout after a save that may have reached it', async () => {
      // Arrange — the next workout shown, and its record cached, while Ada's was removed;
      // the page's own client, which keeps a read fresh for minutes
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      mountSessionPage(liftersOn, {
        waiting: [finishedBy(0)],
        chosenLifters: chosenLiftersStarting(['ada']),
        queryClient: buildSmartQueryClient(),
      })
      const adas = await workoutOf('Ada')
      await toggleRemoved(user, adas)
      expect(
        await screen.findByRole('heading', { name: 'Next workout: day A' }, SETTLED)
      ).toBeDefined()
      await toggleRemoved(user, adas)

      // Act — saved, the answer lost and the check after it unable to read it; then removed again
      liftersOn.answerWritesBy('storingUnanswered')
      liftersOn.answerReadOf(
        `Procedure/wl-${SESSION_ID}-0`,
        answerInTurn(answerStatus(404), answerStatus(403))
      )
      await saveWorkoutOf(user, 'Ada')
      await toggleRemoved(user, adas)

      // Assert — the workout just stored decides the next
      expect(
        await screen.findByRole('heading', { name: 'Next workout: day B' }, SETTLED)
      ).toBeDefined()
    })

    it('should not be removed, nor kept after all, while a save is under way', async () => {
      // Arrange — Grace's removed; Ada's save, whose first read never comes back
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      mountSessionPage(liftersOn, { waiting: [finishedBy(0), finishedBy(1)] })
      const adas = await workoutOf('Ada')
      const graces = await workoutOf('Grace')
      await toggleRemoved(user, graces)
      liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, neverAnswer)

      // Act
      await user.click(within(adas).getByRole('button', { name: "Save to Ada's record" }))

      // Assert
      expect(await within(adas).findByRole('button', { name: 'Saving…' })).toBeDefined()
      expect(within(adas).getByRole('button', { name: 'Remove from this phone' })).toHaveProperty(
        'disabled',
        true
      )
      expect(within(graces).getByRole('button', { name: 'Keep on this phone' })).toHaveProperty(
        'disabled',
        true
      )
      expect(mainButtons()).toStrictEqual(['Saving…'])
    })

    it('should take one whose check failed off the phone, with "Try again" and its warning gone', async () => {
      // Arrange
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      liftersOn.answerReadOf(`Procedure/wl-${SESSION_ID}-0`, answerStatus(403))
      const waiting = [finishedBy(0)]
      const navigate = mountSessionPage(liftersOn, { waiting })
      const warning =
        'Until it is saved, the session offered below may be the workout already done.'
      expect(await screen.findByText(warning, undefined, SETTLED)).toBeDefined()
      expect(mainButtons()).toStrictEqual(['Try again'])

      // Act
      await toggleRemoved(user, await workoutOf('Ada'))

      // Assert
      expect(screen.queryByText(warning)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
      expect(mainButtons()).toStrictEqual(['Done'])

      // Act
      await user.click(screen.getByRole('button', { name: 'Done' }))

      // Assert
      expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
      expect(liftersOn.submittedBundleTypes).toStrictEqual([])
    })

    it('should say one whose save failed may be on the record, and write it no more', async () => {
      // Arrange — the save stored, its answer lost, and the check after it unable to read it
      const user = userEvent.setup()
      const liftersOn = serverWithBoth()
      const waiting = [finishedBy(0)]
      const navigate = mountSessionPage(liftersOn, { waiting })
      await workoutOf('Ada')
      liftersOn.answerWritesBy('storingUnanswered')
      liftersOn.answerReadOf(
        `Procedure/wl-${SESSION_ID}-0`,
        answerInTurn(answerStatus(404), answerStatus(403))
      )
      const adas = await saveWorkoutOf(user, 'Ada')
      expect(mainButtons()).toStrictEqual(['Try saving again'])

      // Act
      await toggleRemoved(user, adas)

      // Assert
      expect(
        within(adas).getByText(
          `${REMOVED_STATUS} The save that failed may have reached Ada's record: look there first.`
        )
      ).toBeDefined()
      expect(mainButtons()).toStrictEqual(['Done'])

      // Act
      await user.click(screen.getByRole('button', { name: 'Done' }))

      // Assert
      expect(keptAfter(navigate, waiting).waiting).toStrictEqual([])
      expect(liftersOn.submittedBundleTypes).toStrictEqual(['transaction'])
    })
  })
})
