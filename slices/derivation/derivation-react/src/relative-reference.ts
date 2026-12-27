import { Option } from 'effect'

/** A relative literal reference taken apart: `Device/abc/_history/2`. */
interface RelativeReference {
  readonly resourceType: string
  readonly id: string
  /** The version a versioned reference names; none for an unversioned one. */
  readonly version: Option.Option<string>
}

/**
 * FHIR's relative literal reference: a type, an id by FHIR's id grammar,
 * and an optional `/_history/<version>`.
 */
const RELATIVE_REFERENCE =
  /^([A-Z][A-Za-z]*)\/([A-Za-z0-9\-.]{1,64})(?:\/_history\/([A-Za-z0-9\-.]{1,64}))?$/u

/**
 * `reference` taken apart, when it is a relative literal reference; none for
 * an absolute URL, a `urn:uuid:`, a contained `#id`, or anything else. The
 * one place this package reads a reference's type, id and version.
 */
const relativeReferenceOf = (reference: string): Option.Option<RelativeReference> =>
  Option.map(Option.fromNullable(RELATIVE_REFERENCE.exec(reference)), (match) => ({
    resourceType: match[1] ?? '',
    id: match[2] ?? '',
    version: Option.fromNullable(match[3]),
  }))

export { relativeReferenceOf }
export type { RelativeReference }
