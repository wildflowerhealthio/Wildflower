import { Array as Arr, Schema } from 'effect'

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
 * - an `outcome` entry, a server's note about the search, is left out;
 * - any other entry that doesn't read as a `PatientMinimal` (no resource, no
 *   `id`, another resource type) is left out and counted in
 *   `droppedEntryCount`, as `fhir-r4-react/smart`'s resource pages count
 *   theirs;
 * - a searchset with no `entry` lists nobody.
 *
 * A body that is no `Bundle` fails: the server answered something other than
 * the search.
 *
 * @packageDocumentation
 */

/** A searchset `Bundle`, read only for its entries' resources and how each came to be in the answer. */
const SearchsetEntriesSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        resource: Schema.optional(Schema.Unknown),
        search: Schema.optional(
          Schema.NullOr(Schema.Struct({ mode: Schema.optional(Schema.NullOr(Schema.String)) }))
        ),
      })
    ),
    { nullable: true, default: () => [] }
  ),
})

const decodePatientMinimal = Schema.decodeUnknownOption(PatientMinimal.Schema)

/** The patients a searchset lists, and how many of its entries were left out. */
const PatientsReadSchema = Schema.Struct({
  /** The entries that read as a patient, in the server's order. */
  patients: Schema.Array(Schema.typeSchema(PatientMinimal.Schema)),
  /** How many entries, `outcome` entries aside, did not read as a patient. */
  droppedEntryCount: Schema.Number,
})

/**
 * Decodes a searchset `Bundle` into its {@link PatientsReadSchema}. Encoding
 * gives a searchset of the patients alone: the dropped entries are gone.
 */
const LoosePatientSearchsetSchema = Schema.transform(SearchsetEntriesSchema, PatientsReadSchema, {
  strict: true,
  decode: ({ entry }) => {
    const matches = entry.filter(({ search }) => search?.mode !== 'outcome')
    const patients = Arr.filterMap(matches, ({ resource }) => decodePatientMinimal(resource))
    return { patients, droppedEntryCount: matches.length - patients.length }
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
