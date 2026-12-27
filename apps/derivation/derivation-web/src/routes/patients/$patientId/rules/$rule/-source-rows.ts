import { relativeReferenceOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  Observation,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Option, pipe, Schema } from 'effect'

/**
 * How the saved value names a source: by its Provenance, at the version it
 * gives if any, or only in its own `derivedFrom`.
 */
type SavedNaming = Data.TaggedEnum<{
  ByProvenance: { readonly version: Option.Option<string> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BySavedValueOnly: Record<never, never>
}>

const SavedNaming = Data.taggedEnum<SavedNaming>()

/**
 * Where a source that does not count for the value now stands, as far as the
 * rule's searches tell:
 *
 * - `Read`: the rule reads it, and it counts for no part of this value.
 * - `Unreadable`: the rule would read it, and it could not be decoded.
 * - `NotRead`: still on the server, and the rule no longer reads it: it is
 *   retracted (its status, `retractedAs`), or no longer of a kind it reads.
 * - `NotFound`: not among what the searches found; the page did not look
 *   it up by id, so it says no more than that.
 */
type NotCountingNow = Data.TaggedEnum<{
  Read: { readonly resource: FhirResourceWithId }
  Unreadable: { readonly resource: FhirResourceWithId }
  NotRead: { readonly resource: FhirResourceWithId; readonly retractedAs: Option.Option<string> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotFound: Record<never, never>
}>

const NotCountingNow = Data.taggedEnum<NotCountingNow>()

/**
 * One source's standing: it counts for the value now, named when saved or
 * not; or the saved value names it and it counts no longer, and why.
 */
type SourceStanding = Data.TaggedEnum<{
  CountsNow: {
    readonly resource: FhirResourceWithId
    readonly whenSaved: Option.Option<SavedNaming>
  }
  CountsNoLonger: { readonly whenSaved: SavedNaming; readonly now: NotCountingNow }
}>

const SourceStanding = Data.taggedEnum<SourceStanding>()

/** One source of a value: the words its reference is listed in, and where it stands. */
interface SourceRow {
  /** `Observation/<id>`, with no version; or what a reference with no address says. */
  readonly reference: string
  readonly standing: SourceStanding
}

/**
 * What the rule's searches found of the patient's own record, for telling
 * where a source that counts no longer stands.
 */
interface SourcesFound {
  /** What the rule read. */
  readonly read: ReadonlyArray<FhirResourceWithId>
  /** What the rule would read and could not decode. */
  readonly unreadable: ReadonlyArray<FhirResourceWithId>
  /** Everything the searches found, the rule's or not. */
  readonly found: ReadonlyArray<FhirResourceWithId>
}

/** The resource under `reference` in `resources`, if there is one. */
const resourceAt = (
  resources: ReadonlyArray<FhirResourceWithId>,
  reference: string
): Option.Option<FhirResourceWithId> =>
  Arr.findFirst(resources, (resource) => literalReferenceOf(resource) === reference)

/** The status that retracts `resource`, when it is an Observation with one. */
const retractionOf = (resource: FhirResourceWithId): Option.Option<string> =>
  pipe(
    Option.liftPredicate(Schema.is(Schema.typeSchema(Observation.Schema)))(resource),
    Option.map(({ status }) => status),
    Option.filter((status) => Observation.RETRACTED_STATUSES.has(status))
  )

/** Where a source under `reference` that does not count now stands, by what was found. */
const notCountingNowOf = (sourcesFound: SourcesFound, reference: string): NotCountingNow =>
  pipe(
    resourceAt(sourcesFound.read, reference),
    Option.map((resource) => NotCountingNow.Read({ resource })),
    Option.orElse(() =>
      Option.map(resourceAt(sourcesFound.unreadable, reference), (resource) =>
        NotCountingNow.Unreadable({ resource })
      )
    ),
    Option.orElse(() =>
      Option.map(resourceAt(sourcesFound.found, reference), (resource) =>
        NotCountingNow.NotRead({ resource, retractedAs: retractionOf(resource) })
      )
    ),
    Option.getOrElse(() => NotCountingNow.NotFound())
  )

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
 * A source a value names (`derivedFrom`), in the words a page lists it in:
 * `Observation/<id>` by the one reading of references; when it has no
 * reference that reads, what it does say: its reference as written, its
 * identifier (`identifier <system>|<value>`), or its display
 * (`"Night spans"`). Two that say different things stay two.
 */
const namedSourceOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  ({ reference, identifier, display }: IdentifierAndReference.ReferenceType): string =>
    pipe(
      Option.fromNullable(reference),
      Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
      Option.map(({ resourceType, id }) => `${resourceType}/${id}`),
      Option.orElse(() => Option.fromNullable(reference)),
      Option.orElse(() =>
        Option.map(
          Option.fromNullable(identifier?.value),
          (value) => `identifier ${identifier?.system?.href ?? 'with no system'}|${value}`
        )
      ),
      Option.orElse(() => Option.map(Option.fromNullable(display), (named) => `"${named}"`)),
      Option.getOrElse(() => 'a reference that says nothing')
    )

/**
 * The rows of a value's sources table: each source that counts now, in its
 * order, then each the saved value's Provenance names that does not, then
 * each only the saved value itself names (`namedBySavedValue`, its
 * `derivedFrom`), so the table lists every source the page compares; each
 * with where it stands by `sourcesFound`. `savedSources` is none when there
 * is no Provenance to compare with. A source is the same whichever way it
 * is written, read on the server at `fhirBaseUrl`.
 */
const sourceRowsOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (
    sourcesNow: ReadonlyArray<FhirResourceWithId>,
    savedSources: Option.Option<ReadonlyArray<string>>,
    namedBySavedValue: ReadonlyArray<IdentifierAndReference.ReferenceType>,
    sourcesFound: SourcesFound
  ): ReadonlyArray<SourceRow> => {
    const byProvenance = Arr.dedupeWith(
      pipe(
        savedSources,
        Option.getOrElse((): ReadonlyArray<string> => []),
        Arr.map(versionedReferenceOf(fhirBaseUrl))
      ),
      (left, right) => left.reference === right.reference
    )
    const bySavedValue = Arr.dedupe(namedBySavedValue.map(namedSourceOf(fhirBaseUrl)))
    const savedNamingOf = (reference: string): Option.Option<SavedNaming> =>
      pipe(
        Arr.findFirst(byProvenance, (named) => named.reference === reference),
        Option.map(({ version }) => SavedNaming.ByProvenance({ version })),
        Option.orElse(() =>
          bySavedValue.includes(reference)
            ? Option.some(SavedNaming.BySavedValueOnly())
            : Option.none()
        )
      )
    const nowReferences = sourcesNow.map(literalReferenceOf)
    const rowsNow = sourcesNow.map((resource): SourceRow => ({
      reference: literalReferenceOf(resource),
      standing: SourceStanding.CountsNow({
        resource,
        whenSaved: savedNamingOf(literalReferenceOf(resource)),
      }),
    }))
    const counted = (reference: string): boolean => nowReferences.includes(reference)
    const rowNoLonger = (reference: string, whenSaved: SavedNaming): SourceRow => ({
      reference,
      standing: SourceStanding.CountsNoLonger({
        whenSaved,
        now: notCountingNowOf(sourcesFound, reference),
      }),
    })
    const rowsNoLonger = [
      ...byProvenance
        .filter(({ reference }) => !counted(reference))
        .map(({ reference, version }) =>
          rowNoLonger(reference, SavedNaming.ByProvenance({ version }))
        ),
      ...bySavedValue
        .filter(
          (reference) =>
            !counted(reference) && !byProvenance.some((named) => named.reference === reference)
        )
        .map((reference) => rowNoLonger(reference, SavedNaming.BySavedValueOnly())),
    ]
    return [...rowsNow, ...rowsNoLonger]
  }

export { namedSourceOf, NotCountingNow, SavedNaming, SourceStanding, sourceRowsOf }
export type { SourceRow, SourcesFound }
