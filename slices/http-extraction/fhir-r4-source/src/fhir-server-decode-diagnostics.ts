import {
  CopiedName,
  DecodeDiagnosticQuestion,
  unreadFieldsOf,
} from '@wildflowerhealthio/decode-diagnostics'
/**
 * The decode diagnostic questions of a FHIR server capture: what the response kinds
 * here assume of a real server's bodies and records.
 *
 * @remarks
 * The kinds claim five URL shapes and decode strictly, against the `fhir-r4`
 * schemas. Some questions are answered from one response's body as parsed
 * JSON, before the schema drops what it does not read (each kind's
 * `bodyQuestions`); the others from the source's records, response by
 * response, as the kinds detached them (`fhirR4Source.questions`), each
 * beside the request its kind claimed, whose URL names the server's root.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithoutId,
  Observation,
  ResourceReferences,
  type ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import type { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Array as Arr, Match, Option, pipe, Predicate, Schema } from 'effect'

import * as FhirJson from './fhir-json.ts'
import * as FhirServerUrlMatches from './fhir-server-url-matches.ts'
import * as ServerRecord from './server-record.ts'

/** A question answered from one response's body, as parsed JSON. */
type BodyQuestion = DecodeDiagnosticQuestion.Answerable<unknown>

/** A FHIR server response's records, beside the request its kind claimed. */
type ServerResponse = SourceDescriptor.ResponseResources<FhirResourceWithoutId>

/** A question answered from the source's records, one response at a time. */
type RecordsQuestion = DecodeDiagnosticQuestion.Answerable<readonly ServerResponse[]>

/** What the page question reads of a search page: its links' relations. */
const SearchPageLinks = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  link: Schema.optionalWith(
    Schema.Array(Schema.Struct({ relation: Schema.optional(Schema.String) })),
    { default: () => [] }
  ),
})

/** What the status questions read of an Observation: the status it states, if any. */
const StatedStatus = Schema.Struct({ status: Schema.optional(Schema.Unknown) })

const decodeSearchPageLinks = Schema.decodeUnknownOption(SearchPageLinks)

const decodeStatedStatus = Schema.decodeUnknownOption(StatedStatus)

/** The status `observation` states, as the body wrote it, if it states one: a `null` is one, which its schema refuses. */
const statedStatusOf = (observation: unknown): Option.Option<unknown> =>
  pipe(
    decodeStatedStatus(observation),
    Option.map(({ status }) => status),
    Option.filter(Predicate.isNotUndefined)
  )

/** Whether `observation` states a status. */
const statesStatus = (observation: unknown): boolean => Option.isSome(statedStatusOf(observation))

/** The word a stated status is counted under: itself, when an answer may show it. */
const statusWordOf = (status: unknown): string =>
  Predicate.isString(status) ? CopiedName.statusWordOf(status) : CopiedName.OTHER

/** The place of a search page in its search, read off its `next` and `previous` links. */
const searchPagePlaceOf = (page: typeof SearchPageLinks.Type): string => {
  const relations = Arr.filterMap(page.link, ({ relation }) => Option.fromNullable(relation))
  return Match.value({
    hasNext: relations.includes('next'),
    // R4 search links use IANA's `previous`; servers also write `prev`.
    hasPrevious: relations.includes('previous') || relations.includes('prev'),
  }).pipe(
    Match.when({ hasNext: false, hasPrevious: false }, () => 'the only page'),
    Match.when({ hasNext: true, hasPrevious: false }, () => 'the first of several'),
    Match.when({ hasNext: true, hasPrevious: true }, () => 'a middle page'),
    Match.when({ hasNext: false, hasPrevious: true }, () => 'the last of several'),
    Match.exhaustive
  )
}

// `observation-list-response-kind.ts` reads the entries and never `link`, so
// a capture of a search's first page alone imports as if complete. Whether
// each next page is in the archive is not something one body can say, so
// this counts each page's place, and a developer compares the firsts with
// the lasts.
const searchPagesByPlace: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/search-pages-by-place',
    asks: 'Where does each search page sit in its search: the only page, the first of several, a middle page, or the last of several?',
    tells:
      'More firsts than lasts means a search whose later pages were not captured, which imports as if complete.',
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Option.toArray(decodeSearchPageLinks(json)),
      searchPagePlaceOf
    )
)

// One entry that is not a valid Observation fails the whole page.
const searchEntriesByType: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/search-entries-by-type',
    asks: 'Which resource types do Observation search entries hold?',
    tells:
      'An included Patient or an OperationOutcome fails the page and loses every result on it.',
    expecting: { only: ['Observation'] },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Option.getOrElse(FhirJson.bundledResourcesIn(json), () => []),
      FhirJson.showableTypeOf
    )
)

// `fhir-r4`'s Observation schema writes `unknown` where the server sent no status.
const observationsStateAStatus: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/observations-state-a-status',
    asks: 'Does each Observation state a status?',
    tells: 'How many results have a status the importer made up.',
    expecting: { only: [DecodeDiagnosticQuestion.YES] },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      FhirJson.resourcesOfTypeIn('Observation', json),
      statesStatus
    )
)

// `fhir-r4`'s Observation schema fills in a missing status, and refuses one R4 does not define.
const observationsByStatus: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/observations-by-status',
    asks: 'Which statuses do the Observations that state one state?',
    tells:
      'A status R4 does not define, `Final` for `final` among them, fails its Observation, and every result on its search page.',
    expecting: { only: Object.values(Observation.StatusSchema.enums) },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Arr.filterMap(FhirJson.resourcesOfTypeIn('Observation', json), statedStatusOf),
      statusWordOf
    )
)

const fieldsNotRead = DecodeDiagnosticQuestion.make({
  id: 'fhir-server/fields-not-read',
  asks: 'Which fields of each resource does its schema not read?',
  tells:
    'What a real server sends that the `fhir-r4` schemas do not model, at any depth, under the resource’s type; nothing under a value a schema passes through whole.',
})

/**
 * The fields-not-read question for a kind that reads resources of
 * `resourceType` with `schema`: asked of each such resource a body holds,
 * the body itself or a search page's entries, and summed.
 *
 * @remarks
 * Asked of the resources alone, so an error body at a claimed URL (an
 * `OperationOutcome`) names nothing. Each path starts with the resource's
 * type (`Patient.name[].nickname`). Fields are named under the
 * `fhir-r4` schemas' optional elements and `[x]` choices too, and not under
 * a value a schema passes through: a placeholder (`contained[]`) or a
 * choice slot of a datatype `fhir-r4` does not model.
 */
const fieldsNotReadInEach = <A, I>(
  resourceType: ResourceType.Type,
  schema: Schema.Schema<A, I>
): BodyQuestion => {
  const fieldsNotReadBySchema = DecodeDiagnosticQuestion.answerable(
    fieldsNotRead,
    (resource: unknown) => unreadFieldsOf(schema, resource, [resourceType])
  )
  return DecodeDiagnosticQuestion.answerable(fieldsNotRead, (json) =>
    pipe(
      DecodeDiagnosticQuestion.sumById(
        FhirJson.resourcesOfTypeIn(resourceType, json).map((resource) =>
          DecodeDiagnosticQuestion.ask(fieldsNotReadBySchema, resource)
        )
      ),
      Arr.head,
      Option.map(({ answer }) => answer),
      Option.getOrElse((): DecodeDiagnosticQuestion.Answer => new Map())
    )
  )
}

/** The word of a reference to the server's own record, written `Type/id` or `<root>/Type/id`. */
const RELATIVE_OR_UNDER_ROOT = 'relative or under the server’s root'

/** The word of a reference to a resource its record contains, `#id`. */
const CONTAINED = 'contained'

/**
 * How a reference's literal, as detaching left it, was written, given
 * `root`, the root of the server its response came from.
 *
 * @remarks
 * Under the root, only the server URL of a record that cannot hold
 * identifiers is a literal detaching read
 * (`ServerRecord.namesServerRecordByUrl`); any other literal there it kept
 * because it could not read it (`<root>/Patient/pat_1`, a search URL), and
 * it names nothing.
 */
const literalSpellingUnder =
  (root: string) =>
  (literal: string): string =>
    Match.value(literal).pipe(
      Match.when(
        (written) => written.startsWith('#'),
        () => CONTAINED
      ),
      Match.when(
        (written) => written.startsWith('urn:'),
        () => 'urn'
      ),
      Match.when(
        (written) => written.includes('/_history/'),
        () => 'versioned'
      ),
      Match.when(
        (written) => written.startsWith(`${root}/`),
        (written) =>
          ServerRecord.namesServerRecordByUrl(root, written)
            ? RELATIVE_OR_UNDER_ROOT
            : CopiedName.OTHER
      ),
      Match.when(
        (written) => /^https?:\/\//i.test(written),
        () => 'another server'
      ),
      Match.orElse(() => CopiedName.OTHER)
    )

/**
 * How a reference in a detached record was written, given `root`, the root
 * of the server its response came from. `None` for a reference with no
 * literal that names nothing by the server's key: one the server wrote
 * with no literal.
 *
 * @remarks
 * A relative `Type/id` and the same address under the server's root
 * detach alike, so the two count under one word.
 */
const referenceSpellingUnder =
  (root: string) =>
  (reference: IdentifierAndReference.ReferenceType): Option.Option<string> =>
    pipe(
      Option.fromNullable(reference.reference),
      Option.map(literalSpellingUnder(root)),
      Option.orElse(() =>
        Option.liftPredicate(RELATIVE_OR_UNDER_ROOT, () =>
          ServerRecord.namesByServerKey(root, reference)
        )
      )
    )

/** The spelling of every reference one response's records carry. */
const referenceSpellingsOf = (response: ServerResponse): readonly string[] =>
  pipe(
    FhirServerUrlMatches.serverRootIfMatches(response),
    Option.map((root) =>
      Arr.filterMap(response.resources.flatMap(ResourceReferences.collect), ({ reference }) =>
        referenceSpellingUnder(root)(reference)
      )
    ),
    Option.getOrElse(() => [])
  )

// `server-record.ts` makes a reference logical only when it is `Type/id` under the server’s root.
const referencesAreUnderOneRoot: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/references-are-under-one-root',
    asks: 'How is each reference written: relative or under the server’s root, versioned, a urn, contained, to another server, or otherwise?',
    tells: 'Any but the first and contained is kept as written and names nothing in the import.',
    expecting: { only: [RELATIVE_OR_UNDER_ROOT, CONTAINED] },
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countByWord(
      responses.flatMap(referenceSpellingsOf),
      (spelling) => spelling
    )
)

/**
 * The root of the server `response` came from, as a parsed URL spells it,
 * so one server written with an upper-case host or a default port is one
 * root.
 */
const normalisedRootOf = (response: ServerResponse): Option.Option<string> =>
  Option.flatMapNullable(
    FhirServerUrlMatches.serverRootIfMatches(response),
    (root) => URL.parse(root)?.href
  )

// `url-match.ts` takes the shortest prefix before `/<Type>/` as the server’s root.
const serversInAnArchive: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'fhir-server/servers-in-an-archive',
    asks: 'How many server roots does the archive hold records from: one or several?',
    tells:
      'Several means one server reached two ways, or a compartment URL read as a root, each of which keys the same record twice.',
    expecting: { only: ['one'] },
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countByWord(
      pipe(
        responses.filter(({ resources }) => resources.length > 0),
        Arr.filterMap(normalisedRootOf),
        Arr.dedupe,
        Arr.match({
          onEmpty: () => [],
          onNonEmpty: (roots) => [roots],
        })
      ),
      (roots) => (roots.length === 1 ? 'one' : 'several')
    )
)

/** The questions answered from the source's records, one response at a time. */
const ofFhirRecords: readonly RecordsQuestion[] = [referencesAreUnderOneRoot, serversInAnArchive]

export {
  fieldsNotReadInEach,
  observationsByStatus,
  observationsStateAStatus,
  ofFhirRecords,
  searchEntriesByType,
  searchPagesByPlace,
}
