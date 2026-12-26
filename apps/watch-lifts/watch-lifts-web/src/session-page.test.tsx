import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { answerStatus } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Load } from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  ADA,
  GRACE,
  liftersServer,
  MARY,
  seedLifterDueDayB,
  seedPatient,
  seedStartedLifter,
} from './lifters-server.test-helpers.ts'
import {
  chosenLiftersStarting,
  mountSessionPage,
  sessionHandedBack,
} from './session-page.test-helpers.ts'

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

/** The line the list of people is folded under. */
const whoIsLifting = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(name, { selector: 'summary' }, READ)

/**
 * Whether the list of people to choose from is there and unfolded. Read off
 * the `details`: jsdom does not hide what a closed one holds.
 */
const isPeopleListOpen = (): boolean =>
  screen.queryByRole('group', { name: 'Choose one or two people.' })?.closest('details')?.open ??
  false

/** The rows of the session headed `heading`, as text: `Squat | 45 lb 5 × 5 | 45 lb 5 × 5`. */
const sessionRows = async (heading: string): Promise<readonly string[]> => {
  const session = (await screen.findByRole('heading', { name: heading }, READ)).closest('article')
  if (session === null) throw new Error(`no session headed ${heading}`)
  return within(session)
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' | '))
}

describe('SessionPage', { timeout: PAGE_TIMEOUT_MILLIS }, () => {
  it('should show the session the two lifters chosen make and send it to the watch', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const navigate = mountSessionPage(liftersOn)

    // Act
    await user.click(await lifterCheckbox('Grace Hopper'))
    await user.click(await lifterCheckbox('Ada Lovelace'))

    // Assert — one list of exercises, a column per lifter under the name the watch shows
    expect(await sessionRows('Next workout: day A')).toStrictEqual([
      'Exercise | Grace | Ada',
      'Squat | 45 lb 5 × 5 | 45 lb 5 × 5',
      'Bench Press | 45 lb 5 × 5 | 45 lb 5 × 5',
      'Barbell Row | 65 lb 5 × 5 | 65 lb 5 × 5',
    ])
    expect(
      screen.getByText(/The loads are on a 45 lb bar, the usual bar for loads in pounds/)
    ).toBeDefined()

    // Act
    await user.click(screen.getByRole('button', { name: 'Send to watch' }))

    // Assert — the session in the order chosen, as PebbleKit JS keeps it
    const session = sessionHandedBack(navigate)
    expect(session?.lifters).toStrictEqual([
      { name: 'Grace', patientId: 'grace' },
      { name: 'Ada', patientId: 'ada' },
    ])
    expect(session?.exercises[0]).toStrictEqual({
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 45, sets: 5, reps: 5, exerciseRequestId: 'sr-grace-squat' },
        { load: 45, sets: 5, reps: 5, exerciseRequestId: 'sr-ada-squat' },
      ],
    })
    expect(session?.barWeight).toBe(45)
    expect(navigate).toHaveBeenCalledOnce()
  })

  it('should mint another session id at every send', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    const navigate = mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada']) })
    const send = await screen.findByRole('button', { name: 'Send to watch' }, READ)

    // Act
    await user.click(send)
    const first = sessionHandedBack(navigate)?.id
    await user.click(send)
    const second = sessionHandedBack(navigate)?.id

    // Assert
    expect(Session.isId(first)).toBe(true)
    expect(Session.isId(second)).toBe(true)
    expect(second).not.toBe(first)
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

  it('should name the lifters last chosen on this device in one line, with the send the main button', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada', 'grace']) })

    // Assert
    const send = await screen.findByRole('button', { name: 'Send to watch' }, READ)
    expect(send.classList).toContain('filled')
    const lifters = await whoIsLifting('Lifting: Ada Lovelace and Grace Hopper')
    expect(within(lifters).getByText('Change')).toBeDefined()
    expect(isPeopleListOpen()).toBe(false)
  })

  it('should open the list with nobody remembered, and keep it open for a second lifter', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)

    // Act
    mountSessionPage(liftersOn)

    // Assert
    expect(await whoIsLifting('Who is lifting?')).toBeDefined()
    expect(isPeopleListOpen()).toBe(true)

    // Act
    await user.click(await lifterCheckbox('Ada Lovelace'))

    // Assert
    expect(await whoIsLifting('Lifting: Ada Lovelace')).toBeDefined()
    expect(isPeopleListOpen()).toBe(true)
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

    // Assert — their workouts read with no tap
    expect(await screen.findByRole('button', { name: 'Send to watch' }, READ)).toBeDefined()

    // Act
    await user.click(await whoIsLifting(/^Lifting: /))

    // Assert
    expect(isPeopleListOpen()).toBe(true)
    expect((await lifterCheckbox('Grace Hopper')).checked).toBe(true)
    expect((await lifterCheckbox('Ada Lovelace')).checked).toBe(true)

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
    expect(sessionHandedBack(navigate)?.lifters).toStrictEqual([{ name: 'Ada', patientId: 'ada' }])
  })

  it('should say the program could not be read, not that there is none, when the weights name a program the server lacks', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA, { withoutProgram: true })

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada']) })

    // Assert
    expect(
      await screen.findByText(
        /Ada Lovelace has weights on their record, but the program they belong to could not be read/,
        {},
        READ
      )
    ).toBeDefined()
    expect(screen.queryByText(/has no program/)).toBeNull()
    expect(screen.queryByText(/Start one/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
  })

  it('should list each person as the patient picker does: by name with the birth date, or as having no name', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, { ...ADA, birthDate: '1815-12-10' })
    liftersOn.seed({ resourceType: 'Patient', id: 'nameless' })

    // Act
    mountSessionPage(liftersOn)

    // Assert
    expect(await lifterCheckbox('Ada Lovelace born 1815-12-10')).toBeDefined()
    expect(await lifterCheckbox('No name on record')).toBeDefined()
  })

  it('should say how many people could not be read, beside those listed and in place of "No patients"', async () => {
    // Arrange — a birth date that is no date, which does not decode
    const unreadable = { resourceType: 'Patient', birthDate: 'last spring' }
    const onlyUnreadable = liftersServer()
    onlyUnreadable.seed({ ...unreadable, id: 'unreadable-1' })
    const oneOfThree = liftersServer()
    oneOfThree.seed({ ...unreadable, id: 'unreadable-1' })
    oneOfThree.seed({ ...unreadable, id: 'unreadable-2' })
    seedPatient(oneOfThree, ADA)

    // Act
    mountSessionPage(onlyUnreadable)

    // Assert
    expect(
      await screen.findByText(
        '1 person on this server could not be read, so they are not listed.',
        {},
        READ
      )
    ).toBeDefined()
    expect(screen.queryByText('No patients on this server.')).toBeNull()

    // Act
    cleanup()
    mountSessionPage(oneOfThree)

    // Assert
    expect(await lifterCheckbox('Ada Lovelace')).toBeDefined()
    expect(
      screen.getByText('2 people on this server could not be read, so they are not listed.')
    ).toBeDefined()
  })

  it('should read a remembered lifter the first page of patients does not list, and keep them when the other changes', async () => {
    // Arrange: one patient to a page, in the order seeded.
    const user = userEvent.setup()
    const liftersOn = liftersServer({ patientPageSize: 1 })
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    seedStartedLifter(liftersOn, MARY)
    const chosenLifters = chosenLiftersStarting(['mary', 'ada'])

    // Act
    mountSessionPage(liftersOn, { chosenLifters })

    // Assert — both remembered lifters chosen and in the session, Mary read by id
    expect((await sessionRows('Next workout: day A'))[0]).toBe('Exercise | Mary | Ada')
    await user.click(await whoIsLifting(/^Lifting: Mary Somerville and Ada Lovelace/))
    expect((await lifterCheckbox('Mary Somerville')).checked).toBe(true)
    expect(screen.queryByRole('checkbox', { name: 'Grace Hopper' })).toBeNull()

    // Act
    await user.click(await lifterCheckbox('Ada Lovelace'))

    // Assert — Mary, never listed, is still remembered
    expect(chosenLifters.remembered).toStrictEqual([['mary']])
  })

  it('should say a remembered lifter this server does not have was left out, and name whose session the other one is', async () => {
    // Arrange
    const user = userEvent.setup()
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const chosenLifters = chosenLiftersStarting(['ada', 'someone-elsewhere'])

    // Act
    mountSessionPage(liftersOn, { chosenLifters })

    // Assert
    expect(
      await screen.findByText(
        'A lifter chosen last time was not found on this server, so they are left out.',
        {},
        READ
      )
    ).toBeDefined()
    expect(await sessionRows('Ada Lovelace: day A')).toHaveLength(4)
    expect(
      screen.getByRole('button', { name: "Send Ada Lovelace's workout only" }).classList
    ).not.toContain('filled')

    // Assert — the list is open to choose someone in their place
    expect(isPeopleListOpen()).toBe(true)

    // Act — the place the missing lifter held is free
    await user.click(await lifterCheckbox('Grace Hopper'))

    // Assert
    expect(chosenLifters.remembered).toStrictEqual([['ada', 'grace']])
    expect(isPeopleListOpen()).toBe(true)
    expect(
      (await screen.findByRole('button', { name: 'Send to watch' }, READ)).classList
    ).toContain('filled')
  })

  it('should open the list when a remembered lifter could not be read, and name whose session the other one is', async () => {
    // Arrange — Grace on the second page of patients, so read by id
    const liftersOn = liftersServer({ patientPageSize: 1 })
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    liftersOn.answerReadOf('Patient/grace', answerStatus(500))

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada', 'grace']) })

    // Assert
    expect(
      await screen.findByText(/^Could not load a lifter chosen last time: /, {}, READ)
    ).toBeDefined()
    expect(isPeopleListOpen()).toBe(true)
    expect(await sessionRows('Ada Lovelace: day A')).toHaveLength(4)
    expect(
      screen.getByRole('button', { name: "Send Ada Lovelace's workout only" }).classList
    ).not.toContain('filled')
  })

  it('should tell a lifter from another of the same name by birth date', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, { ...ADA, birthDate: '1815-12-10' })
    seedStartedLifter(liftersOn, { ...ADA, patientId: 'other-ada', birthDate: '1990-01-02' })
    seedStartedLifter(liftersOn, { ...GRACE, birthDate: '1906-12-09' })

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada', 'grace']) })

    // Assert
    expect(
      await whoIsLifting('Lifting: Ada Lovelace (born 1815-12-10) and Grace Hopper')
    ).toBeDefined()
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

  it('should offer two lifters due different days each their own, not one day for both', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedLifterDueDayB(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE)
    const navigate = mountSessionPage(liftersOn, {
      chosenLifters: chosenLiftersStarting(['ada', 'grace']),
    })

    // Assert — each lifter's own session shown, the difference said above the sends
    expect(await sessionRows('Ada Lovelace: day B')).toStrictEqual([
      'Exercise | Ada',
      'Squat | 45 lb 5 × 5',
      'Overhead Press | 45 lb 5 × 5',
      'Deadlift | 95 lb 1 × 5',
    ])
    expect(await sessionRows('Grace Hopper: day A')).toHaveLength(4)
    expect(
      await screen.findByText(/These lifters are due different workouts/, {}, READ)
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Send to watch' })).toBeNull()
    const sendAdas = screen.getByRole('button', { name: "Send Ada Lovelace's workout only" })
    const sendGraces = screen.getByRole('button', { name: "Send Grace Hopper's workout only" })

    // Assert — neither is put forward over the other
    expect(
      [sendAdas, sendGraces].map(({ classList }) => classList.contains('filled'))
    ).toStrictEqual([false, false])

    // Act
    await userEvent.click(sendGraces)

    // Assert
    expect(sessionHandedBack(navigate)?.lifters).toStrictEqual([
      { name: 'Grace', patientId: 'grace' },
    ])
  })

  it('should refuse, in plain words, a load the watch cannot carry in halves, and offer no send', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA, {
      startingLoads: {
        squat: made(Load.make({ value: 46.25, unit: '[lb_av]' })),
        'bench-press': made(Load.make({ value: 45, unit: '[lb_av]' })),
        'barbell-row': made(Load.make({ value: 65, unit: '[lb_av]' })),
        'overhead-press': made(Load.make({ value: 45, unit: '[lb_av]' })),
        deadlift: made(Load.make({ value: 95, unit: '[lb_av]' })),
      },
    })

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada']) })

    // Assert
    expect(
      await screen.findByText(
        "The watch takes loads in whole and half units, and these are neither: Ada's Squat (46.25 lb). Change them in Strength, then open this page again.",
        {},
        READ
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('should refuse two lifters whose loads are in different units, naming the loads off the bar', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    seedStartedLifter(liftersOn, GRACE, { inKilograms: true })

    // Act
    mountSessionPage(liftersOn, { chosenLifters: chosenLiftersStarting(['ada', 'grace']) })

    // Assert
    expect(
      await screen.findByText(
        /^The watch takes one unit for the bar, and these loads are not all in pounds: Grace's Squat \(20 kg\), Grace's Bench Press \(20 kg\), Grace's Barbell Row \(30 kg\)\. To send one lifter's workout alone, choose only that lifter\./,
        {},
        READ
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
  })

  it('should load a lifter in kilograms onto the usual bar for kilograms, and say so', async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, GRACE, { inKilograms: true })

    // Act
    const navigate = mountSessionPage(liftersOn, {
      chosenLifters: chosenLiftersStarting(['grace']),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Send to watch' }, READ))

    // Assert
    expect(
      screen.getByText(/The loads are on a 20 kg bar, the usual bar for loads in kilograms/)
    ).toBeDefined()
    expect(sessionHandedBack(navigate)).toMatchObject({ unit: 'kg', barWeight: 20 })
  })

  it("should show a failed read of a lifter's training as such, and offer no session", async () => {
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
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('should refuse to send a workout anywhere but the Pebble app', () => {
    // Act
    mountSessionPage(liftersServer(), { returnTo: 'https://elsewhere.example/#' })

    // Assert
    expect(screen.getByText(/not the Pebble app/)).toBeDefined()
    expect(screen.queryByRole('group')).toBeNull()
  })
})
