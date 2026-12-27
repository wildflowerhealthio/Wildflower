import { relativeReferenceOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, pipe } from 'effect'

/**
 * One source of a value, as it counts now and as the saved value's
 * Provenance names it.
 */
interface SourceRow {
  /** `Observation/<id>`, with no version. */
  readonly reference: string
  /** The resource as read now: it counts now, or was found and counts no more. None when it is not found. */
  readonly found: Option.Option<FhirResourceWithId>
  /** Whether it counts for the value the rule makes now. */
  readonly countsNow: boolean
  /** The version the Provenance names it at; none when the Provenance does not name it. */
  readonly versionWhenSaved: Option.Option<string>
  /** Whether the Provenance names it at all, with a version or none. */
  readonly countedWhenSaved: boolean
}

/**
 * A reference as a Provenance names it, read by the one reading of
 * references: `Observation/1/_history/4`, relative or under the server's
 * base, as `Observation/1` and its version. One it cannot read stays as it
 * is written, with no version.
 */
const versionedReferenceOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (named: string): { readonly reference: string; readonly version: Option.Option<string> } =>
    pipe(
      relativeReferenceOf(fhirBaseUrl)(named),
      Option.map(({ resourceType, id, version }) => ({
        reference: `${resourceType}/${id}`,
        version,
      })),
      Option.getOrElse(() => ({ reference: named, version: Option.none<string>() }))
    )

/**
 * The rows of a value's sources table: each source that counts now, in its
 * order, then each the saved value's Provenance names that does not, found
 * among `found` when it still is. `savedSources` is none when there is no
 * Provenance to compare with. A source is the same whichever way the
 * Provenance writes its reference, read on the server at `fhirBaseUrl`.
 */
const sourceRowsOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (
    sourcesNow: ReadonlyArray<FhirResourceWithId>,
    savedSources: Option.Option<ReadonlyArray<string>>,
    found: ReadonlyArray<FhirResourceWithId>
  ): ReadonlyArray<SourceRow> => {
    const saved = pipe(
      savedSources,
      Option.getOrElse((): ReadonlyArray<string> => []),
      Arr.map(versionedReferenceOf(fhirBaseUrl))
    )
    const savedVersionOf = (reference: string): Option.Option<Option.Option<string>> =>
      pipe(
        Arr.findFirst(saved, (named) => named.reference === reference),
        Option.map(({ version }) => version)
      )
    const nowReferences = new Set(sourcesNow.map(literalReferenceOf))
    const rowsNow = sourcesNow.map((source): SourceRow => {
      const versionNamed = savedVersionOf(literalReferenceOf(source))
      return {
        reference: literalReferenceOf(source),
        found: Option.some(source),
        countsNow: true,
        versionWhenSaved: Option.flatten(versionNamed),
        countedWhenSaved: Option.isSome(versionNamed),
      }
    })
    const rowsGone = Arr.dedupeWith(
      saved.filter(({ reference }) => !nowReferences.has(reference)),
      (left, right) => left.reference === right.reference
    ).map(({ reference, version }): SourceRow => ({
      reference,
      found: Arr.findFirst(found, (resource) => literalReferenceOf(resource) === reference),
      countsNow: false,
      versionWhenSaved: version,
      countedWhenSaved: true,
    }))
    return [...rowsNow, ...rowsGone]
  }

export { sourceRowsOf }
export type { SourceRow }
