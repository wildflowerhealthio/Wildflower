import { CopiedName, DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * The archive's own decode diagnostic questions: about every response in it,
 * whichever source claimed it, and how each fared.
 *
 * @remarks
 * Answered from the previews as `preview` gave them, before
 * `mergeSharedResources` makes one record of two feeds' accounts and before
 * a repeated record is dropped. A word is a status class, a kind's name, an
 * outcome, a content type, an R4 resource type or the path of a field a
 * schema names; never a URL.
 *
 * @packageDocumentation
 */
import { FhirJson } from '@wildflowerhealthio/fhir-r4-source'
import {
  type FhirResourceWithoutId,
  FhirResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  contentTypeOf,
  type Extraction,
  HttpResponse,
  isOmittedContentType,
  JsonFromResponse,
  SourceDescriptor,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Function, Match, Option, pipe, Schema } from 'effect'

import { differingFieldsOf } from './differing-fields.ts'
import type { PreviewedResponse } from './review.ts'

type FhirPreview = PreviewedResponse<FhirResourceWithoutId>

type FhirSource = SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>

/** A question about the archive: answered from every response's preview, in archive order. */
type ArchiveQuestion = DecodeDiagnosticQuestion.Answerable<readonly FhirPreview[]>

/** The word of a claimed response its kind read. */
const READ = 'read'

/** How a claimed response fared: its kind read it, could not parse it, or had no body to read. */
const faredOf = (outcome: FhirPreview['outcome']): Option.Option<string> =>
  Match.value(outcome).pipe(
    Match.tag('resources', () => Option.some(READ)),
    Match.tag('parseError', () => Option.some('not parsed')),
    Match.tag('bodyAbsent', () => Option.some('no body')),
    // A duplicate, or a response no kind claimed, went to no kind.
    Match.tag('duplicate', 'noPick', () => Option.none()),
    Match.exhaustive
  )

/** A response a kind claimed: that kind's name, the response's HTTP status, and how it fared. */
interface ClaimedResponse {
  readonly kindName: string
  readonly status: number
  readonly fared: string
}

/** The responses a kind claimed, in archive order. */
const claimedResponsesOf = (previews: readonly FhirPreview[]): readonly ClaimedResponse[] =>
  Arr.filterMap(previews, ({ response, pickKindName, outcome }) =>
    Option.zipWith(pickKindName, faredOf(outcome), (kindName, fared) => ({
      kindName,
      status: response.status,
      fared,
    }))
  )

/** The class of an HTTP status, `2xx` to `5xx`; any other (a HAR's `0` for no response) is {@link CopiedName.OTHER}. */
const statusClassOf = ({ status }: ClaimedResponse): string =>
  status >= 200 && status < 600 ? `${Math.floor(status / 100)}xx` : CopiedName.OTHER

/** The word a claimed response is counted under by how it fared: `PatientResponseKind: read`. */
const faredWordOf = ({ kindName, fared }: ClaimedResponse): string => `${kindName}: ${fared}`

/** The content types an answer names; the file's own is copied only when it is one of these. */
const NAMED_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/fhir+json',
  'application/fhir+xml',
  'application/javascript',
  'application/json',
  'application/pdf',
  'application/problem+json',
  'application/xml',
  'text/css',
  'text/html',
  'text/javascript',
  'text/json',
  'text/plain',
  'text/xml',
])

/** The families of content type an answer names as one: `image/*`. */
const NAMED_CONTENT_TYPE_FAMILIES = ['audio', 'font', 'image', 'video'] as const

/** Whether `response`'s content type says its body is JSON: one value, not the lines of an `ndjson`. */
const isLabelledJson = (response: Extraction.HttpResponseDataInput): boolean =>
  /[/+]json$/.test(contentTypeOf(response.headers))

/**
 * The word a response is counted under by its content type: the type or its
 * family when it is one named here. Any other is only `another JSON type` or
 * {@link CopiedName.OTHER}, since a type of a portal's own
 * (`application/vnd.<portal>+json`) can name the portal.
 */
const contentTypeWordOf = (response: Extraction.HttpResponseDataInput): string => {
  const contentType = contentTypeOf(response.headers)
  return pipe(
    Arr.findFirst(NAMED_CONTENT_TYPE_FAMILIES, (family) => contentType.startsWith(`${family}/`)),
    Option.map((family) => `${family}/*`),
    Option.orElse(() => Option.liftPredicate(contentType, (type) => NAMED_CONTENT_TYPES.has(type))),
    Option.getOrElse(() => (isLabelledJson(response) ? 'another JSON type' : CopiedName.OTHER))
  )
}

const LABELLED_AND_PARSES = 'JSON, and labelled JSON'
const PARSES_UNLABELLED = 'JSON, not labelled JSON'
const LABELLED_BUT_DOES_NOT_PARSE = 'labelled JSON, but does not parse'
const NOT_JSON = 'not JSON'

/** The JSON `response`'s body holds, read as every JSON kind reads it: a browser's page around the JSON included. */
const jsonIn = (response: Extraction.HttpResponseDataInput): Option.Option<unknown> =>
  JsonFromResponse.parsed(HttpResponse.make(response))

/**
 * The word a response's body is counted under: whether it parses as JSON,
 * beside whether its content type says it is. A media, script or stylesheet
 * body is {@link NOT_JSON} by its content type, without being read.
 */
const jsonBodyWordOf = (response: Extraction.HttpResponseDataInput): string =>
  Match.value({
    parses: !isOmittedContentType(response.headers) && Option.isSome(jsonIn(response)),
    isLabelled: isLabelledJson(response),
  }).pipe(
    Match.when({ parses: true, isLabelled: true }, () => LABELLED_AND_PARSES),
    Match.when({ parses: true, isLabelled: false }, () => PARSES_UNLABELLED),
    Match.when({ parses: false, isLabelled: true }, () => LABELLED_BUT_DOES_NOT_PARSE),
    Match.when({ parses: false, isLabelled: false }, () => NOT_JSON),
    Match.exhaustive
  )

/** Whether the archive holds `response`'s body: neither absent nor empty (a 204's, a 304's). */
const hasBody = ({ body, bodyAbsent }: Extraction.HttpResponseDataInput): boolean =>
  !bodyAbsent && body.length > 0

const leadingText = new TextDecoder()

/** Whether `response` may hold JSON: its content type says so, or its body starts as JSON does. */
const mayHoldJson = (response: Extraction.HttpResponseDataInput): boolean =>
  isLabelledJson(response) || /^\s*[[{]/.test(leadingText.decode(response.body.subarray(0, 64)))

/**
 * The types of the resources the bodies of the responses no kind claimed
 * hold, as an answer may show them. A body is read as JSON only when it may
 * hold JSON ({@link mayHoldJson}); one that does not, or is absent, holds
 * none.
 */
const unclaimedResourceTypesOf = (previews: readonly FhirPreview[]): readonly string[] =>
  pipe(
    previews,
    Arr.filter(({ outcome }) => outcome._tag === 'noPick'),
    Arr.map(({ response }) => response),
    Arr.filter((response) => hasBody(response) && mayHoldJson(response)),
    Arr.filterMap(jsonIn),
    Arr.flatMap(FhirJson.resourceTypesIn)
  )

/** The resources a response's kind read from it; `None` when it read none, having failed or not been asked. */
const readResourcesOf = ({
  outcome,
}: FhirPreview): Option.Option<readonly FhirResourceWithoutId[]> =>
  outcome._tag === 'resources'
    ? Option.some(outcome.resources.map(({ resource }) => resource))
    : Option.none()

const isSameResource: (left: FhirResourceWithoutId, right: FhirResourceWithoutId) => boolean =
  Schema.equivalence(FhirResourceSchema)

/** A keyed record one response held, and which response. */
interface HeldRecord {
  readonly identity: string
  readonly responseId: string
  readonly resource: FhirResourceWithoutId
}

/** The source of the kind that claimed `previewed`, if one did. */
const claimingSourceIn =
  (sources: readonly FhirSource[]) =>
  ({ pickKindName }: FhirPreview): Option.Option<FhirSource> =>
    Option.flatMap(pickKindName, (kindName) => SourceDescriptor.findByKindName(sources, kindName))

/**
 * The keyed records one response held, each under its identity,
 * `(resourceType, identifier[0].system, identifier[0].value)`.
 */
const heldRecordsOf = (previewed: FhirPreview): readonly HeldRecord[] =>
  pipe(
    readResourcesOf(previewed),
    Option.getOrElse((): readonly FhirResourceWithoutId[] => []),
    Arr.filterMap((resource) =>
      Option.map(DecodedResource.firstIdentifierWireOf(resource), ({ system, value }) => ({
        identity: `${resource.resourceType} ${system}|${value}`,
        responseId: previewed.response.id,
        resource,
      }))
    )
  )

/**
 * The keyed records the responses of sources with no `mergeResources` held:
 * the records of which the import plan writes the later where two share one
 * identity.
 */
const heldRecordsWithoutMerge = (
  sources: readonly FhirSource[],
  previews: readonly FhirPreview[]
): readonly HeldRecord[] =>
  pipe(
    previews,
    Arr.filter((previewed) =>
      Option.exists(
        claimingSourceIn(sources)(previewed),
        ({ mergeResources }) => mergeResources === undefined
      )
    ),
    Arr.flatMap(heldRecordsOf)
  )

/** The records held by more than one response, each identity's copies in archive order. */
const recordsHeldTwiceOf = (
  heldRecords: readonly HeldRecord[]
): readonly Arr.NonEmptyReadonlyArray<HeldRecord>[] =>
  groupInOrder(heldRecords, ({ identity }) => identity)
    .map(({ items }) => items)
    .filter((copies) => new Set(copies.map(({ responseId }) => responseId)).size > 1)

/** `resource` with no `meta.lastUpdated`, which a server may restamp on every read. */
const withoutLastUpdated = (resource: FhirResourceWithoutId): FhirResourceWithoutId => ({
  ...resource,
  meta: resource.meta === null ? null : { ...resource.meta, lastUpdated: null },
})

/** Whether every copy of one record is the same resource as the first, whenever each was last updated. */
const copiesAgree = ([first, ...rest]: Arr.NonEmptyReadonlyArray<HeldRecord>): boolean =>
  rest.every(({ resource }) =>
    isSameResource(withoutLastUpdated(first.resource), withoutLastUpdated(resource))
  )

/** The fields any copy of one record differs from the first in, each once. */
const fieldsCopiesDifferIn = ([
  first,
  ...rest
]: Arr.NonEmptyReadonlyArray<HeldRecord>): readonly string[] =>
  Arr.dedupe(rest.flatMap(({ resource }) => differingFieldsOf(first.resource, resource)))

/**
 * The archive's own questions, about every response whichever source
 * claimed it.
 *
 * @param sources - The registered sources: a response's source decides
 *   whether its records merge
 */
const archiveQuestionsOf = (sources: readonly FhirSource[]): readonly ArchiveQuestion[] => [
  // No kind reads the HTTP status; an error body at a claimed URL is a parse error.
  // No reviewer's note: a redirect or a retried read loses no record, and
  // `har-importer.ts` notes each response that failed.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/claimed-responses-by-status',
      asks: 'Which HTTP status classes do claimed responses carry: 2xx, 3xx, 4xx, 5xx, or other?',
      tells:
        'An error or a not-modified response is read as a record and fails, or reads as an empty one.',
      expecting: { only: ['2xx'] },
    }),
    (previews) => DecodeDiagnosticQuestion.countByWord(claimedResponsesOf(previews), statusClassOf)
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/claimed-responses-by-outcome',
      asks: 'How did each claimed response fare, by the kind that claimed it: read, not parsed, or no body?',
      tells: 'Which kind fails on real captures, without the URL that a note prints.',
    }),
    (previews) => DecodeDiagnosticQuestion.countByWord(claimedResponsesOf(previews), faredWordOf)
  ),
  // No reviewer's note: `har-importer.ts` notes each response that failed.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/claimed-responses-are-read',
      asks: 'Is each claimed response read by the kind that claimed it?',
      tells:
        'Any other had no body, or one its kind could not parse, and nothing in it is imported. The outcomes by kind say which.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        claimedResponsesOf(previews),
        ({ fared }) => fared === READ
      )
  ),
  // Every FHIR read no kind claims gets the same routine note as a stylesheet.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/unclaimed-fhir-by-type',
      asks: 'Which resource types do unclaimed JSON responses hold?',
      tells: 'The FHIR a portal serves that no response kind reads.',
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countByWord(unclaimedResourceTypesOf(previews), Function.identity)
  ),
  // `merge-shared-resources.ts`: with no merge, the later of two records under one key is written.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/records-read-twice-agree',
      asks: 'Is each record that two responses hold the same in both, but for when it was last updated?',
      tells: 'Where not, the later in the archive is written, whichever is newer.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        recordsHeldTwiceOf(heldRecordsWithoutMerge(sources, previews)),
        copiesAgree
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/records-read-twice-differ-in',
      asks: 'Which fields differ between the copies of a record that two responses hold?',
      tells:
        'Whether the copies differ in what a server restamps on each read (`meta`) or in what the record says. Copies that differ only in `meta.lastUpdated` agree, and are counted here all the same. Each field counts the records it differs in; nothing under a contained resource is named.',
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countByWord(
        recordsHeldTwiceOf(heldRecordsWithoutMerge(sources, previews)).flatMap(
          fieldsCopiesDifferIn
        ),
        Function.identity
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/responses-by-content-type',
      asks: 'Which content type does each response state?',
      tells:
        'What the archive holds, claimed or not. A response that states none counts under other.',
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countByWord(
        previews.map(({ response }) => response),
        contentTypeWordOf
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'har/bodies-parse-as-json',
      asks: 'Which response bodies parse as JSON, and does the content type say so?',
      tells:
        'A body labelled JSON that does not parse was cut short or altered in the capture, or is no JSON; any record in it is lost.',
      expecting: { only: [LABELLED_AND_PARSES, PARSES_UNLABELLED, NOT_JSON] },
    }),
    (previews) =>
      DecodeDiagnosticQuestion.countByWord(
        previews.map(({ response }) => response).filter(hasBody),
        jsonBodyWordOf
      )
  ),
]

/** What a source's questions read of one response: its request beside the resources read from it, if its kind read it. */
const responseResourcesOf = (
  previewed: FhirPreview
): Option.Option<SourceDescriptor.ResponseResources<FhirResourceWithoutId>> =>
  Option.map(readResourcesOf(previewed), (resources) => ({
    url: previewed.response.url,
    method: previewed.response.method,
    resources,
  }))

/**
 * `source`'s questions, answered from the responses its kinds claimed and
 * read; none when its kinds claimed no response.
 */
const askAboutSource = (
  sources: readonly FhirSource[],
  source: FhirSource,
  previews: readonly FhirPreview[]
): readonly DecodeDiagnosticQuestion.Answered[] =>
  pipe(
    previews,
    Arr.filter((previewed) =>
      Option.exists(claimingSourceIn(sources)(previewed), (claiming) => claiming === source)
    ),
    Option.liftPredicate(Arr.isNonEmptyReadonlyArray),
    Option.map(Arr.filterMap(responseResourcesOf)),
    Option.map((responses) =>
      source.questions.map((question) => DecodeDiagnosticQuestion.ask(question, responses))
    ),
    Option.getOrElse((): readonly DecodeDiagnosticQuestion.Answered[] => [])
  )

/**
 * What a HAR decode answers about its archive: the archive's own
 * questions, each claiming kind's body questions summed across the
 * archive's responses, then each source's questions about its records,
 * for each source that claimed a response.
 *
 * @param sources - The registered sources
 * @param previews - Every response's preview as `preview` gave it, before
 *   the merge
 */
const askAboutArchive = (
  sources: readonly FhirSource[],
  previews: readonly FhirPreview[]
): readonly DecodeDiagnosticQuestion.Answered[] => [
  ...archiveQuestionsOf(sources).map((question) =>
    DecodeDiagnosticQuestion.ask(question, previews)
  ),
  ...DecodeDiagnosticQuestion.sumById(
    previews.flatMap(({ bodyDecodeDiagnosticAnswers }) => bodyDecodeDiagnosticAnswers)
  ),
  ...sources.flatMap((source) => askAboutSource(sources, source, previews)),
]

export { askAboutArchive }
