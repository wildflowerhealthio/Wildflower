import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  type FhirBaseUrl,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  DEMO_COPY,
  EMPTY_SERVER_COPY,
  type InProcessServerCopy,
  type ServerPresetGroup,
} from '@wildflowerhealthio/smart-app-core'
import { Array as Arr, type Option } from 'effect'

/**
 * A server that runs inside the page: a server like any other, at an address of
 * its own, which is all that says which was picked. It answers FHIR, except in
 * Wildflower Authorization, where it answers the authorization API.
 */
interface InProcessServer {
  readonly fhirBaseUrl: FhirBaseUrl
  readonly copy: InProcessServerCopy
}

/** The app's in-browser demo. */
const DEMO_SERVER: InProcessServer = {
  fhirBaseUrl: decodeFhirBaseUrl(IN_PROCESS_BASE_URL.href),
  copy: DEMO_COPY,
}

/** The server that starts with no records. */
const EMPTY_SERVER: InProcessServer = {
  fhirBaseUrl: decodeFhirBaseUrl(EMPTY_IN_PROCESS_BASE_URL.href),
  copy: EMPTY_SERVER_COPY,
}

/** Every server inside the page, in the order a connect menu lists them. */
const IN_PROCESS_SERVERS: readonly InProcessServer[] = [DEMO_SERVER, EMPTY_SERVER]

/** The server inside the page at `fhirBaseUrl`; `None` when that is a server on the network. */
const inProcessServerAt = (fhirBaseUrl: FhirBaseUrl): Option.Option<InProcessServer> =>
  Arr.findFirst(IN_PROCESS_SERVERS, (server) => server.fhirBaseUrl === fhirBaseUrl)

/** The servers inside the page as a connect menu lists them, before the servers on the network. */
const IN_PROCESS_SERVER_PRESET_GROUPS: readonly ServerPresetGroup[] = IN_PROCESS_SERVERS.map(
  ({ fhirBaseUrl, copy }) => ({
    name: copy.groupName,
    address: fhirBaseUrl,
    notice: copy.groupNotice,
    presets: [{ label: copy.presetLabel, url: fhirBaseUrl }],
  })
)

export {
  DEMO_SERVER,
  EMPTY_SERVER,
  IN_PROCESS_SERVER_PRESET_GROUPS,
  type InProcessServer,
  inProcessServerAt,
}
