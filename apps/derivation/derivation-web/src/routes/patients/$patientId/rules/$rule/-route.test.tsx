import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import {
  GENERATE_SAVING_LINE,
  RECORD_READING_AGAIN_LINE,
} from '@wildflowerhealthio/derivation-react'
import { literalReferenceOf, Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  END_TO_END_TIMEOUT_MILLIS,
  madeOf,
  mountDerivationApp,
  OTHER_PATIENT_ID,
  PATIENT_ID,
  seedSaved,
  serverWithPatients,
  spansOfDay,
  storedSpansOf,
  undecodableSpanEntry,
  unendedSpanOn,
  wireSpanAt,
} from '../../../../../derivation-app.test-helpers.ts'

const RULE_ROUTE = `patients/${PATIENT_ID}/rules/sleep-per-day`

/** The table of the month shown. */
const monthTable = (): HTMLElement => screen.getByRole('table', { name: /^[A-Z][a-z]+ \d{4}$/u })

/** Each day of the month shown, as its date and its state. */
const daysShown = (): ReadonlyArray<readonly [string, string]> =>
  within(monthTable())
    .getAllByRole('row')
    .slice(1)
    .map((row) => [
      within(row).getByRole('rowheader').textContent ?? '',
      row.querySelector('[class*="state-tag"]')?.textContent ?? '',
    ])

/** The cells of the row headed `day` in the month shown, the state's first. */
const cellsOf = (day: string): ReadonlyArray<string | null> =>
  within(within(monthTable()).getByRole('rowheader', { name: day }).closest('tr') ?? document.body)
    .getAllByRole('cell')
    .map((cell) => cell.textContent)

/** The page's lines saying it may be out of date, and whether each is the notice's. */
const staleLines = (inNotice: boolean): ReadonlyArray<string | null> =>
  screen
    .queryAllByRole('status')
    .filter(
      (line) =>
        (line.closest('section[aria-label="Sleep each day"]') !== null) === inNotice &&
        [RECORD_READING_AGAIN_LINE, GENERATE_SAVING_LINE].includes(line.textContent ?? '')
    )
    .map((line) => line.textContent)

const staleLinesInNotice = (): ReadonlyArray<string | null> => staleLines(true)
const staleLinesOutsideNotice = (): ReadonlyArray<string | null> => staleLines(false)

/** Every day from `first` for `count` days, as `2026-12-26`. */
const daysFrom = (first: string, count: number): ReadonlyArray<string> =>
  Arr.makeBy(count, (offset) =>
    DateTime.formatIsoDateUtc(
      DateTime.add(DateTime.unsafeMake(`${first}T12:00:00Z`), { days: offset })
    )
  )

/**
 * A rule's page, `/patients/$patientId/rules/$rule`: the plan a month at a
 * time, filtered by state, Generate, and what was left out, over the
 * in-memory FHIR server (see `derivation-app.test-helpers.ts`).
 */
describe("A rule's page", { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should list each day of the newest month newest first, in the worst state of its values', async () => {
    const server = serverWithPatients()
    const savedNight = spansOfDay('2026-12-02')
    for (const span of [...savedNight, ...spansOfDay('2026-12-03')]) server.seed(span)
    seedSaved(server, madeOf(savedNight))
    seedSaved(server, madeOf(spansOfDay('2026-11-30')))

    mountDerivationApp(server, RULE_ROUTE)

    await waitFor(() => {
      expect(daysShown()).toEqual([
        ['Thu 3 Dec', 'new'],
        ['Wed 2 Dec', 'current'],
      ])
    })
    expect(screen.getByRole('table', { name: 'December 2026' })).toBeDefined()
    expect(
      within(monthTable())
        .getAllByRole('columnheader')
        .map((header) => header.textContent)
    ).toEqual(['Day', 'State', "Night's sleep", "Night's restful sleep", 'Daytime sleep', 'Naps'])
    expect(cellsOf('Thu 3 Dec')).toEqual([
      'new',
      'not saved → 8 h',
      'not saved → 2 h',
      'not saved → 30 min',
      'not saved → 1',
    ])
    expect(cellsOf('Wed 2 Dec')).toEqual(['current', '8 h', '2 h', '30 min', '1'])
    expect(screen.getByRole('link', { name: 'Thu 3 Dec' }).getAttribute('href')).toBe(
      `/derivation/${RULE_ROUTE}/2026-12-03`
    )
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDefined()
    expect(screen.getAllByRole('heading', { name: 'Sleep each day' })).toHaveLength(1)
    expect(
      screen.getByText(
        'Version 1. Night: 20:00 the evening before to 12:00. Daytime: 12:00 to 20:00. Eastern time (America/New_York).'
      )
    ).toBeDefined()

    fireEvent.click(screen.getByRole('link', { name: 'Earlier: November 2026' }))

    await waitFor(() => {
      expect(daysShown()).toEqual([['Mon 30 Nov', 'withdrawn']])
    })
    expect(cellsOf('Mon 30 Nov')).toEqual([
      'withdrawn',
      '8 h → withdrawn',
      '2 h → withdrawn',
      '30 min → withdrawn',
      '1 → withdrawn',
    ])
    expect(window.location.search).toBe('?month=2026-11')
    expect(screen.getByRole('link', { name: 'Later: December 2026' })).toBeDefined()
  })

  it('should count and show the days with a value in a state, keeping the month, and say so when there are none', async () => {
    const server = serverWithPatients()
    const changedNight = spansOfDay('2026-11-29')
    for (const span of [...spansOfDay('2026-12-03'), ...changedNight]) server.seed(span)
    seedSaved(server, madeOf(spansOfDay('2026-11-30')))
    seedSaved(server, madeOf(changedNight).slice(0, 1), (observation) => ({
      ...observation,
      valueQuantity:
        observation.valueQuantity === null ? null : { ...observation.valueQuantity, value: 6.5 },
    }))
    mountDerivationApp(server, `${RULE_ROUTE}?month=2026-11`)
    await screen.findByRole('table', { name: 'November 2026' })

    expect(
      screen.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)
    ).toEqual([
      'All days (3)',
      'Days with a withdrawn value (1)',
      'Days with an updated value (1)',
      'Days with a new value (2)',
      'Days with every value current (0)',
    ])

    fireEvent.click(screen.getByRole('radio', { name: 'Days with a new value (2)' }))

    await waitFor(() => {
      expect(daysShown()).toEqual([['Sun 29 Nov', 'updated']])
    })
    expect(new URLSearchParams(window.location.search).get('month')).toBe('2026-11')
    expect(new URLSearchParams(window.location.search).get('state')).toBe('new')

    fireEvent.click(screen.getByRole('radio', { name: 'Days with every value current (0)' }))

    expect(await screen.findByText('No day has every value current.')).toBeDefined()
  })

  it('should keep a month its address names when the state it names cannot be read', async () => {
    const server = serverWithPatients()
    for (const day of ['2026-11-03', '2026-12-03']) {
      for (const span of spansOfDay(day)) server.seed(span)
    }

    mountDerivationApp(server, `${RULE_ROUTE}?month=2026-11&state=sideways`)

    expect(await screen.findByRole('table', { name: 'November 2026' })).toBeDefined()
  })

  it('should dim the days, filter and left out together while Generate saves and the record is read again, said once by the notice', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-03')) server.seed(span)
    mountDerivationApp(server, RULE_ROUTE)
    await waitFor(() => {
      expect(daysShown()).toEqual([['Thu 3 Dec', 'new']])
    })
    const region = (): HTMLElement | null => monthTable().closest('[aria-busy]')
    expect(region()?.getAttribute('aria-busy')).toBe('false')
    const releaseSearches = server.holdSearches()

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(() => {
      expect(region()?.getAttribute('aria-busy')).toBe('true')
    })
    expect(staleLinesOutsideNotice()).toEqual([])
    expect(staleLinesInNotice().length).toBeGreaterThanOrEqual(1)
    expect(
      ['Days', 'Left out'].map(
        (name) =>
          screen.getByRole('region', { name }).closest('[aria-busy]')?.getAttribute('aria-busy') ??
          null
      )
    ).toEqual(['true', 'true'])
    expect(daysShown()).toEqual([['Thu 3 Dec', 'new']])

    releaseSearches()

    await waitFor(() => {
      expect(daysShown()).toEqual([['Thu 3 Dec', 'current']])
    })
    expect(region()?.getAttribute('aria-busy')).toBe('false')
  })

  it('should say the page may be out of date once, itself, while a current record is read again', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-03')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    mountDerivationApp(server, RULE_ROUTE)
    await waitFor(() => {
      expect(daysShown()).toEqual([['Thu 3 Dec', 'current']])
    })
    const releaseSearches = server.holdSearches()

    // The page comes back into view: what it shows is read again.
    window.dispatchEvent(new Event('visibilitychange'))

    await waitFor(() => {
      expect(staleLinesOutsideNotice()).toEqual([RECORD_READING_AGAIN_LINE])
    })
    expect(staleLinesInNotice()).toEqual([])
    expect(monthTable().closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('true')

    releaseSearches()

    await waitFor(() => {
      expect(staleLinesOutsideNotice()).toEqual([])
    })
  })

  it('should write an updated value once when it reads the same in a few characters', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-03')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night), (observation) => ({
      ...observation,
      device: observation.device === null ? null : { ...observation.device, display: 'By hand' },
    }))

    mountDerivationApp(server, RULE_ROUTE)

    await waitFor(() => {
      expect(cellsOf('Thu 3 Dec')[1]).toBe('8 h, saved differently')
    })
  })

  it('should say the record could not be read, with Read again, once the notice says it', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-03')) server.seed(span)
    server.failSearchesOnceApplied(0)

    mountDerivationApp(server, RULE_ROUTE)

    expect(
      await screen.findByText('The record could not be read, so nothing is worked out from it.')
    ).toBeDefined()
    expect(screen.getAllByRole('button', { name: 'Read again' })).toHaveLength(1)
    expect(screen.queryByRole('region', { name: 'Days' })).toBeNull()
  })

  it('should keep every cell of every day in its column, a day with daytime sleep and no night among them', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-02')) server.seed(span)
    server.seed(wireSpanAt('2026-12-04T14:00:00-05:00', '2026-12-04T14:30:00-05:00'))

    mountDerivationApp(server, RULE_ROUTE)

    await waitFor(() => {
      expect(daysShown().map(([day]) => day)).toEqual(['Fri 4 Dec', 'Wed 2 Dec'])
    })
    const columns = within(monthTable()).getAllByRole('columnheader').length
    expect(
      within(monthTable())
        .getAllByRole('row')
        .slice(1)
        .map(
          (row) =>
            within(row).queryAllByRole('rowheader').length +
            within(row).queryAllByRole('cell').length
        )
    ).toEqual([columns, columns])
    expect(cellsOf('Fri 4 Dec').slice(1)).toEqual(['', '', 'not saved → 30 min', 'not saved → 1'])
  })

  it('should say may be saved only of the value an unread saved entry names by id', async () => {
    const server = serverWithPatients()
    for (const span of spansOfDay('2026-12-09')) server.seed(span)
    const [saved] = madeOf(spansOfDay('2026-12-09'))
    if (saved === undefined) throw new Error('a night makes values')
    server.seed({
      ...Schema.encodeSync(Observation.Schema)(saved.observation),
      status: 'half-saved',
    })

    mountDerivationApp(server, RULE_ROUTE)

    await waitFor(() => {
      expect(cellsOf('Wed 9 Dec')).toEqual([
        'new, may already be saved',
        'may be saved → 8 h',
        'not saved → 2 h',
        'not saved → 30 min',
        'not saved → 1',
      ])
    })
  })

  it('should not say nothing is saved on any day while a saved entry could not be read', async () => {
    const server = serverWithPatients()
    const [saved] = madeOf(spansOfDay('2026-12-09'))
    if (saved === undefined) throw new Error('a night makes values')
    server.seed({
      ...Schema.encodeSync(Observation.Schema)(saved.observation),
      status: 'half-saved',
    })

    mountDerivationApp(server, RULE_ROUTE)

    expect(
      await screen.findByText(
        'Nothing is worked out for any day, and nothing this rule saved was found on the server; 1 entry there could not be read.'
      )
    ).toBeDefined()
  })

  it('should write the year of every time a value on no day shows, since no heading dates it', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-11-20')
    for (const span of night) server.seed(span)
    const [, undated] = madeOf(night)
    if (undated === undefined) throw new Error('a night makes values')
    seedSaved(server, [undated], (observation) => ({
      ...observation,
      id: 'on-no-day',
      effectivePeriod: null,
    }))

    mountDerivationApp(server, RULE_ROUTE)

    const onNoDay = await screen.findByRole('region', { name: 'Values on no day' })
    await waitFor(() => {
      expect(within(onNoDay).getAllByRole('cell').length).toBeGreaterThan(0)
    })
    const times = within(onNoDay)
      .getAllByRole('cell')
      .map((cell) => cell.textContent ?? '')
      .filter((text) => /\d\d:\d\d/u.test(text))
    expect({
      someTimes: times.length > 0,
      eachWithItsYear: times.every((text) => /\d{4} \d\d:\d\d/u.test(text)),
    }).toEqual({ someTimes: true, eachWithItsYear: true })
  })

  it('should write the year in the line of a value on no day, whose period has an end and no start', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-11-20')
    for (const span of night) server.seed(span)
    const [, undated] = madeOf(night)
    if (undated === undefined) throw new Error('a night makes values')
    seedSaved(server, [undated], (observation) => ({
      ...observation,
      id: 'ends-with-no-start',
      effectivePeriod:
        observation.effectivePeriod === null
          ? null
          : { ...observation.effectivePeriod, start: null },
    }))

    mountDerivationApp(server, RULE_ROUTE)

    const onNoDay = await screen.findByRole('region', { name: 'Values on no day' })
    expect(
      await within(onNoDay).findByText(/until Fri 20 Nov 2026 \d\d:\d\d, no start/u)
    ).toBeDefined()
  })

  it('should show every value under one code on one day, and the values on no day in full', async () => {
    const server = serverWithPatients()
    const night = spansOfDay('2026-12-02')
    for (const span of night) server.seed(span)
    seedSaved(server, madeOf(night))
    const [movedHere, undated] = madeOf(spansOfDay('2026-11-20'))
    if (movedHere === undefined || undated === undefined) throw new Error('two values')
    seedSaved(server, [movedHere], (observation) => ({
      ...observation,
      id: 'moved-by-hand',
      effectivePeriod: madeOf(night)[0]?.observation.effectivePeriod ?? null,
    }))
    seedSaved(server, [undated], (observation) => ({
      ...observation,
      id: 'on-no-day',
      effectivePeriod: null,
    }))

    mountDerivationApp(server, RULE_ROUTE)

    await waitFor(() => {
      expect(cellsOf('Wed 2 Dec').slice(0, 2)).toEqual(['withdrawn', '8 h → withdrawn · 8 h'])
    })
    const onNoDay = screen.getByRole('region', { name: 'Values on no day' })
    expect(
      within(onNoDay).getByText('1 value on the server says no start time, so it is on no day.')
    ).toBeDefined()
    expect(within(onNoDay).getByRole('region', { name: "Night's restful sleep" })).toBeDefined()
  })

  it('should render one month of three years of nights, and open a month from its address', async () => {
    const server = serverWithPatients()
    const nights = daysFrom('2023-12-20', 1100)
    for (const day of nights) {
      const [night] = spansOfDay(day)
      server.seed(night)
    }

    mountDerivationApp(server, RULE_ROUTE)

    await screen.findByRole('table', { name: 'December 2026' }, { timeout: 15_000 })
    expect(daysShown()).toHaveLength(Number(nights.at(-1)?.slice(8)))
    expect(screen.getAllByRole('row')).toHaveLength(daysShown().length + 1)
    expect(screen.queryByRole('link', { name: /^Later:/u })).toBeNull()
    expect(screen.getByRole('radio', { name: 'All days (1100)' })).toBeDefined()
  }, 60_000)

  it('should open the month its address names', async () => {
    const server = serverWithPatients()
    for (const day of daysFrom('2025-01-30', 40)) {
      const [night] = spansOfDay(day)
      server.seed(night)
    }

    mountDerivationApp(server, `${RULE_ROUTE}?month=2025-02`)

    expect(await screen.findByRole('table', { name: 'February 2025' })).toBeDefined()
    expect(daysShown()).toHaveLength(28)
    expect(screen.getByRole('link', { name: 'Later: March 2025' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Earlier: January 2025' })).toBeDefined()
  })

  it("should show the patient's left-out sources with their reasons, and nothing of another patient's", async () => {
    const server = serverWithPatients({ honoursPatient: false })
    const unended = unendedSpanOn('2026-12-02')
    const othersNight = spansOfDay('2026-12-02', OTHER_PATIENT_ID)
    for (const span of [...spansOfDay('2026-12-02'), unended, undecodableSpanEntry, ...othersNight])
      server.seed(span)

    mountDerivationApp(server, RULE_ROUTE)

    const leftOut = await screen.findByRole('region', { name: 'Left out' })
    const [unendedReference = ''] = storedSpansOf([unended]).map(literalReferenceOf)
    expect(within(leftOut).getByText(unendedReference)).toBeDefined()
    expect(
      within(leftOut).getByText('Sleeping, starting Wed 2 Dec 2026 22:00: it has no end time yet.')
    ).toBeDefined()
    expect(
      within(leftOut).getByText(
        '1 entry found with the sleep spans from the watch could not be read at all, so nothing of it can be shown.'
      )
    ).toBeDefined()
    expect(
      within(leftOut).getByText(
        '3 entries the server answered with are about another patient, so they are left out and not shown.'
      )
    ).toBeDefined()
    expect(daysShown()).toEqual([['Wed 2 Dec', 'new']])
    const pageText = document.body.textContent ?? ''
    expect(
      storedSpansOf(othersNight)
        .map(literalReferenceOf)
        .filter((reference) => pageText.includes(reference))
    ).toEqual([])
    expect(pageText.includes(OTHER_PATIENT_ID)).toBe(false)
  })

  it('should say what is true when the patient has no sources and nothing saved', async () => {
    mountDerivationApp(serverWithPatients(), RULE_ROUTE)

    expect(
      await screen.findByText(
        'Nothing is worked out for any day, and nothing this rule saved is on any day.'
      )
    ).toBeDefined()
    expect(screen.getByText('No sleep spans from the watch were left out.')).toBeDefined()
  })

  it('should not say no sources were left out when an entry found with them could not be read', async () => {
    const server = serverWithPatients()
    const [, restfulOnly] = spansOfDay('2026-12-02')
    for (const span of [restfulOnly, undecodableSpanEntry]) server.seed(span)

    mountDerivationApp(server, RULE_ROUTE)

    const leftOut = await screen.findByRole('region', { name: 'Left out' })
    expect(
      screen.getByText(
        'Nothing is worked out for any day, and nothing this rule saved is on any day.'
      )
    ).toBeDefined()
    expect(within(leftOut).queryByText('No sleep spans from the watch were left out.')).toBeNull()
    expect(
      within(leftOut).getByText(
        '1 entry found with the sleep spans from the watch could not be read at all, so nothing of it can be shown.'
      )
    ).toBeDefined()
  })
})
