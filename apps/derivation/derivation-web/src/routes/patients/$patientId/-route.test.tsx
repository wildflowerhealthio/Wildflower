import { screen, waitFor, within } from '@testing-library/react'
import { DerivationPlan, type DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { describe, expect, it } from 'vite-plus/test'

import {
  END_TO_END_TIMEOUT_MILLIS,
  madeOf,
  mountDerivationApp,
  PATIENT_ID,
  seedSaved,
  serverWithPatients,
  spansOfDay,
  undecodableSpanEntry,
  unendedSpanOn,
} from '../../../derivation-app.test-helpers.ts'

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
        'Sleep spans from the watch left out': '1',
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
      'Sleep spans from the watch left out': '1',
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
        'Sleep spans from the watch left out': '0',
      })
    })
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull()
  })
})
