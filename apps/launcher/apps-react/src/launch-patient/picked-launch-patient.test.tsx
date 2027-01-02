import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import { PickedLaunchPatientProvider } from './picked-launch-patient-provider.tsx'
import { pickableLaunchPatientOf, usePickedLaunchPatient } from './picked-launch-patient.ts'

const TURING_SERVER = 'https://turing.example'
const OSLER_SERVER = 'https://osler.example'

/** The key the tab keeps the pick for the server at `fhirBaseUrl` under. */
const keyOf = (fhirBaseUrl: string): string => `launcher-web.launch-patient:${fhirBaseUrl}`

/** Shows the id picked, or "none", and picks Ada Lovelace or "No patient". */
const PickShown = (): JSX.Element => {
  const { pickedPatient, pick } = usePickedLaunchPatient()
  return (
    <>
      <output>
        {Option.getOrElse(
          Option.map(pickedPatient, ({ id }) => id),
          () => 'none'
        )}
      </output>
      <button
        type="button"
        onClick={() => {
          pick(pickableLaunchPatientOf({ id: 'lovelace', displayName: 'Ada Lovelace' }))
        }}
      >
        Pick Ada Lovelace
      </button>
      <button
        type="button"
        onClick={() => {
          pick(Option.none())
        }}
      >
        No patient
      </button>
    </>
  )
}

/** The pick held for the server at `fhirBaseUrl`, shown. */
const renderFor = (fhirBaseUrl: string): ReturnType<typeof render> =>
  render(
    <PickedLaunchPatientProvider key={fhirBaseUrl} fhirBaseUrl={fhirBaseUrl}>
      <PickShown />
    </PickedLaunchPatientProvider>
  )

/** The id the pick shows, or "none". */
const shownPick = (): string | null => screen.getByRole('status').textContent

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
})

describe('<PickedLaunchPatientProvider>', () => {
  test('starts with no patient, holds a pick, keeps it for a reload, and forgets it for "No patient"', () => {
    renderFor(TURING_SERVER)
    expect(shownPick()).toBe('none')

    fireEvent.click(screen.getByRole('button', { name: 'Pick Ada Lovelace' }))
    expect(shownPick()).toBe('lovelace')

    // A reload: only the tab's storage is left.
    cleanup()
    renderFor(TURING_SERVER)
    expect(shownPick()).toBe('lovelace')

    fireEvent.click(screen.getByRole('button', { name: 'No patient' }))
    cleanup()
    renderFor(TURING_SERVER)
    expect([shownPick(), window.sessionStorage.getItem(keyOf(TURING_SERVER))]).toEqual([
      'none',
      null,
    ])
  })

  test('holds the pick of the server it is for, and another server’s from that server’s', () => {
    const { rerender } = renderFor(TURING_SERVER)
    fireEvent.click(screen.getByRole('button', { name: 'Pick Ada Lovelace' }))

    // Keyed by server, as the home layout mounts it.
    rerender(
      <PickedLaunchPatientProvider key={OSLER_SERVER} fhirBaseUrl={OSLER_SERVER}>
        <PickShown />
      </PickedLaunchPatientProvider>
    )
    expect(shownPick()).toBe('none')
    rerender(
      <PickedLaunchPatientProvider key={TURING_SERVER} fhirBaseUrl={TURING_SERVER}>
        <PickShown />
      </PickedLaunchPatientProvider>
    )
    expect(shownPick()).toBe('lovelace')
  })

  test.each([
    ['an id with a slash', JSON.stringify({ id: 'lovelace/_history/1', displayName: 'Ada' })],
    ['an id of dots alone', JSON.stringify({ id: '..', displayName: 'Ada' })],
    ['an empty id', JSON.stringify({ id: '', displayName: 'Ada' })],
    ['text that isn’t JSON', 'lovelace'],
  ])('reads a kept pick with %s, which a launch couldn’t send, as no patient', (_case, kept) => {
    window.sessionStorage.setItem(keyOf(TURING_SERVER), kept)

    renderFor(TURING_SERVER)

    expect(shownPick()).toBe('none')
  })
})
