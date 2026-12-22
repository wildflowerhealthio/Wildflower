import { cleanup, screen } from '@testing-library/react'
import type * as Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import type {
  MedicationRequestCursor,
  MedicationRequestPage,
  PatientPage,
  SmartHandshake,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { MedicationRequest, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import type { InteractionCatalog } from '@wildflowerhealthio/medication-interaction-core-js'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import type { PendingConnection } from '@wildflowerhealthio/smart-app-react'
import { Effect, Option, Schema } from 'effect'
import { afterEach, beforeEach, expect, vi } from 'vite-plus/test'

// The seams `App` composes: the handshake hook (its state is driven per
// test), the paged MedicationRequest read (whose page / rejection is stubbed,
// and whose cursor records the patient scope), the Patient reads behind the
// patient picker and the patient line (every id is a patient but
// `MISSING_PATIENT_ID`), and the DDInter catalog load
// (unresolved by default so interaction tests control it). The real
// `useSmartHandshake` dedup is covered in the slice, and the picker in
// `smart-app-react`; the tests drive their results to exercise the app's own
// query wiring, routing, paging, the load-everything driver, and error
// surfacing.

// The real module, for the parts of it the fake keeps: the handshake's
// runtime is a real one, which the gate provides. `importActual` reads past the mock this
// file stands in for, so loading it here does not load the fake again.
const smart = await vi.importActual<typeof Smart>('@wildflowerhealthio/fhir-r4-react/smart')

/** The id of the one patient the fake server has none under: its read answers 404. */
const MISSING_PATIENT_ID = 'bogus'

/** The handshake each render sees. */
const handshakeMock = vi.fn<() => SmartHandshake>()
/** One MedicationRequest page read, by its cursor. */
const fetchMock = vi.fn<(cursor: MedicationRequestCursor) => Promise<MedicationRequestPage>>()
/** One page of the picker's patients. */
const patientPageMock = vi.fn<() => Promise<PatientPage>>()
/** The DDInter catalog load. */
const catalogMock = vi.fn<() => Promise<unknown>>()
/** Carrying a failed handshake back to the app root. */
const launchFailureRedirectMock = vi.fn<(handshake: SmartHandshake) => void>()

/**
 * The test double of `@wildflowerhealthio/fhir-r4-react/smart`, over the
 * mocks above; a test file mocks the module with it:
 *
 * ```ts
 * vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async () =>
 *   (await import('../test-utils/app-fakes.ts')).smartModuleFake()
 * )
 * ```
 *
 * It imports nothing of the app's, so the mock factory loads it without
 * loading the module it stands in for.
 */
const smartModuleFake = (): Record<string, unknown> => ({
  ...smart,
  useSmartHandshake: () => handshakeMock(),
  useRedirectToRootOnFailure: (handshake: SmartHandshake) => {
    launchFailureRedirectMock(handshake)
  },
  fetchMedicationRequestPage: (cursor: MedicationRequestCursor) =>
    Effect.promise(() => fetchMock(cursor)),
  fetchPatientPage: () => Effect.promise(() => patientPageMock()),
  fetchPatient: (patientId: string) =>
    Effect.succeed(
      patientId === MISSING_PATIENT_ID
        ? Option.none()
        : Option.some({ resourceType: 'Patient', id: patientId, name: [] })
    ),
})

/** The test double of the routes' `-interaction-catalog.ts`, over {@link catalogMock}. */
const interactionCatalogModuleFake = (): Record<string, unknown> => ({
  getInteractionCatalog: () => catalogMock(),
})

/** The directory the app is served from in these tests. */
const BASEPATH = '/medications/'

/**
 * A completed handshake whose launch put `patientId` in context. Every read
 * is a (mocked) reader, so nothing goes out to its server.
 */
const handshakeLaunchedWith = (patientId: string | null): SmartHandshake =>
  smart.SmartHandshake.Ready({
    runtime: smart.smartRuntimeFor(
      new smart.SmartConnection({
        fhirBaseUrl: smart.decodeFhirBaseUrl('https://fhir.example'),
        accessToken: Option.some('token'),
        launchPatientId: Option.fromNullable(patientId),
        grantedScopes: [],
      })
    ),
  })

/** A handshake still exchanging the code. */
const connectingHandshake: SmartHandshake = smart.SmartHandshake.Connecting()

/** A handshake that failed with `reason`. */
const failedHandshake = (reason: string): SmartHandshake =>
  smart.SmartHandshake.Failed({ error: new smart.CallbackStateMismatch({ reason }) })

/**
 * The connection the app root hands the app's `SmartHandshakeGate`: a sign-in
 * back at {@link BASEPATH}. The handshake is mocked, so `completing` never runs.
 */
const PENDING_SIGN_IN: PendingConnection = {
  completing: Effect.never,
  launchErrorTag: 'HandshakeFailed',
  appRootRedirectUri: `https://medications.example${BASEPATH}`,
  onConnected: () => undefined,
}

/** A launch with patient `p1` in context, which the app opens on. */
const readyHandshake = handshakeLaunchedWith('p1')

/** An empty terminal page: no rows, no further cursor. */
const lastPage: MedicationRequestPage = { items: [], nextPageUrl: null, droppedEntryCount: 0 }

/** One page of patients for the picker: Ada Lovelace, `p2`. */
const patientPage: PatientPage = {
  items: [
    Schema.decodeUnknownSync(Patient.Schema)({
      resourceType: 'Patient',
      id: 'p2',
      name: [{ given: ['Ada'], family: 'Lovelace' }],
    }),
  ],
  nextPageUrl: null,
  droppedEntryCount: 0,
}

/** A non-terminal empty page pointing at the given next cursor. */
const pageTo = (next: number): MedicationRequestPage => ({
  items: [],
  nextPageUrl: `https://fhir.example/MedicationRequest?p=${next}`,
  droppedEntryCount: 0,
})

/** Decode a request the way the paged read does: with its server `id` required. */
const decodeRequest = Schema.decodeUnknownSync(withMandatoryId(MedicationRequest.Schema))

/** An active atorvastatin request under the given server `id`. */
const atorvastatin = (id: string): MedicationRequestPage['items'][number] =>
  decodeRequest({
    resourceType: 'MedicationRequest',
    id,
    status: 'active',
    intent: 'order',
    subject: { reference: 'Patient/1' },
    medicationCodeableConcept: { text: 'Atorvastatin 20 mg tablet' },
  })

/** A valid, empty DDInter catalog: enough for the report shell to render. */
const emptyCatalog: InteractionCatalog = {
  source: { name: 'DDInter', url: 'https://ddinter.scbdd.com/' },
  drugs: [],
  pairs: new Map(),
}

/** Ready handshake + the given pages, ending on a terminal page. */
const arrangePages = (pageCount: number): void => {
  handshakeMock.mockReturnValue(readyHandshake)
  for (let page = 1; page < pageCount; page += 1) {
    fetchMock.mockResolvedValueOnce(pageTo(page + 1))
  }
  fetchMock.mockResolvedValueOnce(lastPage)
}

/** A quiet IntersectionObserver: the end of the list mounts but never enters the view. */
const stubQuietIntersectionObserver = (): void => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    }
  )
}

/** Wait for the first page to land: the tabs replace the loading line. */
const awaitFirstPage = async (): Promise<void> => {
  expect(await screen.findByRole('navigation', { name: 'Medication views' })).toBeDefined()
}

/** The tab strip's link to `label`. */
const tabLink = (label: string): HTMLElement => screen.getByRole('link', { name: label })

/** The address bar's path under {@link BASEPATH}. */
const currentRoute = (): string => window.location.pathname.slice(BASEPATH.length)

/**
 * Register, for each test of the calling file, the browser APIs the page
 * needs that jsdom lacks (`RouteTabs`'s, from `react-tundraish/test-helpers`),
 * and afterwards unmount, put them back, and reset every fake to its default:
 * the catalog unresolved. Call it once at the top level of a file that renders
 * the app.
 */
const setUpEachAppTest = (): void => {
  beforeEach(() => {
    // Unresolved by default: interaction tests opt into a resolved catalog.
    catalogMock.mockReturnValue(new Promise(() => {}))
    // `RouteTabs`'s browser APIs, put back as the test finishes.
    return stubRouteTabsBrowserApis()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    handshakeMock.mockReset()
    fetchMock.mockReset()
    patientPageMock.mockReset()
    catalogMock.mockReset()
    launchFailureRedirectMock.mockReset()
  })
}

export {
  connectingHandshake,
  failedHandshake,
  PENDING_SIGN_IN,
  arrangePages,
  atorvastatin,
  awaitFirstPage,
  BASEPATH,
  catalogMock,
  currentRoute,
  emptyCatalog,
  fetchMock,
  handshakeLaunchedWith,
  handshakeMock,
  interactionCatalogModuleFake,
  lastPage,
  launchFailureRedirectMock,
  MISSING_PATIENT_ID,
  pageTo,
  patientPage,
  patientPageMock,
  readyHandshake,
  setUpEachAppTest,
  smartModuleFake,
  stubQuietIntersectionObserver,
  tabLink,
}
