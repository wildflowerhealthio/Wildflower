import { Server } from '@wildflowerhealthio/fhir-r4-in-process-server'
import type { SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { Effect, Option } from 'effect'

import { fetchDemoSeed, PUBLISHED_DEMO_PEOPLE } from './demo-seed.ts'

/**
 * A SMART app's in-browser demo, as `smart-app-react`'s `SmartAppRoot` opens
 * one.
 *
 * @packageDocumentation
 */

/** The runtime of a demo on `server`: every scope granted, and no launch patient. */
const runtimeOver = (server: Server.Type): SmartRuntime =>
  inProcessSmartRuntime({ server, launchPatientId: Option.none() })

/**
 * The runtime of a demo over everyone the data repo publishes: a new FHIR
 * server in the page, holding their records, with every scope granted and no
 * launch patient, so the app has its reader pick one.
 *
 * @returns The runtime; rejects, naming the file, when the snapshot cannot be
 *   read
 */
const openPublishedDemo = (): Promise<SmartRuntime> =>
  fetchDemoSeed(PUBLISHED_DEMO_PEOPLE).pipe(
    Effect.flatMap((seedResources) => Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources })),
    Effect.map(runtimeOver),
    Effect.runPromise
  )

/**
 * The runtime of a demo over a new FHIR server in the page that holds nothing,
 * for the app that loads the records itself.
 */
const openEmptyDemo = (): Promise<SmartRuntime> =>
  Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: [] }).pipe(
    Effect.map(runtimeOver),
    Effect.runPromise
  )

export { openEmptyDemo, openPublishedDemo }
