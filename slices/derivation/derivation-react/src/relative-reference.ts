import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Option, pipe } from 'effect'

/**
 * A literal reference to one resource on this server: a type and an id by
 * FHIR's id grammar, and an optional `/_history/<version>`, which names the
 * same resource.
 */
const RELATIVE_REFERENCE =
  /^([A-Z][A-Za-z]*)\/([A-Za-z0-9\-.]{1,64})(?:\/_history\/([A-Za-z0-9\-.]{1,64}))?$/u

/**
 * An id made only of dots: FHIR's id grammar admits it, but a URL resolves
 * `.` and `..` away, so it names no resource a request can reach.
 */
const ONLY_DOTS = /^\.+$/u

/** One resource on this server a reference names, and the version it names, if any. */
interface RelativeReference {
  readonly resourceType: string
  readonly id: string
  /** The `/_history/<version>` it names: some for a versioned reference, none otherwise. */
  readonly version: Option.Option<string>
}

/**
 * The type, id and version `reference` names on the server at `fhirBaseUrl`: a
 * relative reference (`Device/abc`, `Device/abc/_history/2`), or the same as
 * an absolute URL under that base and no other. None for another server's
 * URL, a `urn:uuid:`, a contained `#id`, an id made only of dots, or
 * anything else. The one place this package, and an app over it, reads a
 * reference's type, id and version.
 */
const relativeReferenceOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (reference: string): Option.Option<RelativeReference> =>
    pipe(
      reference.startsWith(`${fhirBaseUrl}/`) ? reference.slice(fhirBaseUrl.length + 1) : reference,
      (relative) => Option.fromNullable(RELATIVE_REFERENCE.exec(relative)),
      Option.map((match): RelativeReference => ({
        resourceType: match[1] ?? '',
        id: match[2] ?? '',
        version: Option.fromNullable(match[3]),
      })),
      Option.filter(({ id }) => !ONLY_DOTS.test(id))
    )

export { relativeReferenceOf }
export type { RelativeReference }
