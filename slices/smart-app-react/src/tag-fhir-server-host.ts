import type { SmartConnection } from '@wildflowerhealthio/fhir-r4-react/smart'
import { redactServerHost, Sentry, setFhirServerHost } from '@wildflowerhealthio/telemetry-web'

/**
 * Tag Sentry's events with the host of the FHIR server `connection` names. A
 * server URL that does not parse is reported, and tagged as having no host.
 * The report leaves the URL out, and the URL is redacted as written: it can
 * name the server in a shape no URL scrubbing recognizes, such as a bare
 * hostname.
 */
const tagFhirServerHost = (connection: SmartConnection): void => {
  const fhirServerUrl = URL.parse(connection.fhirBaseUrl)
  if (fhirServerUrl === null) {
    redactServerHost(connection.fhirBaseUrl)
    Sentry.captureException(new Error("The SMART handshake's FHIR server is not a URL"), {
      tags: { source: 'fhir-server-host' },
    })
  }
  setFhirServerHost(fhirServerUrl === null ? null : fhirServerUrl.host)
}

export { tagFhirServerHost }
