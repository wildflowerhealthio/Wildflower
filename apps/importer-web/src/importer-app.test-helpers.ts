import type { HttpClient } from '@effect/platform'
import { createBrowserHistory } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import {
  buildSmartRouterContext,
  decodeFhirBaseUrl,
  SmartConnection,
  SmartRuntimeContext,
  smartRuntimeFor,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { emitHar, HarFromJson } from '@wildflowerhealthio/http-archive'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import type { SmartAppPage } from '@wildflowerhealthio/smart-app-react'
import type { TraceBody } from '@wildflowerhealthio/web-trace-core'
import {
  CAPTURE_FLOOR,
  jsonBody,
  traceExchange,
} from '@wildflowerhealthio/web-trace-core/test-helpers'
import { Effect, type Layer, Option, Schema } from 'effect'
import { createElement } from 'react'
import { onTestFinished, vi } from 'vite-plus/test'

import { ImporterApp } from './app.tsx'

/** The directory the app is served from in these tests. */
const BASEPATH = '/importer/'

/**
 * jsdom's `TextEncoder` hands back a `Uint8Array` from a realm the source file codec's
 * `Uint8ArrayFromSelf` schema rejects on `instanceof` — a purely jsdom artifact,
 * since a browser has one realm and a real capture's bytes always satisfy the
 * check. Re-wrapping the encoder's output through the ambient `Uint8Array`
 * reproduces the single-realm behaviour the confirm step's local-upload encode
 * has in a browser (the same workaround `importer-screen.test.tsx` carries).
 */
const AmbientTextEncoder = globalThis.TextEncoder
class RealmSafeTextEncoder extends AmbientTextEncoder {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(super.encode(input))
  }
}

/**
 * Stub the browser APIs the page reads that jsdom lacks or gets wrong:
 * `window.scrollTo`, which the router resets the scroll with on each
 * navigation, those `RouteTabs` reads (`react-tundraish/test-helpers`), and
 * `TextEncoder` ({@link RealmSafeTextEncoder}).
 *
 * @returns Put them back, and every other stubbed global: a `beforeEach`
 *   returns it, so it runs as the test finishes.
 */
const stubPageBrowserApis = (): (() => void) => {
  vi.stubGlobal('scrollTo', () => {})
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
  const restoreRouteTabsBrowserApis = stubRouteTabsBrowserApis()
  return () => {
    vi.unstubAllGlobals()
    restoreRouteTabsBrowserApis()
  }
}

/**
 * Put `route` under {@link BASEPATH} in the address bar, and hand back the
 * page over it: a browser history the test destroys as it finishes (as a page
 * would never need to), under {@link BASEPATH}.
 */
const pageAt = (route: string): SmartAppPage => {
  window.history.replaceState(null, '', `${BASEPATH}${route}`)
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
  })
  return { history, basepath: BASEPATH }
}

/** The address bar's path under {@link BASEPATH}. */
const currentRoute = (): string => window.location.pathname.slice(BASEPATH.length)

/**
 * Render the Importer on `page` through the **real** SMART runtime, connected
 * to `fhirBaseUrl` with `accessToken`, over `transport`, as the app's
 * `SmartHandshakeGate` mounts it: provided to the tree, and carried in the
 * router context.
 */
const renderImporterApp = (
  page: SmartAppPage,
  {
    fhirBaseUrl,
    accessToken,
    transport,
  }: {
    readonly fhirBaseUrl: string
    readonly accessToken: string
    readonly transport: Layer.Layer<HttpClient.HttpClient>
  }
): void => {
  const runtime = smartRuntimeFor(
    new SmartConnection({
      fhirBaseUrl: decodeFhirBaseUrl(fhirBaseUrl),
      accessToken: Option.some(accessToken),
      launchPatientId: Option.none(),
      grantedScopes: [],
    }),
    transport
  )
  render(
    createElement(
      SmartRuntimeContext,
      { value: runtime },
      createElement(ImporterApp, { page, context: buildSmartRouterContext(runtime) })
    )
  )
}

/** A stored FHIR-JSON body, as the capture side would hold it. */
const storedJson = (value: unknown): TraceBody => ({
  _tag: 'StoredBody',
  contentType: 'application/fhir+json',
  data: jsonBody(value),
  size: JSON.stringify(value).length,
  hash: 'RBNvo1WzZ4oRRq0W9+hknpT7T8If536DEMBg9hyq/4o=',
})

/** A minimal FHIR searchset wrapping the given resources. */
const searchsetOf = (...resources: readonly unknown[]): Record<string, unknown> => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource })),
})

/**
 * A HAR the `fhir-r4` source recognizes: a Patient read and an Observation
 * searchset off one server, built through `web-trace-core`'s own `emitHar` so it
 * is shaped exactly like a real capture. Reads into 1 Patient + 2 Observations
 * about that Patient.
 */
const RECOGNIZED_HAR: string = Effect.runSync(
  Schema.encode(HarFromJson)(
    emitHar(
      [
        traceExchange({
          requestId: 'req-0',
          url: 'https://r4.example.org/baseR4/Patient/pat-7?_format=json',
          headers: [['content-type', 'application/fhir+json']],
          body: storedJson({ resourceType: 'Patient', id: 'pat-7' }),
          startedAtMillis: CAPTURE_FLOOR,
        }),
        traceExchange({
          requestId: 'req-1',
          url: 'https://r4.example.org/baseR4/Observation?subject%3APatient=pat-7&_count=250',
          headers: [['content-type', 'application/fhir+json']],
          body: storedJson(
            searchsetOf(
              {
                resourceType: 'Observation',
                id: 'obs-1',
                status: 'final',
                code: { text: 'Weight' },
                subject: { reference: 'Patient/pat-7' },
              },
              {
                resourceType: 'Observation',
                id: 'obs-2',
                status: 'final',
                code: { text: 'Height' },
                subject: { reference: 'Patient/pat-7' },
              }
            )
          ),
          startedAtMillis: CAPTURE_FLOOR + 1000,
        }),
      ],
      { sessionId: 'test-session' }
    )
  )
  // `emitHar` writes `request.method: 'UNKNOWN'` (the capture side never
  // observed a verb); rewrite the wire so the FHIR pool's `verb: ['GET']`
  // matchers claim these entries, mirroring what a real capture that
  // observed the method would carry through.
).replaceAll('"method":"UNKNOWN"', '"method":"GET"')

/** A recognized-HAR `File`, for the OS-picker (`upload`) path. */
const harFile = (name: string): File =>
  new File([RECOGNIZED_HAR], name, { type: 'application/json' })

export {
  BASEPATH,
  currentRoute,
  harFile,
  pageAt,
  RECOGNIZED_HAR,
  renderImporterApp,
  searchsetOf,
  stubPageBrowserApis,
}
