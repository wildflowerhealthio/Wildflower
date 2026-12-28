import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render } from '@testing-library/react'
import {
  Derivation,
  DerivationProvenance,
  type DerivedObservation,
  RuleDevice,
  SleepPerDay,
} from '@wildflowerhealthio/derivation-core'
import {
  type FakeFhirServer,
  fakeFhirServer,
  type SearchBehaviour,
} from '@wildflowerhealthio/derivation-react/test-helpers'
import { SmartRuntimeContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  type FhirResourceWithId,
  Observation,
  Provenance,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity, WatchDevice } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import type { SmartAppPage } from '@wildflowerhealthio/smart-app-react'
import { DateTime, Option, Schema } from 'effect'
import { createElement, StrictMode } from 'react'
import { onTestFinished } from 'vite-plus/test'

import { DerivationRouter } from './app.tsx'

/**
 * The app's routes end to end over `derivation-react`'s in-memory FHIR
 * server: reads go through the real SMART runtime, plans and values through
 * the real `derivation-core`. Only the handshake is skipped: the router is
 * mounted over the server's runtime directly.
 */

const PATIENT_ID = 'p-1'

/** Another patient on the same server, whose data the pages never show. */
const OTHER_PATIENT_ID = 'p-2'

/** How long one end-to-end test may take: the first in a file also loads every page. */
const END_TO_END_TIMEOUT_MILLIS = 20_000

/** The directory the app is served from in these tests. */
const BASEPATH = '/derivation/'

const SLEEPING = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep]
const RESTFUL = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep]

/** Unix seconds of a wall time written with its offset. */
const secondsAt = (isoWithOffset: string): number =>
  Math.floor(DateTime.toEpochMillis(DateTime.unsafeMake(isoWithOffset)) / 1000)

/** A span a Pebble's sync writes for `patientId`, as wire JSON. */
const wireSpanOf = (
  coding: HealthActivity.Coding,
  start: string,
  end: string,
  patientId: string = PATIENT_ID
): HealthActivity.Observation =>
  HealthActivity.toObservation(
    { coding, startSeconds: secondsAt(start), endSeconds: secondsAt(end) },
    patientId,
    {
      display: 'pebble_time_2_black (emery, firmware 4.9.0)',
      identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: 'first-watch' },
    }
  )

/** A sleeping span of {@link PATIENT_ID}'s from `start` to `end`, wall times with their offsets, as wire JSON. */
const wireSpanAt = (start: string, end: string): HealthActivity.Observation =>
  wireSpanOf(SLEEPING, start, end)

/** The day before `day` (`2026-12-02`), as `2026-12-01`. */
const dayBefore = (day: string): string =>
  DateTime.formatIsoDateUtc(DateTime.subtract(DateTime.unsafeMake(`${day}T12:00:00Z`), { days: 1 }))

/**
 * The spans of the night ending on `day` and a nap that afternoon, Eastern
 * time: a night's sleep, its restful sleep, a daytime sleep and a nap count,
 * four values.
 */
const spansOfDay = (
  day: string,
  patientId: string = PATIENT_ID
): ReadonlyArray<HealthActivity.Observation> => [
  wireSpanOf(SLEEPING, `${dayBefore(day)}T23:00:00-05:00`, `${day}T07:00:00-05:00`, patientId),
  wireSpanOf(RESTFUL, `${day}T01:00:00-05:00`, `${day}T03:00:00-05:00`, patientId),
  wireSpanOf(SLEEPING, `${day}T14:00:00-05:00`, `${day}T14:30:00-05:00`, patientId),
]

/** A sleeping span on the evening of `day` the watch has only begun: no end, so it is left out. */
const unendedSpanOn = (day: string): unknown => {
  const { effectivePeriod, ...span } = wireSpanOf(
    SLEEPING,
    `${day}T22:00:00-05:00`,
    `${day}T22:30:00-05:00`
  )
  return { ...span, effectivePeriod: { start: effectivePeriod.start } }
}

/**
 * An Observation found by the search for sleep spans that no reader can
 * decode: its status is not one FHIR knows.
 */
const undecodableSpanEntry = {
  resourceType: 'Observation',
  id: 'undecodable-span',
  status: 'half-synced',
  code: {
    coding: [
      {
        system: HealthActivity.HEALTH_ACTIVITY_CODING.system,
        code: HealthActivity.HEALTH_ACTIVITY_CODING.code,
      },
    ],
  },
  subject: { reference: `Patient/${PATIENT_ID}` },
}

/** Each wire span as the server holds it once seeded: at version 1. */
const storedSpansOf = (wireSpans: ReadonlyArray<unknown>): ReadonlyArray<FhirResourceWithId> =>
  wireSpans.map((wire) =>
    Schema.decodeUnknownSync(StoredResourceSchema)({
      ...Schema.decodeUnknownSync(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(
        wire
      ),
      meta: { versionId: '1' },
    })
  )

/** What the rule makes of `wireSpans`, as the server would hold them, for `patientId`. */
const madeOf = (
  wireSpans: ReadonlyArray<unknown>,
  patientId: string = PATIENT_ID
): ReadonlyArray<DerivedObservation.Made> =>
  Derivation.run(
    SleepPerDay.derivation,
    Derivation.decodeSources(SleepPerDay.derivation, patientId, storedSpansOf(wireSpans)).decoded,
    Derivation.contextFor(patientId)
  )

/** When the values these tests save were saved. */
const SAVED_AT = DateTime.unsafeMake('2026-12-20T08:02:00Z')

/**
 * Store on `server` what Generate would have saved of `made`: each
 * Observation with its Provenance, and the rule's Device. `changed` alters
 * an Observation before it is stored, as a hand edit would.
 */
const seedSaved = (
  server: FakeFhirServer,
  made: ReadonlyArray<DerivedObservation.Made>,
  changed: (observation: DerivedObservation.Stored) => DerivedObservation.Stored = (observation) =>
    observation
): void => {
  server.seed(RuleDevice.make(SleepPerDay.derivation))
  for (const value of made) {
    server.seed(Schema.encodeSync(Observation.Schema)(changed(value.observation)))
    server.seed(
      Schema.encodeSync(Provenance.Schema)(
        DerivationProvenance.make(
          SleepPerDay.derivation,
          { askedBy: Option.none(), recorded: SAVED_AT },
          DerivationProvenance.Write.Created({ made: value })
        )
      )
    )
  }
}

/** A patient's wire `Patient`. */
const patientWireOf = (id: string, given: string, family: string): unknown => ({
  resourceType: 'Patient',
  id,
  name: [{ given: [given], family }],
  birthDate: '1990-01-01',
})

/** A server holding Ada Lovelace as {@link PATIENT_ID} and Grace Hopper as {@link OTHER_PATIENT_ID}. */
const serverWithPatients = (
  searchBehaviour: SearchBehaviour = { honoursPatient: true }
): FakeFhirServer => {
  const server = fakeFhirServer(searchBehaviour)
  server.seed(patientWireOf(PATIENT_ID, 'Ada', 'Lovelace'))
  server.seed(patientWireOf(OTHER_PATIENT_ID, 'Grace', 'Hopper'))
  return server
}

/**
 * Mount the app's router over `server`, at `route` under {@link BASEPATH},
 * under StrictMode over a retry-free query client. The window's history is
 * destroyed, and what was rendered unmounted, as the test finishes.
 */
const mountDerivationApp = (server: FakeFhirServer, route: string): void => {
  window.history.replaceState(null, '', `${BASEPATH}${route}`)
  const history = createBrowserHistory()
  onTestFinished(() => {
    cleanup()
    history.destroy()
  })
  const page: SmartAppPage = { basepath: BASEPATH, history }
  render(
    createElement(
      StrictMode,
      null,
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          SmartRuntimeContext,
          { value: server.runtime },
          createElement(DerivationRouter, { page, runtime: server.runtime })
        )
      )
    )
  )
}

export {
  BASEPATH,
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
}
