import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { LAUNCH_PATIENTS_PAGE_SIZE } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The picker reads `runAuthed` off the root context.
  useRouteContext: ({ select }: { select: (context: unknown) => unknown }) => select(routeContext),
}))

import {
  listingPatients,
  renderWithQueryClient,
  SERVER_DOCS,
  SERVER_ORIGIN,
  type ServerAnswer,
  servingNothingElse,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { LaunchPatientPicker } from './-launch-patient-picker.tsx'
import { keepPickedLaunchPatientAt } from './-launch-patient.ts'
import { launchApp } from './-launch.ts'

routeContext.runAuthed = testRunAuthed

const lovelace = {
  resourceType: 'Patient',
  id: 'lovelace',
  name: [{ given: ['Ada'], family: 'Lovelace' }],
  birthDate: '1815-12-10',
}
const osler = {
  resourceType: 'Patient',
  id: 'osler',
  name: [{ given: ['William'], family: 'Osler' }],
}

/** A server listing `patients`, and minting `minted-launch` for any launch. */
const serverWith =
  (patients: readonly object[]): ServerAnswer =>
  (request) =>
    listingPatients(patients)(request).pipe(
      Option.orElse(() =>
        request.path === '/$set-context'
          ? Option.some(
              Response.json({
                resourceType: 'Parameters',
                parameter: [{ name: 'launchID', valueString: 'minted-launch' }],
              })
            )
          : Option.none()
      ),
      Option.getOrElse(() => servingNothingElse(request))
    )

/** Each radio's label, in order, and whether it is the one chosen. */
const choices = (): readonly (readonly [string | null, boolean])[] =>
  screen
    .getAllByRole<HTMLInputElement>('radio')
    .map((radio) => [radio.closest('label')?.textContent ?? null, radio.checked])

/** The `patient` parameter each `$set-context` among `requests` carried, or none. */
const patientsSent = (requests: ReturnType<typeof stubServer>): readonly unknown[] =>
  requests
    .filter(({ path }) => path === '/$set-context')
    .map(({ body }) => JSON.stringify(body).match(/Patient\/[^"]+/u)?.[0] ?? null)

/** Launches the Server Docs from this tab, going nowhere. */
const launchServerDocs = (): ReturnType<typeof launchApp> =>
  launchApp({ runAuthed: testRunAuthed, navigate: () => undefined }, SERVER_DOCS)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

describe('<LaunchPatientPicker>', () => {
  test('says it is reading, then lists "No patient", chosen, and the server’s patients, each with its birth date when it has one', async () => {
    // The server answers the search only once the test lets it.
    const answered = Promise.withResolvers<void>()
    stubServer(async (request) => {
      await answered.promise
      return serverWith([lovelace, osler])(request)
    })

    renderWithQueryClient(<LaunchPatientPicker />)

    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'Reading the patients on your server…'
    )
    expect(choices()).toEqual([['No patient', true]])
    answered.resolve()
    await waitFor(() => {
      expect(choices()).toEqual([
        ['No patient', true],
        ['Ada Lovelace · born 1815-12-10', false],
        ['William Osler', false],
      ])
    })
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('radiogroup', { name: 'Open apps for' })).toBeDefined()
    expect(screen.queryByText(/couldn’t be read/u)).toBeNull()
  })

  test('a pick goes out on the next launch, survives a reload of the tab, and "No patient" takes it back', async () => {
    const requests = stubServer(serverWith([lovelace, osler]))
    renderWithQueryClient(<LaunchPatientPicker />)

    fireEvent.click(await screen.findByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' }))
    await waitFor(() => {
      expect(choices()[1]).toEqual(['Ada Lovelace · born 1815-12-10', true])
    })
    expect(await launchServerDocs()).toEqual(Either.void)

    // A reload: the page and its cache start again; only the tab's storage is left.
    cleanup()
    renderWithQueryClient(<LaunchPatientPicker />)
    // Shown as picked at once, before the server's patients are read again.
    expect(await screen.findByRole('radio', { name: /Ada Lovelace/u })).toHaveProperty(
      'checked',
      true
    )
    await launchServerDocs()

    fireEvent.click(screen.getByRole('radio', { name: 'No patient' }))
    await waitFor(() => {
      expect(choices()[0]).toEqual(['No patient', true])
    })
    await launchServerDocs()

    expect(patientsSent(requests)).toEqual(['Patient/lovelace', 'Patient/lovelace', null])
  })

  test('when the patients can’t be read, says apps still open for the patient picked, who stays a choice beside "No patient"', async () => {
    keepPickedLaunchPatientAt(
      SERVER_ORIGIN,
      Option.some({ id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' })
    )
    let readable = false
    stubServer((request) =>
      readable ? serverWith([lovelace, osler])(request) : servingNothingElse(request)
    )
    renderWithQueryClient(<LaunchPatientPicker />)

    expect(
      await screen.findByText(
        'Couldn’t read the patients on your server. Apps still open for Ada Lovelace · born 1815-12-10.',
        undefined,
        { timeout: 3000 }
      )
    ).toBeDefined()
    expect(choices()).toEqual([
      ['No patient', false],
      ['Ada Lovelace · born 1815-12-10', true],
    ])
    // With "No patient" picked instead, the sentence says that.
    fireEvent.click(screen.getByRole('radio', { name: 'No patient' }))
    expect(
      await screen.findByText(
        'Couldn’t read the patients on your server. Apps still open with no patient.'
      )
    ).toBeDefined()

    readable = true
    fireEvent.click(screen.getByRole('button', { name: 'Read the patients again' }))
    await waitFor(() => {
      expect(choices()).toEqual([
        ['No patient', true],
        ['Ada Lovelace · born 1815-12-10', false],
        ['William Osler', false],
      ])
    })
    expect(screen.queryByText(/Couldn’t read the patients/u)).toBeNull()
  })

  test('says a full page of patients is only the first, and nothing of the kind for fewer', async () => {
    const patientsNumbering = (count: number): readonly object[] =>
      globalThis.Array.from({ length: count }, (_, index) => ({
        resourceType: 'Patient',
        id: `patient-${index}`,
      }))
    stubServer(serverWith(patientsNumbering(LAUNCH_PATIENTS_PAGE_SIZE)))
    renderWithQueryClient(<LaunchPatientPicker />)

    expect(
      await screen.findByText(
        `Only the first ${LAUNCH_PATIENTS_PAGE_SIZE} patients on your server are listed.`
      )
    ).toBeDefined()

    cleanup()
    stubServer(serverWith(patientsNumbering(LAUNCH_PATIENTS_PAGE_SIZE - 1)))
    renderWithQueryClient(<LaunchPatientPicker />)

    await screen.findByRole('radio', { name: 'patient-0' })
    expect(screen.queryByText(/Only the first/u)).toBeNull()
  })

  test.each([
    [1, '1 patient on your server couldn’t be read and isn’t listed.'],
    [3, '3 patients on your server couldn’t be read and aren’t listed.'],
  ])(
    'says so beneath the list when %i of the server’s patients can’t be read',
    async (count, line) => {
      const unreadable = globalThis.Array.from({ length: count }, (_, index) => ({
        resourceType: 'Patient',
        id: `snow-${index}`,
        gender: 'M',
      }))
      stubServer(serverWith([lovelace, ...unreadable]))

      renderWithQueryClient(<LaunchPatientPicker />)

      expect(await screen.findByText(line)).toBeDefined()
      expect(choices()).toEqual([
        ['No patient', true],
        ['Ada Lovelace · born 1815-12-10', false],
      ])
    }
  )

  test('a server whose only patients can’t be read is not said to have none', async () => {
    stubServer(serverWith([{ resourceType: 'Patient', id: 'snow', gender: 'M' }]))

    renderWithQueryClient(<LaunchPatientPicker />)

    expect(
      await screen.findByText('1 patient on your server couldn’t be read and isn’t listed.')
    ).toBeDefined()
    expect([choices(), screen.queryByText(/No patients are on your server/u)]).toEqual([
      [['No patient', true]],
      null,
    ])
  })

  test('on a server with no patients, says apps open with no patient, in place of a choice of one', async () => {
    stubServer(serverWith([]))

    renderWithQueryClient(<LaunchPatientPicker />)

    expect(
      await screen.findByText('No patients are on your server yet, so apps open with no patient.')
    ).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
  })
})
