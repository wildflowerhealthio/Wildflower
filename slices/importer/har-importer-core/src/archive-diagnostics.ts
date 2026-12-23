/**
 * The archive's own diagnostic questions: about every response in it,
 * whichever source claimed it, and how each fared.
 *
 * @remarks
 * Answered from the previews as `preview` gave them, before
 * `mergeSharedResources` makes one record of two feeds' accounts and before
 * a repeated record is dropped. A word is a status class, a kind's name, an
 * outcome or an R4 resource type, written in code; never a URL.
 *
 * @packageDocumentation
 */
import { BodyResource } from '@wildflowerhealthio/fhir-r4-source'
import {
  type FhirResourceWithoutId,
  FhirResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  contentTypeOf,
  type Extraction,
  HttpResponse,
  parsedJsonOf,
  SourceDescriptor,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { CopiedName, DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Match, Option, pipe, Schema } from 'effect'

import type { PreviewedResponse } from './review.ts'

type FhirPreview = PreviewedResponse<FhirResourceWithoutId>

/** A question about the archive: answered from every response's preview, in archive order. */
type ArchiveQuestion = DiagnosticQuestion.Answerable<readonly FhirPreview[]>

/** How a claimed response fared: its kind read it, could not parse it, or had no body to read. */
const faredOf = (outcome: FhirPreview['outcome']): Option.Option<string> =>
  Match.value(outcome).pipe(
    Match.tag('resources', () => Option.some('read')),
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
    Option.map(
      Option.all({ kindName: pickKindName, fared: faredOf(outcome) }),
      ({ kindName, fared }) => ({ kindName, status: response.status, fared })
    )
  )

/** The class of an HTTP status, `2xx` to `5xx`; any other (a HAR's `0` for no response) is {@link CopiedName.OTHER}. */
const statusClassOf = ({ status }: ClaimedResponse): string =>
  status >= 200 && status < 600 ? `${Math.floor(status / 100)}xx` : CopiedName.OTHER

/** The word a claimed response is counted under by how it fared: `PatientResponseKind: read`. */
const faredWordOf = ({ kindName, fared }: ClaimedResponse): string => `${kindName}: ${fared}`

/** The words of the resources a body holds: its own type, and each of its entries', if a Bundle; none if it is no resource. */
const resourceTypeWordsOf = (json: unknown): readonly string[] =>
  Option.isSome(BodyResource.resourceTypeOf(json))
    ? [
        BodyResource.typeWordOf(json),
        ...Option.getOrElse(BodyResource.bundleEntriesOf(json), () => []).map(
          BodyResource.typeWordOf
        ),
      ]
    : []

const leadingText = new TextDecoder()

/** Whether `response` may hold JSON: its content type says so, or its body starts as JSON does. */
const mayHoldJson = (response: Extraction.Input): boolean =>
  contentTypeOf(response.headers).endsWith('json') ||
  /^\s*[[{]/.test(leadingText.decode(response.body.subarray(0, 64)))

/**
 * The words of the resources the bodies of the responses no kind claimed
 * hold. A body is read as JSON only when it may hold JSON
 * ({@link mayHoldJson}); one that does not, or is absent, holds none.
 */
const unclaimedResourceTypeWordsOf = (previews: readonly FhirPreview[]): readonly string[] =>
  previews
    .filter(({ outcome }) => outcome._tag === 'noPick')
    .flatMap(({ response }) =>
      response.bodyAbsent || !mayHoldJson(response)
        ? []
        : Option.toArray(parsedJsonOf(HttpResponse.make(response).text())).flatMap(
            resourceTypeWordsOf
          )
    )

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
  (sources: readonly SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>[]) =>
  (
    previewed: FhirPreview
  ): Option.Option<SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>> =>
    Option.flatMap(previewed.pickKindName, (kindName) =>
      SourceDescriptor.findByKindName(sources, kindName)
    )

/**
 * The keyed records the responses of sources with no `mergeResources` held,
 * each under its identity, `(resourceType, identifier[0].system,
 * identifier[0].value)`: the records of which the import plan writes the
 * later where two share one.
 */
const heldRecordsWithoutMerge = (
  sources: readonly SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>[],
  previews: readonly FhirPreview[]
): readonly HeldRecord[] =>
  previews
    .filter((previewed) =>
      Option.exists(
        claimingSourceIn(sources)(previewed),
        ({ mergeResources }) => mergeResources === undefined
      )
    )
    .flatMap(({ response, outcome }) =>
      outcome._tag === 'resources'
        ? Arr.filterMap(outcome.resources, ({ resource }) =>
            Option.map(DecodedResource.keyOf(resource), ({ system, value }) => ({
              identity: `${resource.resourceType} ${system}|${value}`,
              responseId: response.id,
              resource,
            }))
          )
        : []
    )

/** The records held by more than one response, each identity's copies in archive order. */
const recordsHeldTwiceOf = (
  heldRecords: readonly HeldRecord[]
): readonly Arr.NonEmptyReadonlyArray<HeldRecord>[] =>
  groupInOrder(heldRecords, ({ identity }) => identity)
    .map(({ items }) => items)
    .filter((copies) => new Set(copies.map(({ responseId }) => responseId)).size > 1)

/** Whether every copy of one record is the same resource as the first. */
const copiesAgree = ([first, ...rest]: Arr.NonEmptyReadonlyArray<HeldRecord>): boolean =>
  rest.every(({ resource }) => isSameResource(first.resource, resource))

/**
 * The archive's own questions, about every response whichever source
 * claimed it.
 *
 * @param sources - The registered sources: a response's source decides
 *   whether its records merge
 */
const archiveQuestionsOf = (
  sources: readonly SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>[]
): readonly ArchiveQuestion[] => [
  // No kind reads the HTTP status; an error body at a claimed URL is a parse error.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'har/claimed-responses-by-status',
      asks: 'Which HTTP status classes do claimed responses carry: 2xx, 3xx, 4xx, 5xx, or other?',
      tells:
        'An error or a not-modified response is read as a record and fails, or reads as an empty one.',
      expecting: {
        only: ['2xx'],
        reviewerNote:
          'Some pages in this capture did not load when it was recorded, so their records are missing.',
      },
    }),
    (previews) => DiagnosticQuestion.countByWord(claimedResponsesOf(previews), statusClassOf)
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'har/claimed-responses-by-outcome',
      asks: 'How did each claimed response fare, by the kind that claimed it: read, not parsed, or no body?',
      tells: 'Which kind fails on real captures, without the URL that a note prints.',
    }),
    (previews) => DiagnosticQuestion.countByWord(claimedResponsesOf(previews), faredWordOf)
  ),
  // Every FHIR read no kind claims gets the same routine note as a stylesheet.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'har/unclaimed-fhir-by-type',
      asks: 'Which resource types do unclaimed JSON responses hold?',
      tells: 'The FHIR a portal serves that no response kind reads.',
    }),
    (previews) =>
      DiagnosticQuestion.countByWord(unclaimedResourceTypeWordsOf(previews), (word) => word)
  ),
  // `merge-shared-resources.ts`: with no merge, the later of two records under one key is written.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'har/records-read-twice-agree',
      asks: 'Is each record that two responses hold the same in both?',
      tells: 'Where not, the later in the archive is written, whichever is newer.',
      expecting: { only: [DiagnosticQuestion.YES] },
    }),
    (previews) =>
      DiagnosticQuestion.countYesOrNo(
        recordsHeldTwiceOf(heldRecordsWithoutMerge(sources, previews)),
        copiesAgree
      )
  ),
]

/**
 * The responses a kind of `source` claimed and parsed, each beside the
 * resources it held: what the source's questions are answered from.
 * `None` when no kind of `source` claimed a response, so it is asked
 * nothing.
 */
const responsesOfSource = (
  sources: readonly SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>[],
  source: SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>,
  previews: readonly FhirPreview[]
): Option.Option<readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[]> =>
  pipe(
    previews.filter((previewed) =>
      Option.exists(claimingSourceIn(sources)(previewed), (claiming) => claiming === source)
    ),
    Option.liftPredicate(Arr.isNonEmptyReadonlyArray),
    Option.map((claimed) =>
      claimed.flatMap(({ response: { url, method }, outcome }) =>
        outcome._tag === 'resources'
          ? [{ url, method, resources: outcome.resources.map(({ resource }) => resource) }]
          : []
      )
    )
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
  sources: readonly SourceDescriptor.SourceDescriptor<FhirResourceWithoutId>[],
  previews: readonly FhirPreview[]
): readonly DiagnosticQuestion.Answered[] => [
  ...archiveQuestionsOf(sources).map((question) => DiagnosticQuestion.ask(question, previews)),
  ...DiagnosticQuestion.sumById(previews.flatMap(({ bodyAnswers }) => bodyAnswers)),
  ...sources.flatMap((source) =>
    pipe(
      responsesOfSource(sources, source, previews),
      Option.map((responses) =>
        source.questions.map((question) => DiagnosticQuestion.ask(question, responses))
      ),
      Option.getOrElse((): readonly DiagnosticQuestion.Answered[] => [])
    )
  ),
]

export { askAboutArchive }
