import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  ADA,
  chosenLiftersStarting,
  GRACE,
  handedOff,
  liftersServer,
  MARY,
  mountSessionPage,
  OPENED_WEIGHTS,
  seedLifterDueDayB,
  seedPatient,
  seedStartedLifter,
} from './lifters-server.test-helpers.ts'

/**
 * How long one test may take: generous, since a file's first test also pays
 * for loading and first rendering the page, and the files run side by side.
 */
const PAGE_TIMEOUT_MILLIS = 30_000

/** How long a read may take to land on a loaded runner. */
const READ = { timeout: 10_000 }

afterEach(() => {
  cleanup()
})

/** The checkbox that chooses the lifter named `name`, once the patients are listed. */
const lifterCheckbox = (name: string): Promise<HTMLInputElement> =>
  screen.findByRole<HTMLInputElement>('checkbox', { name }, READ)

/** The rows of the workout headed `heading`, as text: `Squat 45 lb 5 × 5`. */
const workoutRows = async (heading: string): Promise<readonly string[]> => {
  const workout = (await screen.findByRole('heading', { name: heading }, READ)).closest('article')
  if (workout === null) throw new Error(`no workout headed ${heading}`)
  return within(workout)
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' '))
}

describe('SessionPage', { timeout: PAGE_TIMEOUT_MILLIS }, () => {
  it('should show the workout due for the two lifters chosen and send both to the watch', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const navigate = mountSessionPage(liftersOn)

    // Act
    await user.click(await lifterCheckbox('Grace Hopper'))
    await user.click(await lifterCheckbox('Ada Lovelace'))

    // Assert — each lifter's day, loads and sets × reps
    expect(await workoutRows('Grace Hopper: A')).toStrictEqual([
      'Squat 45 lb 5 × 5',
      'Bench Press 45 lb 5 × 5',
      'Barbell Row 65 lb 5 × 5',
    ])
    expect(await workoutRows('Ada Lovelace: A')).toHaveLength(3)

    // Act
    await user.click(screen.getByRole('button', { name: 'Send to watch' }))

    // Assert — the session in the order chosen, beside the weights the page was opened with
    const { weights, session } = handedOff(navigate)
    expect(weights).toStrictEqual(OPENED_WEIGHTS.weights)
    expect(session.lifters.map(({ patientId, dayLabel }) => [patientId, dayLabel])).toStrictEqual([
      ['grace', 'A'],
      ['ada', 'A'],
    ])
    expect(session.lifters[0]?.exercises[0]).toStrictEqual({
      exerciseId: 'squat',
      name: 'Squat',
      load: { value: 45, unit: '[lb_av]' },
      sets: 5,
      reps: 5,
      serviceRequestId: 'sr-grace-squat',
      consecutiveFailures: 0,
    })
  })

  it('should read with the granted token, on the server the sign-in named', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)

    // Act
    mountSessionPage(liftersOn)
    await lifterCheckbox('Ada Lovelace')

    // Assert
    expect(
      liftersOn.server.requests.map((request) => request.headers['authorization'])
    ).toStrictEqual(['Bearer lifters-token'])
  })

  it('should start from the lifters last chosen on this device, and keep each change', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const chosenLifters = chosenLiftersStarting(['grace', 'ada'])

    // Act
    mountSessionPage(liftersOn, { chosenLifters })

    // Assert — both chosen with no tap, their workouts read
    expect((await lifterCheckbox('Grace Hopper')).checked).toBe(true)
    expect((await lifterCheckbox('Ada Lovelace')).checked).toBe(true)
    expect(await screen.findByRole('button', { name: 'Send to watch' }, READ)).toBeDefined()

    // Act
    await user.click(await lifterCheckbox('Grace Hopper'))

    // Assert
    expect(chosenLifters.remembered).toStrictEqual([['ada']])
  })

  it('should let no third lifter be chosen once two are', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    seedStartedLifter(liftersOn, MARY)
    mountSessionPage(liftersOn)

    // Act
    await user.click(await lifterCheckbox('Ada Lovelace'))
    await user.click(await lifterCheckbox('Grace Hopper'))

    // Assert
    expect((await lifterCheckbox('Mary Somerville')).disabled).toBe(true)
    expect((await lifterCheckbox('Ada Lovelace')).disabled).toBe(false)
  })

  it('should point a lifter with no program to Strength, and offer the other alone', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedPatient(liftersOn, GRACE)
    const navigate = mountSessionPage(liftersOn, {
      chosenLifters: chosenLiftersStarting(['ada', 'grace']),
    })

    // Assert
    const refusal = await screen.findByText(/Grace Hopper has no program on their record/, {}, READ)
    expect(within(refusal).getByRole('link', { name: 'Strength' }).getAttribute('href')).toBe(
      'https://strength.wildflowerhealth.io/'
    )
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()

    // Act
    await userEvent.click(
      await screen.findByRole('button', { name: "Send Ada Lovelace's workout only" }, READ)
    )

    // Assert
    expect(handedOff(navigate).session.lifters.map(({ patientId }) => patientId)).toStrictEqual([
      'ada',
    ])
  })

  it('should say which exercise has no current weight, and offer no send for that lifter', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA, { withoutRequestAt: 'bench-press' })

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada']) })

    // Assert
    expect(
      await screen.findByText(
        /Ada Lovelace's workout can't be sent: Bench Press has no current weight\./,
        {},
        READ
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
  })

  it('should offer two lifters due different workouts each their own, not one day for both', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const navigate = mountSessionPage(liftersOn, {
      chosenLifters: chosenLiftersStarting(['ada', 'grace']),
    })

    // Assert — both shown, the difference said above the sends
    expect(await workoutRows('Ada Lovelace: B')).toStrictEqual([
      'Squat 45 lb 5 × 5',
      'Overhead Press 45 lb 5 × 5',
      'Deadlift 95 lb 1 × 5',
    ])
    expect(await workoutRows('Grace Hopper: A')).toHaveLength(3)
    expect(
      await screen.findByText(/These lifters are due different workouts/, {}, READ)
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()
    expect(screen.getByRole('button', { name: "Send Ada Lovelace's workout only" })).toBeDefined()

    // Act
    await userEvent.click(screen.getByRole('button', { name: "Send Grace Hopper's workout only" }))

    // Assert
    expect(
      handedOff(navigate).session.lifters.map(({ patientId, dayLabel }) => [patientId, dayLabel])
    ).toStrictEqual([['grace', 'A']])
  })

  it("should show a failed read of a lifter's training as such, and offer no send", async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    liftersOn.failTrainingOf('grace')

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada', 'grace']) })

    // Assert
    expect(
      await screen.findByText(/^Could not load Grace Hopper's training: /, {}, READ)
    ).toBeDefined()
    expect(await workoutRows('Ada Lovelace: A')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
  })

  it('should refuse to send a workout anywhere but the Pebble app', () => {
    // Act
    mountSessionPage(liftersServer(), { returnTo: 'https://elsewhere.example/#' })

    // Assert
    expect(screen.getByText(/not the Pebble app/)).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Who is lifting?' })).toBeNull()
  })
})
