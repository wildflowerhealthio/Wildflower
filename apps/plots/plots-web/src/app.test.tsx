import type { HttpClient } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type * as SmartReads from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  CallbackStateMismatch,
  RootArrival,
  SmartHandshake,
  type SignInLanding,
  type SmartConnection,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerJson,
  answerStatus,
  bundleOf,
  neverAnswer,
  STUB_FHIR_BASE,
  stubConnection,
  stubFhirServer,
  type StubAnswer,
  type StubAnswers,
  type StubFhirServer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { MedicationRequest, Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { SERIES_PARAM, decodeSelection, readRecord } from '@wildflowerhealthio/plots-core-js'
import { PlotsWalkthroughAnchor, seriesColors } from '@wildflowerhealthio/plots-react'
import { SignInLandingContext } from '@wildflowerhealthio/smart-app-react'
import {
  readSeenWalkthrough,
  WALKTHROUGH_ANCHOR_ATTRIBUTE,
  writeSeenWalkthrough,
} from '@wildflowerhealthio/walkthrough-core'
import { DateTime, Effect, type Layer, Option, Schema } from 'effect'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  PLOTS_WALKTHROUGH_ID,
  PLOTS_WALKTHROUGH_STEPS,
  PLOTS_WALKTHROUGH_VERSION,
  PlotsPageWalkthroughAnchor,
} from './plots-walkthrough.ts'

// Only the handshake is stubbed: the page reads are the real `fhir-r4-react/smart`
// ones, on the runtime the real gate builds, over a stub transport that answers
// from a table of FHIR responses. So decoding — an Observation, a
// MedicationRequest without its id — is exercised end to end rather than
// assumed.
const { handshakeMock, launchFailureRedirectMock, launchTransport } = vi.hoisted(() => ({
  handshakeMock: vi.fn<() => SmartHandshake>(),
  launchFailureRedirectMock: vi.fn<(handshake: SmartHandshake) => void>(),
  launchTransport: { current: undefined as Layer.Layer<HttpClient.HttpClient> | undefined },
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual: typeof SmartReads = await importOriginal()
  return {
    ...actual,
    useSmartHandshake: () => handshakeMock(),
    useRedirectToRootOnFailure: (handshake: SmartHandshake) => {
      launchFailureRedirectMock(handshake)
    },
    smartRuntimeFor: (connection: SmartConnection, transport = launchTransport.current) =>
      actual.smartRuntimeFor(connection, transport),
  }
})

const { App } = await import('./app.tsx')

/** The stub servers the test's launches read from, each recording what it was sent. */
const stubServers: StubFhirServer[] = []

/** A launch: the connection it made, and the transport its reads go out over. */
interface StubLaunch {
  readonly connection: SmartConnection
  readonly transport: Layer.Layer<HttpClient.HttpClient>
}

/**
 * A launch with `patientId` in context, whose reads answer from `responses`.
 * A request no entry answers dies, as a test that forgot a response.
 */
const stubLaunch = (patientId: string | null, responses: StubAnswers): StubLaunch => {
  const server = stubFhirServer(responses)
  stubServers.push(server)
  return {
    connection: stubConnection({ launchPatientId: Option.fromNullable(patientId) }),
    transport: server.transport,
  }
}

/** A response that arrives when the test says, for asserting what holds before it does. */
const deferredAnswer = (
  body: unknown
): { readonly respond: StubAnswer; readonly release: () => void } => {
  let release = (): void => undefined
  const arrived = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    respond: (request) =>
      Effect.flatMap(
        Effect.promise(() => arrived),
        () => answerJson(body)(request)
      ),
    release: () => release(),
  }
}

const patientWire = {
  resourceType: 'Patient',
  id: 'p1',
  name: [{ given: ['Ada'], family: 'Lovelace' }],
  birthDate: '1815-12-10',
}

const otherPatientWire = {
  resourceType: 'Patient',
  id: 'p2',
  name: [{ given: ['Grace'], family: 'Hopper' }],
  birthDate: '1906-12-09',
}

/** A laboratory reading of `code`, e.g. glucose — dated unless `dated` is `false`. */
const labWire = (
  id: string,
  code: string,
  text: string,
  dated: boolean = true
): Record<string, unknown> => ({
  resourceType: 'Observation',
  id,
  status: 'final',
  category: [
    {
      coding: [
        {
          system: 'http://terminology.hl7.org/CodeSystem/observation-category',
          code: 'laboratory',
        },
      ],
    },
  ],
  code: { coding: [{ system: 'http://loinc.org', code }], text },
  ...(dated ? { effectiveDateTime: '2024-01-01T00:00:00Z' } : {}),
  valueQuantity: { value: 5.4, unit: 'mmol/L' },
})

const glucoseWire = labWire('obs-glucose', '2339-0', 'Glucose')
const potassiumWire = labWire('obs-potassium', '2823-3', 'Potassium')

/** An observation with no time at all: the observation source counts it as undated. */
const undatedWire = labWire('obs-undated', '2339-0', 'Glucose', false)

/** An active request for `medication` at 500 mg, authored on New Year's Day 2024. */
const medicationRequestWire = (
  id: string | undefined,
  medication: string
): Record<string, unknown> => ({
  resourceType: 'MedicationRequest',
  ...(id === undefined ? {} : { id }),
  status: 'active',
  intent: 'order',
  subject: { reference: 'Patient/p1' },
  authoredOn: '2024-01-01T00:00:00Z',
  medicationCodeableConcept: { text: medication },
  dosageInstruction: [{ doseAndRate: [{ doseQuantity: { value: 500, unit: 'mg' } }] }],
})

const metforminWire = medicationRequestWire('mr-metformin', 'Metformin 500 mg tablet')

/** The series `readRecord` files for these wire resources — ids and labels as the app will list them. */
const seriesOf = (
  observations: readonly unknown[],
  medicationRequests: readonly unknown[]
): readonly { readonly id: string; readonly label: string }[] =>
  readRecord({
    observations: observations.map((wire) => Schema.decodeUnknownSync(Observation.Schema)(wire)),
    medicationRequests: medicationRequests.map((wire) =>
      Schema.decodeUnknownSync(withMandatoryId(MedicationRequest.Schema))(wire)
    ),
  }).filed.map(({ series }) => ({ id: series.id, label: series.label }))

const [glucoseSeries] = seriesOf([glucoseWire], [])
const [potassiumSeries] = seriesOf([potassiumWire], [])
const [metforminSeries] = seriesOf([], [metforminWire])

const NEXT_OBSERVATIONS = 'https://fhir.example/next/observations'
const NEXT_MEDICATION_REQUESTS = 'https://fhir.example/next/medication-requests'

/** A launch with `p1` in context whose record holds glucose and metformin, one page each. */
const recordResponses = (overrides: StubAnswers = {}): StubAnswers => ({
  'Patient/p1': answerJson(patientWire),
  'Observation?': answerJson(bundleOf([glucoseWire])),
  'MedicationRequest?': answerJson(bundleOf([metforminWire])),
  ...overrides,
})

const launchWith = ({ connection, transport }: StubLaunch): void => {
  launchTransport.current = transport
  handshakeMock.mockReturnValue(SmartHandshake.Ready({ connection }))
}

/** The sign-in the app root hands the app: a return to the app root. */
const SIGN_IN_LANDING: SignInLanding = {
  arrival: RootArrival.SignInReturn({ code: 'abc', state: 'xyz', iss: Option.none() }),
  registration: { clientId: 'plots', scope: 'launch' },
  appRootRedirectUri: `${window.location.origin}/health-viewer/`,
  onSignedIn: () => undefined,
}

/**
 * Render `App` under StrictMode over a retry-free client (fast failures), on
 * the sign-in landing the app root would hand it.
 */
const renderApp = (): void => {
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SignInLandingContext value={SIGN_IN_LANDING}>
          <App />
        </SignInLandingContext>
      </QueryClientProvider>
    </StrictMode>
  )
}

/** Text that starts with `label`, taken literally. */
const startingWith = (label: string): RegExp =>
  new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)

/** The panel row that selects the series labelled `label`. */
const seriesCheckbox = (label: string): HTMLElement =>
  screen.getByRole('checkbox', { name: startingWith(label) })

const selectionInUrl = (): ReturnType<typeof decodeSelection> =>
  decodeSelection(new URLSearchParams(window.location.search))

/** The query of each record read the app issued for `resourceType`, in order. */
const recordReadQueries = (resourceType: string): readonly URLSearchParams[] =>
  stubServers
    .flatMap((server) => server.urls)
    .filter((url) => url.startsWith(`${STUB_FHIR_BASE}/${resourceType}?`))
    .map((url) => new URLSearchParams(url.slice(url.indexOf('?') + 1)))

beforeEach(() => {
  window.history.replaceState(null, '', '/health-viewer/')
  stubServers.length = 0
})

afterEach(() => {
  cleanup()
  handshakeMock.mockReset()
  launchFailureRedirectMock.mockReset()
})

describe('App', () => {
  it('should draw the loading line alone while the handshake is still connecting', () => {
    // Arrange
    handshakeMock.mockReturnValue(SmartHandshake.Connecting())

    // Act
    renderApp()

    // Assert — no title or wrapper of its own: those are the app root's
    // titled column, where the launch page's line already was
    const loadingLine = screen.getByText('Loading…')
    expect(loadingLine.parentElement?.childElementCount).toBe(1)
    expect(loadingLine.parentElement?.parentElement).toBe(document.body)
  })

  it('should surface a failed token exchange and carry it to the app root', () => {
    // Arrange
    handshakeMock.mockReturnValue(
      SmartHandshake.Failed({
        error: new CallbackStateMismatch({ reason: 'token exchange failed' }),
      })
    )

    // Act
    renderApp()

    // Assert
    expect(screen.getByRole('alert').textContent).toContain('token exchange failed')
    const [carried] = launchFailureRedirectMock.mock.calls[0] ?? []
    expect(carried?._tag).toBe('Failed')
  })

  it('should name the patient in context under the title', async () => {
    // Arrange
    launchWith(stubLaunch('p1', recordResponses()))

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText('Ada Lovelace · born 1815-12-10')).toBeDefined()
  })

  it('should offer a patient picker with no patient in context, and write the choice to the URL', async () => {
    // Arrange
    launchWith(
      stubLaunch(null, {
        ...recordResponses(),
        'Patient?': answerJson(bundleOf([patientWire])),
      })
    )
    renderApp()

    // Act
    fireEvent.click(await screen.findByRole('button', { name: /Ada Lovelace/ }))

    // Assert — the pick is in the URL, and that patient's record loads
    expect(new URLSearchParams(window.location.search).get('patient')).toBe('p1')
    expect(await screen.findByRole('button', { name: /Laboratory/ })).toBeDefined()
    expect(screen.getByText('Ada Lovelace · born 1815-12-10')).toBeDefined()
    expect(recordReadQueries('Observation').map((query) => query.get('patient'))).toEqual(['p1'])
  })

  it("should chart every patient's records together for All patients, read unscoped", async () => {
    // Arrange — the two series belong to different patients
    launchWith(
      stubLaunch(null, {
        ...recordResponses(),
        'Patient?': answerJson(bundleOf([patientWire, otherPatientWire])),
      })
    )
    renderApp()

    // Act
    fireEvent.click(await screen.findByRole('button', { name: /All patients/ }))

    // Assert — both reads are unscoped, the choice is in the URL and named under the title
    expect(await waitFor(() => seriesCheckbox(glucoseSeries?.label ?? ''))).toBeDefined()
    expect(seriesCheckbox(metforminSeries?.label ?? '')).toBeDefined()
    expect(new URLSearchParams(window.location.search).get('patient')).toBe('*')
    expect(screen.getByText('All patients')).toBeDefined()
    for (const resourceType of ['Observation', 'MedicationRequest']) {
      const queries = recordReadQueries(resourceType)
      expect(queries).not.toHaveLength(0)
      expect(queries.every((query) => !query.has('patient'))).toBe(true)
    }
  })

  it("should open on the launch's patient, and change to another from the picker", async () => {
    // Arrange
    launchWith(
      stubLaunch('p1', {
        ...recordResponses(),
        'Patient/p2': answerJson(otherPatientWire),
        'Patient?': answerJson(bundleOf([patientWire, otherPatientWire])),
      })
    )
    renderApp()
    await screen.findByText('Ada Lovelace · born 1815-12-10')

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Change patient' }))
    fireEvent.click(await screen.findByRole('button', { name: /Grace Hopper/ }))

    // Assert — the other patient's record is read, and the choice is in the URL
    expect(await screen.findByText('Grace Hopper · born 1906-12-09')).toBeDefined()
    await screen.findByRole('button', { name: /Laboratory/ })
    expect(new URLSearchParams(window.location.search).get('patient')).toBe('p2')
    expect(recordReadQueries('Observation').map((query) => query.get('patient'))).toEqual([
      'p1',
      'p2',
    ])
  })

  it("should open on the URL's patient over the launch's", async () => {
    // Arrange
    window.history.replaceState(null, '', '/health-viewer/?patient=p2')
    launchWith(
      stubLaunch('p1', {
        ...recordResponses(),
        'Patient/p2': answerJson(otherPatientWire),
      })
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText('Grace Hopper · born 1906-12-09')).toBeDefined()
    expect(recordReadQueries('Observation').map((query) => query.get('patient'))).toEqual(['p2'])
  })

  it('should list an observation category group and a Medications group, and plot a selected dose', async () => {
    // Arrange
    launchWith(stubLaunch('p1', recordResponses()))
    renderApp()
    const metforminRow = await waitFor(() => seriesCheckbox(metforminSeries?.label ?? ''))

    // Act
    fireEvent.click(metforminRow)

    // Assert — both groups are listed, and the dose is on the chart
    expect(screen.getByRole('button', { name: /Laboratory/ })).toBeDefined()
    expect(screen.getByRole('button', { name: /Medications/ })).toBeDefined()
    const legend = screen.getByRole('list', { name: 'Series' })
    expect(within(legend).getByText(startingWith(metforminSeries?.label ?? ''))).toBeDefined()
    expect(document.querySelector('svg > g[aria-label="line"]')).not.toBeNull()
  })

  it('should say Loading more… while either read still has a next page', async () => {
    // Arrange — observations point on to a page still in flight
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'Observation?': answerJson(bundleOf([glucoseWire], NEXT_OBSERVATIONS)),
          [NEXT_OBSERVATIONS]: neverAnswer,
        })
      )
    )

    // Act
    renderApp()

    // Assert — the pages already in are listed while the rest load
    expect(await screen.findByText('Loading more…')).toBeDefined()
    expect(seriesCheckbox(glucoseSeries?.label ?? '')).toBeDefined()
    expect(seriesCheckbox(metforminSeries?.label ?? '')).toBeDefined()
  })

  it('should not plot a MedicationRequest without an id, and count it as unreadable', async () => {
    // Arrange
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'MedicationRequest?': answerJson(
            bundleOf([metforminWire, medicationRequestWire(undefined, 'Lisinopril 10 mg tablet')])
          ),
        })
      )
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText("1 record couldn't be read")).toBeDefined()
    expect(seriesCheckbox(metforminSeries?.label ?? '')).toBeDefined()
    expect(screen.queryByRole('checkbox', { name: /Lisinopril/ })).toBeNull()
  })

  it('should leave retracted records out of the note on what could not be read', async () => {
    // Arrange — one record of each type is retracted, and one truly can't be read
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'Observation?': answerJson(
            bundleOf([glucoseWire, { ...potassiumWire, status: 'entered-in-error' }])
          ),
          'MedicationRequest?': answerJson(
            bundleOf([
              metforminWire,
              {
                ...medicationRequestWire('mr-cancelled', 'Warfarin 5 mg tablet'),
                status: 'cancelled',
              },
              medicationRequestWire(undefined, 'Lisinopril 10 mg tablet'),
            ])
          ),
        })
      )
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText("1 record couldn't be read")).toBeDefined()
    expect(screen.queryByRole('checkbox', { name: /Potassium|Warfarin/ })).toBeNull()
  })

  it('should keep every loaded series listed when a later page of either read fails', async () => {
    // Arrange
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'MedicationRequest?': answerJson(bundleOf([metforminWire], NEXT_MEDICATION_REQUESTS)),
          [NEXT_MEDICATION_REQUESTS]: answerStatus(500),
        })
      )
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText(/^Could not load medication requests:/)).toBeDefined()
    expect(seriesCheckbox(glucoseSeries?.label ?? '')).toBeDefined()
    expect(seriesCheckbox(metforminSeries?.label ?? '')).toBeDefined()
    expect(screen.queryByText('Loading more…')).toBeNull()
  })

  it('should replace the body when the first page of either read fails', async () => {
    // Arrange
    launchWith(stubLaunch('p1', recordResponses({ 'Observation?': answerStatus(500) })))

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText(/^Could not load observations:/)).toBeDefined()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('should restore both kinds of selection and the range from the URL, and write changes back', async () => {
    // Arrange
    const params = new URLSearchParams()
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    params.append(SERIES_PARAM, metforminSeries?.id ?? '')
    params.set('r', '1y')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(stubLaunch('p1', recordResponses()))
    renderApp()
    const glucoseRow = await waitFor(() => seriesCheckbox(glucoseSeries?.label ?? ''))

    // Assert — restored
    expect(glucoseRow).toHaveProperty('checked', true)
    expect(seriesCheckbox(metforminSeries?.label ?? '')).toHaveProperty('checked', true)
    expect(screen.getByRole('button', { name: '1y' }).getAttribute('aria-pressed')).toBe('true')

    // Act — unselect glucose, then pick another range
    fireEvent.click(glucoseRow)
    fireEvent.click(screen.getByRole('button', { name: '90d' }))

    // Assert — the URL follows, without adding history entries
    expect(selectionInUrl()).toEqual({
      series: [metforminSeries?.id],
      range: '90d',
      view: 'chart',
    })
  })

  it('should restore the view from the URL, switch it, and fall back to the chart when Scatter is disabled', async () => {
    // Arrange — two value series, so a scatter can be drawn
    const params = new URLSearchParams()
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    params.append(SERIES_PARAM, metforminSeries?.id ?? '')
    params.set('v', 'scatter')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(stubLaunch('p1', recordResponses()))
    renderApp()
    const glucoseRow = await waitFor(() => seriesCheckbox(glucoseSeries?.label ?? ''))

    // Assert — restored
    const viewButton = (name: string): HTMLElement => screen.getByRole('button', { name })
    expect(viewButton('Scatter').getAttribute('aria-pressed')).toBe('true')
    expect(
      document.querySelector(
        `svg[aria-label="${metforminSeries?.label} against ${glucoseSeries?.label}"]`
      )
    ).not.toBeNull()

    // Act
    fireEvent.click(viewButton('Table'))

    // Assert
    expect(screen.getByRole('table', { name: 'Readings' })).toBeDefined()
    expect(selectionInUrl().view).toBe('table')

    // Act — back to the scatter, then leave it one series
    fireEvent.click(viewButton('Scatter'))
    fireEvent.click(glucoseRow)

    // Assert — the scatter can't be drawn, so the chart shows and the note above says why
    expect(viewButton('Scatter')).toHaveProperty('disabled', true)
    expect(viewButton('Chart').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Scatter needs one more value series selected')).toBeDefined()
    expect(selectionInUrl().view).toBe('scatter')
  })

  it('should show the chart while a scatter’s series are not in the record yet', async () => {
    // Arrange — potassium's page is held back, so the scatter can't be drawn yet
    const secondObservationPage = deferredAnswer(bundleOf([potassiumWire]))
    const params = new URLSearchParams()
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    params.append(SERIES_PARAM, potassiumSeries?.id ?? '')
    params.set('v', 'scatter')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'Observation?': answerJson(bundleOf([glucoseWire], NEXT_OBSERVATIONS)),
          [NEXT_OBSERVATIONS]: secondObservationPage.respond,
        })
      )
    )
    renderApp()
    await screen.findByText('Loading more…')
    const scatterFigure = (): Element | null =>
      document.querySelector(
        `svg[aria-label="${potassiumSeries?.label} against ${glucoseSeries?.label}"]`
      )

    // Assert — the chart, with glucose in its legend
    expect(screen.getByRole('button', { name: 'Chart' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(screen.getByRole('list', { name: 'Series' })).getByText(/^Glucose/)).toBeDefined()
    expect(scatterFigure()).toBeNull()

    // Act
    secondObservationPage.release()

    // Assert — the scatter, once both series are in
    await waitFor(() => {
      expect(scatterFigure()).not.toBeNull()
    })
    expect(screen.getByRole('button', { name: 'Scatter' }).getAttribute('aria-pressed')).toBe(
      'true'
    )
  })

  it('should keep each series its colour across a change of view', async () => {
    // Arrange — three value series in slots 0, 1 and 2, then the first deselected
    const params = new URLSearchParams()
    params.append(SERIES_PARAM, potassiumSeries?.id ?? '')
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    params.append(SERIES_PARAM, metforminSeries?.id ?? '')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({ 'Observation?': answerJson(bundleOf([potassiumWire, glucoseWire])) })
      )
    )
    renderApp()
    const potassiumRow = await waitFor(() => seriesCheckbox(potassiumSeries?.label ?? ''))
    const legendKeys = (): readonly (string | null)[] =>
      [...document.querySelectorAll('ul[aria-label="Series"] > li > span[style]')].map((key) =>
        key.getAttribute('style')
      )
    fireEvent.click(potassiumRow)
    const keptKeys = legendKeys()
    expect(keptKeys).toHaveLength(2)
    expect(keptKeys[0]).toContain(seriesColors(1).mark)
    expect(keptKeys[1]).toContain(seriesColors(2).mark)

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Table' }))
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }))

    // Assert
    expect(legendKeys()).toEqual(keptKeys)
  })

  it('should drop a selected series the record does not hold, once both reads have finished paging', async () => {
    // Arrange — potassium is a valid id this record holds no series for, and
    // the observations' second page is held back
    const secondObservationPage = deferredAnswer(bundleOf([]))
    const params = new URLSearchParams()
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    params.append(SERIES_PARAM, potassiumSeries?.id ?? '')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'Observation?': answerJson(bundleOf([glucoseWire], NEXT_OBSERVATIONS)),
          [NEXT_OBSERVATIONS]: secondObservationPage.respond,
        })
      )
    )
    renderApp()
    await screen.findByText('Loading more…')

    // Assert — still paging, so the id could yet be on a later page
    expect(selectionInUrl().series).toEqual([glucoseSeries?.id, potassiumSeries?.id])

    // Act
    secondObservationPage.release()

    // Assert
    await waitFor(() => {
      expect(selectionInUrl().series).toEqual([glucoseSeries?.id])
    })
    expect(screen.getByText('1 of 4 selected')).toBeDefined()
  })

  it('should say how many records were left out of the chart', async () => {
    // Arrange
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({ 'Observation?': answerJson(bundleOf([glucoseWire, undatedWire])) })
      )
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByText('1 undated record skipped')).toBeDefined()
  })
})

/** The anchors on the page that a step of the Plots walkthrough points at, in step order. */
const walkthroughAnchorsOnPage = (): readonly string[] =>
  PLOTS_WALKTHROUGH_STEPS.map(({ anchor }) => anchor).filter(
    (anchor) => document.querySelector(`[${WALKTHROUGH_ANCHOR_ATTRIBUTE}="${anchor}"]`) !== null
  )

/** The walkthrough's popover while it shows the step titled `title`. */
const findWalkthroughPopover = (title: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name: title })

/** Keeps a record of the Plots walkthrough, as a returning visitor has. */
const recordWalkthroughSeen = (): void => {
  writeSeenWalkthrough(window.localStorage, PLOTS_WALKTHROUGH_ID, {
    version: PLOTS_WALKTHROUGH_VERSION,
    outcome: 'Skipped',
    decidedAt: DateTime.unsafeMake('2026-10-22T12:00:00.000Z'),
  })
}

const recordedWalkthroughOutcome = (): string | undefined =>
  readSeenWalkthrough(window.localStorage, PLOTS_WALKTHROUGH_ID, PLOTS_WALKTHROUGH_VERSION)?.outcome

const [firstWalkthroughStep] = PLOTS_WALKTHROUGH_STEPS
if (firstWalkthroughStep === undefined) {
  throw new Error('the walkthrough has no steps')
}

describe('the Plots walkthrough', () => {
  beforeEach(() => {
    window.localStorage.clear()
    // jsdom lays nothing out, so every element reads as unrendered, and the
    // walkthrough would drop every step. Give each element a box.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => {
      const boxes = [DOMRect.fromRect({ x: 0, y: 0, width: 40, height: 20 })]
      return Object.assign(boxes, { item: (index: number) => boxes[index] ?? null })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    // driver.js leaves its overlay on `body`, outside what `cleanup` unmounts.
    document.body.innerHTML = ''
  })

  it("should find every step's control on a record with no plottable series", async () => {
    // Arrange
    recordWalkthroughSeen()
    launchWith(
      stubLaunch(
        'p1',
        recordResponses({
          'Observation?': answerJson(bundleOf([])),
          'MedicationRequest?': answerJson(bundleOf([])),
        })
      )
    )

    // Act
    renderApp()
    await screen.findByText('No plottable series in this record.')
    await screen.findByText('Ada Lovelace · born 1815-12-10')

    // Assert
    expect(walkthroughAnchorsOnPage()).toStrictEqual(
      PLOTS_WALKTHROUGH_STEPS.map(({ anchor }) => anchor)
    )
  })

  it('should leave out the chart step while the view is the table', async () => {
    // Arrange
    recordWalkthroughSeen()
    const params = new URLSearchParams({ v: 'table' })
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(stubLaunch('p1', recordResponses()))

    // Act
    renderApp()
    await screen.findByRole('table', { name: 'Readings' })
    await screen.findByText('Ada Lovelace · born 1815-12-10')

    // Assert
    expect(walkthroughAnchorsOnPage()).toStrictEqual([
      PlotsPageWalkthroughAnchor.patientLine,
      PlotsWalkthroughAnchor.seriesPanel,
      PlotsWalkthroughAnchor.rangePresets,
      PlotsWalkthroughAnchor.viewSwitch,
    ])
  })

  it('should open on a first visit once the record loads, and stay closed once skipped', async () => {
    // Arrange
    launchWith(stubLaunch('p1', recordResponses()))
    renderApp()

    // Act
    const popover = await findWalkthroughPopover(firstWalkthroughStep.title)
    fireEvent.click(within(popover).getByRole('button', { name: 'Skip' }))

    // Assert
    await waitFor(() => {
      expect(recordedWalkthroughOutcome()).toBe('Skipped')
    })
    expect(screen.queryByRole('dialog', { name: firstWalkthroughStep.title })).toBeNull()
  })

  it('should show again from Show walkthrough again, record Done, and leave the selection in the URL alone', async () => {
    // Arrange
    recordWalkthroughSeen()
    const params = new URLSearchParams({ patient: 'p1', r: '1y', v: 'chart' })
    params.append(SERIES_PARAM, glucoseSeries?.id ?? '')
    window.history.replaceState(null, '', `/health-viewer/?${params.toString()}`)
    launchWith(stubLaunch('p1', recordResponses()))
    renderApp()
    await waitFor(() => seriesCheckbox(glucoseSeries?.label ?? ''))

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Show walkthrough again' }))
    const lastPopover = await PLOTS_WALKTHROUGH_STEPS.slice(1).reduce(async (shown, { title }) => {
      fireEvent.click(within(await shown).getByRole('button', { name: 'Next' }))
      return findWalkthroughPopover(title)
    }, findWalkthroughPopover(firstWalkthroughStep.title))
    fireEvent.click(within(lastPopover).getByRole('button', { name: 'Done' }))

    // Assert
    await waitFor(() => {
      expect(recordedWalkthroughOutcome()).toBe('Finished')
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe(`?${params.toString()}`)
  })
})
