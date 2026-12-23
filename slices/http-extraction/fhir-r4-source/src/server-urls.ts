/**
 * The URLs the FHIR server kinds claim, each yielding the server's root: one
 * matcher per kind, and the root of a request one of them claimed.
 *
 * @packageDocumentation
 */
import {
  type HttpMethod,
  UrlMatch,
  type UrlMatcher,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { Array as Arr, type Option } from 'effect'

/** `…://host/Patient/<id>` with optional query string, no further path. */
const patientUrl = UrlMatch.make({
  verb: ['GET'],
  segments: [UrlMatch.literal('Patient'), UrlMatch.id],
})

/** `…://host/Observation/<id>` with optional query string, no further path. */
const observationUrl = UrlMatch.make({
  verb: ['GET'],
  segments: [UrlMatch.literal('Observation'), UrlMatch.id],
})

/**
 * `…://host/Observation?…`. The `mustHaveQuery` boundary keeps the
 * list pattern disjoint from `ObservationResponseKind` (`/Observation/<id>`),
 * so order in the source's response kinds is not load-bearing.
 */
const observationListUrl = UrlMatch.make({
  verb: ['GET'],
  segments: [UrlMatch.literal('Observation')],
  end: 'mustHaveQuery',
})

/** `…://host/DocumentReference/<id>` with optional query string, no further path. */
const documentReferenceUrl = UrlMatch.make({
  verb: ['GET'],
  segments: [UrlMatch.literal('DocumentReference'), UrlMatch.id],
})

/** `…://host/Binary/<id>` with optional query string, no further path. */
const binaryUrl = UrlMatch.make({
  verb: ['GET'],
  segments: [UrlMatch.literal('Binary'), UrlMatch.id],
})

/** Every URL a FHIR server kind here claims, one matcher per kind; the kinds claim disjoint URLs. */
const fhirServerUrls: readonly UrlMatcher[] = [
  patientUrl,
  observationUrl,
  observationListUrl,
  documentReferenceUrl,
  binaryUrl,
]

/**
 * The root of the FHIR server a request one of the kinds claimed went to:
 * what the claiming kind's own matcher yields for it, so the root its
 * records were detached under. `None` for a request no kind here claims.
 */
const serverRootOf = (request: {
  readonly url: string
  readonly method: Option.Option<HttpMethod>
}): Option.Option<string> =>
  Arr.findFirst(fhirServerUrls, (claims) => claims(request.url, request.method))

export {
  binaryUrl,
  documentReferenceUrl,
  observationListUrl,
  observationUrl,
  patientUrl,
  serverRootOf,
}
