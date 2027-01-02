import { Array as Arr, Either, Schema } from 'effect'

import * as PatientMinimal from './patient-minimal.ts'

/**
 * A `Patient` search's answer read for the patients a picker can list: each
 * entry decoded on its own as a `PatientMinimal`, so one record that doesn't
 * read costs the list that record and no other.
 *
 * @remarks
 * A namespace module: consumers speak `LoosePatientSearchset.Schema` and
 * `LoosePatientSearchset.Type` (from
 * `@wildflowerhealthio/fhir-r4/patient-minimal`). Like `PatientMinimal`, it
 * imports nothing but `effect`.
 *
 * Loose on purpose. The typed client's `Patient` search decodes the whole
 * searchset through `Patient.Schema`, so one stored patient that schema
 * refuses (or an `outcome` entry) fails the search for every patient. A
 * picker lists whatever server it reads, so here:
 *
 * - an entry the search did not match is left out: an `outcome`, a server's
 *   note about the search, and an `include`, a resource brought along with
 *   a match. A match is an entry whose `search.mode` is `match`, or absent;
 * - a match that doesn't read as a `PatientMinimal` (no resource, no `id`,
 *   another resource type, a `gender` that is no FHIR code) is left out and
 *   counted in `droppedEntryCount`, as `fhir-r4-react/smart`'s resource
 *   pages count theirs, and so is an entry that is no entry at all (`null`);
 * - each entry is read on its own, so none costs the list another;
 * - a searchset with no `entry` lists nobody.
 *
 * A body that is no `Bundle` fails: the server answered something other than
 * the search.
 *
 * @packageDocumentation
 */

/** A searchset `Bundle`, read only for its entries, each left as it came. */
const SearchsetEntriesSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(Schema.Array(Schema.Unknown), { nullable: true, default: () => [] }),
})

/** One entry, read only for its resource and how it came to be in the answer. */
const SearchsetEntrySchema = Schema.Struct({
  resource: Schema.optional(Schema.Unknown),
  search: Schema.optional(
    Schema.NullOr(Schema.Struct({ mode: Schema.optional(Schema.NullOr(Schema.String)) }))
  ),
})

const decodeSearchsetEntry = Schema.decodeUnknownOption(SearchsetEntrySchema)
const decodePatientMinimal = Schema.decodeUnknownOption(PatientMinimal.Schema)

/**
 * Why an entry gives the list no patient: `NotAMatch` for an `outcome` or an
 * `include`, and `Dropped` for a match that is no patient, or for what is no
 * entry.
 */
type EntryLeftOut = 'NotAMatch' | 'Dropped'

/** Reads one entry: the patient of a match, or why it gives none. */
const readEntry = (entry: unknown): Either.Either<PatientMinimal.Type, EntryLeftOut> =>
  decodeSearchsetEntry(entry).pipe(
    Either.fromOption((): EntryLeftOut => 'Dropped'),
    Either.filterOrLeft(
      ({ search }) => (search?.mode ?? 'match') === 'match',
      (): EntryLeftOut => 'NotAMatch'
    ),
    Either.flatMap(({ resource }) =>
      Either.fromOption(decodePatientMinimal(resource), (): EntryLeftOut => 'Dropped')
    )
  )

/** The patients a searchset lists, and how many of its entries were dropped. */
const PatientsReadSchema = Schema.Struct({
  /** The matches that read as a patient, in the server's order. */
  patients: Schema.Array(Schema.typeSchema(PatientMinimal.Schema)),
  /** How many entries were dropped: matches that did not read as a patient, and what was no entry. */
  droppedEntryCount: Schema.Number,
})

/**
 * Decodes a searchset `Bundle` into its {@link PatientsReadSchema}. Encoding
 * gives a searchset of the patients alone: the other entries are gone.
 */
const LoosePatientSearchsetSchema = Schema.transform(SearchsetEntriesSchema, PatientsReadSchema, {
  strict: true,
  decode: ({ entry }) => {
    const [entriesLeftOut, patients] = Arr.partitionMap(entry, readEntry)
    return {
      patients,
      droppedEntryCount: entriesLeftOut.filter((leftOut) => leftOut === 'Dropped').length,
    }
  },
  encode: ({ patients }) => ({
    resourceType: 'Bundle' as const,
    entry: patients.map((resource) => ({ resource })),
  }),
})

/** What {@link LoosePatientSearchsetSchema} reads of a searchset. */
type LoosePatientSearchset = typeof LoosePatientSearchsetSchema.Type

export { LoosePatientSearchsetSchema as Schema }
export type { LoosePatientSearchset as Type }
