import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DerivationPlan, type DerivedObservation } from '@wildflowerhealthio/derivation-core'
import {
  GENERATE_SAVING_LINE,
  RECORD_READING_AGAIN_LINE,
} from '@wildflowerhealthio/derivation-react'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  BASEPATH,
  END_TO_END_TIMEOUT_MILLIS,
  madeOf,
  mountDerivationApp,
  OTHER_PATIENT_ID,
  PATIENT_ID,
  seedSaved,
  serverWithPatients,
  spansOfDay,
  undecodableSpanEntry,
  unendedSpanOn,
} from '../../../derivation-app.test-helpers.ts'
import { periodTextOf, shortValueTextOf } from './rules/$rule/-value-text.ts'

/** A saved night's sleep with its hours changed by hand. */
const changedByHand = (observation: DerivedObservation.Stored): DerivedObservation.Stored => ({
  ...observation,
  valueQuantity:
    observation.valueQuantity === null ? null : { ...observation.valueQuantity, value: 6.5 },
})

/** Each count the rules page shows for Sleep each day, by its label. */
const countsShown = (): Readonly<Record<string, string>> => {
  return Object.fromEntries(
    within(screen.getByLabelText('Counts of Sleep each day'))
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent ?? ''])
  )
}

/**
 * The rules page, `/patients/$patientId`: each rule's counts for the
 * patient, and `derivation-react`'s notice with Generate, over the in-memory
 * FHIR server (see `derivation-app.test-helpers.ts`).
 */
describe('The rules page', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should show the counts of the plan the core makes of the same record', async () => {
    const server = serverWithPatients()
    const savedNight = spansOfDay('2026-12-02')
    const changedNight = spansOfDay('2026-12-03')
    const newNight = spansOfDay('2026-12-04')
    const goneNight = spansOfDay('2026-11-30')
    for (const span of [...savedNight, ...changedNight, ...newNight, unendedSpanOn('2026-12-04')])
      server.seed(span)
    seedSaved(server, madeOf(savedNight))
    seedSaved(server, madeOf(changedNight).slice(0, 1), changedByHand)
    seedSaved(server, madeOf(goneNight))
    const plan = DerivationPlan.make(
      [
        ...[...madeOf(savedNight), ...madeOf(goneNight)].map(
          ({ observation }): DerivedObservation.Stored => observation
        ),
        ...madeOf(changedNight)
          .slice(0, 1)
          .map(({ observation }) => changedByHand(observation)),
      ],
      madeOf([...savedNight, ...changedNight, ...newNight])
    )

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    await waitFor(() => {
      expect(countsShown()).toEqual({
        'New values': String(plan.new.length),
        'Updated values': String(plan.updated.length),
        'Withdrawn values': String(plan.orphaned.length),
        'Current values': String(plan.current.length),
        'Sleep spans from the watch left out or unreadable': '1',
      })
    })
    expect(
      [plan.new, plan.updated, plan.orphaned, plan.current].map(({ length }) => length)
    ).toEqual([7, 1, 4, 4])
    expect(screen.getByRole('link', { name: 'Sleep each day' }).getAttribute('href')).toBe(
      `/derivation/patients/${PATIENT_ID}/rules/sleep-per-day`
    )
    expect(screen.getByText('Version 1')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDefined()
    expect(screen.getAllByRole('heading', { name: 'Sleep each day' })).toHaveLength(1)
  })

  it('should withhold Generate, saying why, over sources that did not arrive whole', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-02')) server.seed(span)
    server.seed(undecodableSpanEntry)

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    expect(
      await screen.findByText(
        '1 entry found with the sleep spans from the watch could not be read at all, so nothing can be saved yet: saving without it could shorten or withdraw values.'
      )
    ).toBeDefined()
    expect(countsShown()).toEqual({
      'New values': '4',
      'Updated values': '0',
      'Withdrawn values': '0',
      'Current values': '0',
      'Sleep spans from the watch left out or unreadable': '1',
    })
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull()
  })

  it('should count nothing and offer nothing once what is saved is current', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    await waitFor(() => {
      expect(countsShown()).toEqual({
        'New values': '0',
        'Updated values': '0',
        'Withdrawn values': '0',
        'Current values': '4',
        'Sleep spans from the watch left out or unreadable': '0',
      })
    })
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull()
  })

  it('should dim the counts while Generate saves, said by the notice alone', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-02')) server.seed(span)
    mountDerivationApp(server, `patients/${PATIENT_ID}`)
    const counts = (): HTMLElement => screen.getByLabelText('Counts of Sleep each day')
    await waitFor(() => {
      expect(countsShown()['New values']).toBe('4')
    })
    const releaseSearches = server.holdSearches()

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(() => {
      expect(counts().closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('true')
    })
    expect(screen.getAllByText(GENERATE_SAVING_LINE)).toHaveLength(1)
    expect(
      screen
        .queryAllByText(RECORD_READING_AGAIN_LINE)
        .every((line) => line.closest('section[aria-label="Sleep each day"]') !== null)
    ).toBe(true)

    releaseSearches()

    await waitFor(() => {
      expect(counts().closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('false')
    })
  })

  it("should show nothing of the first patient's Generate on the next patient's page", async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-02')) server.seed(span)
    mountDerivationApp(server, `patients/${PATIENT_ID}`)
    await waitFor(() => {
      expect(countsShown()['New values']).toBe('4')
    })
    const releaseSearches = server.holdSearches()
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    expect(await screen.findByText(GENERATE_SAVING_LINE)).toBeDefined()

    window.history.pushState(null, '', `${BASEPATH}patients/${OTHER_PATIENT_ID}`)
    window.dispatchEvent(new PopStateEvent('popstate'))

    expect(await screen.findByText(/Grace Hopper/u)).toBeDefined()
    releaseSearches()
    // The second patient's page is read before anything is said absent of it.
    await waitFor(() => {
      expect(countsShown()).toEqual({
        'New values': '0',
        'Updated values': '0',
        'Withdrawn values': '0',
        'Current values': '0',
        'Sleep spans from the watch left out or unreadable': '0',
      })
    })
    expect(server.transactions).toHaveLength(1)
    expect(screen.queryByText(/Ada Lovelace/u)).toBeNull()
    expect(screen.queryByText(GENERATE_SAVING_LINE)).toBeNull()
    expect(screen.queryByText(/saved to the server/iu)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull()
  })

  it('should say once, in the notice, that only the new value an unread saved entry names by id was not found, and the rest are not yet saved', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-09')) server.seed(span)
    const [saved] = madeOf(spansOfDay('2026-12-09'))
    if (saved === undefined) throw new Error('a night makes values')
    server.seed({
      ...Schema.encodeSync(Observation.Schema)(saved.observation),
      status: 'half-saved',
    })

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    await waitFor(() => {
      expect(countsShown()['New values']).toBe('4')
    })
    expect(
      screen.getAllByText(
        '1 new value was not found on the server. 1 entry there could not be read; if it is that value, saving replaces it. 3 new values are not yet saved to the server.'
      )
    ).toHaveLength(1)
    expect(screen.queryByText(/may already be saved/u)).toBeNull()
  })
})

/** The newest day in words, above the counts, by its heading's text. */
const latestDayShown = async (): Promise<HTMLElement> => {
  const heading = await screen.findByRole('heading', { name: /^Most recent day: / })
  const section = heading.closest('section')
  if (section === null) throw new Error('no section around the newest day')
  return section
}

describe('The rules page, the newest day in words', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  /** The night's sleep the rule makes of `day`'s spans, as the summary words it. */
  const nightShownOf = (day: string): string => {
    const night = madeOf(spansOfDay(day))[0]?.observation
    if (night === undefined) throw new Error(`no night made of ${day}`)
    return `Night's sleep: ${shortValueTextOf(night)}, ${periodTextOf(night.effectivePeriod ?? null)}`
  }

  it('should say what the rule found on the newest night before Generate, and that it is saved after', async () => {
    const server = serverWithPatients()
    for (const span of [...spansOfDay('2026-12-03'), ...spansOfDay('2026-12-04')]) server.seed(span)

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    const before = await latestDayShown()
    expect([
      within(before).getByRole('heading').textContent,
      within(before)
        .getByText(/^Night's sleep: /)
        .closest('p')?.textContent,
      within(before).queryByText('Found, not saved yet.') !== null,
      within(before)
        .getByRole('link', { name: 'See Friday, 4 December 2026' })
        .getAttribute('href'),
    ]).toEqual([
      'Most recent day: Friday, 4 December 2026',
      nightShownOf('2026-12-04'),
      true,
      `/derivation/patients/${PATIENT_ID}/rules/sleep-per-day/2026-12-04`,
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(async () => {
      expect(within(await latestDayShown()).queryByText('Saved in the record.')).not.toBeNull()
    })
    expect(within(await latestDayShown()).getByRole('heading').textContent).toBe(
      'Most recent day: Friday, 4 December 2026'
    )
  })

  it('should say a value saved saying something else is saved differently', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-03')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    seedSaved(server, madeOf(night).slice(0, 1), changedByHand)

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    expect(within(await latestDayShown()).queryByText('Found; saved differently.')).not.toBeNull()
  })

  it('should pass over a newer day whose saved value is withdrawn', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-03')) server.seed(span)
    seedSaved(server, madeOf(spansOfDay('2026-12-03')))
    seedSaved(server, madeOf(spansOfDay('2026-12-04')), (observation) => ({
      ...observation,
      status: 'entered-in-error',
    }))

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    const shown = await latestDayShown()
    expect([
      within(shown).getByRole('heading').textContent,
      within(shown)
        .getByText(/^Night's sleep: /)
        .closest('p')?.textContent,
      within(shown).queryByText('Saved in the record.') !== null,
    ]).toEqual(['Most recent day: Thursday, 3 December 2026', nightShownOf('2026-12-03'), true])
  })

  it('should not say a value is unsaved while a saved entry that may be it could not be read', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-09')) server.seed(span)
    const [night] = madeOf(spansOfDay('2026-12-09'))
    if (night === undefined) throw new Error('a night makes values')
    // The night's sleep saved in a form no reader can decode.
    server.seed({
      ...Schema.encodeSync(Observation.Schema)(night.observation),
      status: 'half-saved',
    })

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    const shown = await latestDayShown()
    expect(
      within(shown).queryByText(
        'Found. Not found on the server; 1 entry there could not be read and may be this value.'
      )
    ).not.toBeNull()
  })

  it('should say that nothing is worked out, not show a zero, when the record holds no sleep', async () => {
    const server = serverWithPatients()

    mountDerivationApp(server, `patients/${PATIENT_ID}`)

    expect(await screen.findByText('Nothing is worked out for any day yet.')).toBeDefined()
    expect(screen.queryByRole('heading', { name: /^Most recent day: / })).toBeNull()
  })
})
