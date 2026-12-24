import { Server } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { Effect, Option } from 'effect'

import { inProcessTransport } from './in-process-transport.ts'
import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  grantedScopesOf,
  IN_PROCESS_BASE_URL,
  SmartConnection,
} from './smart-connection.ts'
import { smartRuntimeFor, type SmartRuntime } from './smart-runtime.ts'

/** Every interaction on every resource type; `system/` covers the `patient/` and `user/` contexts too. */
const EVERY_FHIR_SCOPE = grantedScopesOf('system/*.cruds')

/**
 * The `SmartRuntime` of an app connected to `server`: every request the app
 * makes is answered by it, with no token and every FHIR scope granted.
 *
 * @param server - The server the app reads and writes, at its own `baseUrl`
 * @param launchPatientId - The patient the app opens on, or `None` for the
 *   app to have its reader pick one
 *
 * @remarks
 * The caller keeps `server`, so releasing the runtime loses nothing written
 * to it, and two runtimes over one server see each other's writes.
 */
const inProcessSmartRuntime = ({
  server,
  launchPatientId,
}: {
  readonly server: Server.Type
  readonly launchPatientId: Option.Option<string>
}): SmartRuntime =>
  smartRuntimeFor(
    new SmartConnection({
      fhirBaseUrl: decodeFhirBaseUrl(server.baseUrl.href),
      accessToken: Option.none(),
      launchPatientId,
      grantedScopes: EVERY_FHIR_SCOPE,
    }),
    inProcessTransport(server)
  )

/**
 * The `SmartRuntime` of an app connected to a new server that holds no
 * records, at {@link EMPTY_IN_PROCESS_BASE_URL}, with no launch patient. Each
 * run makes another server, so nothing written to one is in the next.
 */
const emptyServerSmartRuntime: Effect.Effect<SmartRuntime> = Effect.map(
  Server.make({ baseUrl: EMPTY_IN_PROCESS_BASE_URL, seedResources: [] }),
  (server) => inProcessSmartRuntime({ server, launchPatientId: Option.none() })
)

export { emptyServerSmartRuntime, IN_PROCESS_BASE_URL, inProcessSmartRuntime }
