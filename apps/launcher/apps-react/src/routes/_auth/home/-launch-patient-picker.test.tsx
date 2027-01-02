import { HttpClientError } from '@effect/platform'
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { LAUNCH_PATIENTS_PAGE_SIZE } from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The picker reads `runAuthed` off the root context.
  useRouteContext: ({ select }: { select: (context: unknown) => unknown }) => select(routeContext),
}))

import { PickedLaunchPatientProvider } from '../../../launch-patient/picked-launch-patient-provider.tsx'
import { usePickedLaunchPatient } from '../../../launch-patient/picked-launch-patient.ts'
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
import { launchPatientsQueryOptions } from './-launch-patient.ts'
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

/** A button that launches the Server Docs for the patient picked, going nowhere, as a tile does. */
const LaunchServerDocs = (): JSX.Element => {
  const { pickedPatient } = usePickedLaunchPatient()
  return (
    <button
      type="button"
      onClick={() => {
        void launchApp(
          { runAuthed: testRunAuthed, launchPatient: pickedPatient, navigate: () => undefined },
          SERVER_DOCS
        )
      }}
    >
      Launch the Server Docs
    </button>
  )
}

/** Home's picker, and a launch beside it, under the pick Home's layout holds for the test server. */
const renderPicker = (): QueryClient =>
  renderWithQueryClient(
    <PickedLaunchPatientProvider fhirBaseUrl={SERVER_ORIGIN}>
      <LaunchPatientPicker />
      <LaunchServerDocs />
    </PickedLaunchPatientProvider>
  )

/** Launches the Server Docs and waits until `requests` holds `launches` calls to `$set-context`. */
const launchServerDocs = async (
  requests: ReturnType<typeof stubServer>,
  launches: number
): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'Launch the Server Docs' }))
  await waitFor(() => {
    expect(requests.filter(({ path }) => path === '/$set-context')).toHaveLength(launches)
  })
}

/** The tab's kept pick of Ada Lovelace for the test server, as an earlier pick on Home leaves it. */
const keepLovelacePicked = (): void => {
  window.sessionStorage.setItem(
    `launcher-web.launch-patient:${SERVER_ORIGIN}`,
    JSON.stringify({ id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' })
  )
}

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

    renderPicker()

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
    expect(screen.queryByText(/can’t be listed/u)).toBeNull()
  })

  test('a pick goes out on the next launch, survives a reload of the tab, and "No patient" takes it back', async () => {
    const requests = stubServer(serverWith([lovelace, osler]))
    renderPicker()

    fireEvent.click(await screen.findByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' }))
    await waitFor(() => {
      expect(choices()[1]).toEqual(['Ada Lovelace · born 1815-12-10', true])
    })
    await launchServerDocs(requests, 1)

    // A reload: the page and its cache start again; only the tab's storage is left.
    cleanup()
    renderPicker()
    // Shown as picked at once, before the server's patients are read again.
    expect(await screen.findByRole('radio', { name: /Ada Lovelace/u })).toHaveProperty(
      'checked',
      true
    )
    await launchServerDocs(requests, 2)

    fireEvent.click(screen.getByRole('radio', { name: 'No patient' }))
    await waitFor(() => {
      expect(choices()[0]).toEqual(['No patient', true])
    })
    await launchServerDocs(requests, 3)

    expect(patientsSent(requests)).toEqual(['Patient/lovelace', 'Patient/lovelace', null])
  })

  test('when the patients can’t be read, says apps still open for the patient picked, who stays a choice beside "No patient"', async () => {
    keepLovelacePicked()
    let readable = false
    stubServer((request) =>
      readable ? serverWith([lovelace, osler])(request) : servingNothingElse(request)
    )
    renderPicker()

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

  test('keeps the list it read, with no banner, when a later read of it fails', async () => {
    let readable = true
    stubServer((request) =>
      readable ? serverWith([lovelace])(request) : servingNothingElse(request)
    )
    const queryClient = renderPicker()
    await screen.findByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' })

    readable = false
    await queryClient.refetchQueries({ queryKey: ['launch-patients'] })

    expect([
      choices(),
      screen.queryByText(/Couldn’t read the patients/u),
      queryClient.getQueryState(['launch-patients', SERVER_ORIGIN])?.status,
    ]).toEqual([
      [
        ['No patient', true],
        ['Ada Lovelace · born 1815-12-10', false],
      ],
      null,
      'error',
    ])
  })

  test('says a full page of patients is only the first, and nothing of the kind for fewer', async () => {
    const patientsNumbering = (count: number): readonly object[] =>
      globalThis.Array.from({ length: count }, (_, index) => ({
        resourceType: 'Patient',
        id: `patient-${index}`,
      }))
    stubServer(serverWith(patientsNumbering(LAUNCH_PATIENTS_PAGE_SIZE)))
    renderPicker()

    expect(
      await screen.findByText(
        `Only the first ${LAUNCH_PATIENTS_PAGE_SIZE} patients on your server are listed.`
      )
    ).toBeDefined()

    cleanup()
    stubServer(serverWith(patientsNumbering(LAUNCH_PATIENTS_PAGE_SIZE - 1)))
    renderPicker()

    await screen.findByRole('radio', { name: 'patient-0' })
    expect(screen.queryByText(/Only the first/u)).toBeNull()
  })

  test.each([
    [1, '1 patient on your server can’t be listed here.'],
    [3, '3 patients on your server can’t be listed here.'],
  ])(
    'says so beneath the list when %i of the server’s patients can’t be read',
    async (count, line) => {
      const unreadable = globalThis.Array.from({ length: count }, (_, index) => ({
        resourceType: 'Patient',
        id: `snow-${index}`,
        gender: 'M',
      }))
      stubServer(serverWith([lovelace, ...unreadable]))

      renderPicker()

      expect(await screen.findByText(line)).toBeDefined()
      expect(choices()).toEqual([
        ['No patient', true],
        ['Ada Lovelace · born 1815-12-10', false],
      ])
    }
  )

  test('does not offer a patient whose id a launch can’t send, and counts them beneath the list', async () => {
    const requests = stubServer(
      serverWith([
        lovelace,
        { resourceType: 'Patient', id: 'doc_1', name: [{ family: 'Snow' }] },
        { resourceType: 'Patient', id: 'a'.repeat(65), name: [{ family: 'Jenner' }] },
      ])
    )

    renderPicker()

    expect(await screen.findByText('2 patients on your server can’t be listed here.')).toBeDefined()
    expect(choices()).toEqual([
      ['No patient', true],
      ['Ada Lovelace · born 1815-12-10', false],
    ])
    fireEvent.click(screen.getByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' }))
    await launchServerDocs(requests, 1)
    expect(patientsSent(requests)).toEqual(['Patient/lovelace'])
  })

  test('a server whose only patients can’t be read is not said to have none', async () => {
    stubServer(serverWith([{ resourceType: 'Patient', id: 'snow', gender: 'M' }]))

    renderPicker()

    expect(await screen.findByText('1 patient on your server can’t be listed here.')).toBeDefined()
    expect([choices(), screen.queryByText(/No patients are on your server/u)]).toEqual([
      [['No patient', true]],
      null,
    ])
  })

  test('on a server with no patients, says apps open with no patient, in place of a choice of one', async () => {
    stubServer(serverWith([]))

    renderPicker()

    expect(
      await screen.findByText('No patients are on your server yet, so apps open with no patient.')
    ).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
  })
})

describe('launchPatientsQueryOptions', () => {
  /**
   * The launcher's own retry policy, as `launcher-web/src/query-client.ts`
   * sets it: three more tries, and none for a 401 or for a 403, which it
   * reads as a missing scope.
   */
  const launcherLikeRetry = (failureCount: number, error: unknown): boolean => {
    const failure = unwrapFiberFailure(error)
    const refused =
      failure instanceof HttpClientError.ResponseError &&
      (failure.response.status === 401 || failure.response.status === 403)
    return !refused && failureCount < 3
  }

  test.each([
    { answer: 'a 401', status: 401, body: { error: 'Unauthorized' }, reads: 1 },
    {
      answer: 'a 403 InsufficientScope',
      status: 403,
      body: { error: 'InsufficientScope', missingScopes: ['system/Patient.rs'] },
      reads: 1,
    },
    { answer: 'a 502', status: 502, body: { error: 'BadGateway' }, reads: 2 },
  ])(
    'a read answered with $answer is sent $reads time(s) under the launcher’s policy',
    async ({ status, body, reads }) => {
      const requests = stubServer(() => Response.json(body, { status }))
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: launcherLikeRetry, retryDelay: 0 } },
      })

      await expect(
        queryClient.query(launchPatientsQueryOptions(testRunAuthed, queryClient, SERVER_ORIGIN))
      ).rejects.toBeDefined()

      expect(requests.filter(({ path }) => path === '/Patient')).toHaveLength(reads)
    }
  )

  test.each([
    { policy: 'retry: false', retry: false, reads: 1 },
    { policy: 'retry: 0', retry: 0, reads: 1 },
    { policy: 'retry: 3', retry: 3, reads: 2 },
    { policy: 'no retry set', retry: undefined, reads: 2 },
  ])('a failed read is sent $reads time(s) under $policy', async ({ retry, reads }) => {
    const requests = stubServer(() => Response.json({ error: 'BadGateway' }, { status: 502 }))
    const queryClient = new QueryClient({
      defaultOptions: { queries: { ...(retry === undefined ? {} : { retry }), retryDelay: 0 } },
    })

    await expect(
      queryClient.query(launchPatientsQueryOptions(testRunAuthed, queryClient, SERVER_ORIGIN))
    ).rejects.toBeDefined()

    expect(requests.filter(({ path }) => path === '/Patient')).toHaveLength(reads)
  })
})
