import { Array as Arr, Effect, Either, Match, Option } from 'effect'

import { ServerRecord } from '@wildflowerhealthio/fhir-r4-source'
import {
  type FhirResourceWithoutId,
  resourceTypeCannotHoldIdentifiers,
} from '@wildflowerhealthio/fhir-r4/resources'
import { type Extraction, SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import {
  DecodedFileSet,
  DecodeFunction,
  type FileImporter,
  FileSetNote,
  type DecodedRecord,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'

import {
  HAR_ARCHIVE_CODE,
  WEB_TRACE_CODE_SYSTEM,
  WEB_TRACE_RAW_CODE,
  WEB_TRACE_REDACTION_SYSTEM,
} from '@wildflowerhealthio/web-trace-core/codec'

import { askAboutArchive } from './archive-decode-diagnostics.ts'
import { decodeHar } from './decode-har.ts'
import { detectHar } from './detect-har.ts'
import { fhirSources } from './fhir-pool.ts'
import { mergeSharedResources } from './merge-shared-resources.ts'
import { preview, type PreviewedResponse } from './review.ts'

type FhirPreview = PreviewedResponse<FhirResourceWithoutId>

const fhirPool = SourceDescriptor.poolOf(fhirSources)

/**
 * The URL a record a response at `responseUrl` held was served at, when
 * nothing else names it: for a record of a type that cannot hold identifiers
 * (a `Binary`, a `Provenance`) that a read served, the server's URL for it
 * (`ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers`); `None` for any other
 * record.
 *
 * @remarks
 * Such a record has no identifier, so this URL is what names it: a reference
 * or an `Attachment.url` naming it is detached to the same URL, and Place
 * resolves one to the other.
 */
const sourceUrlOf = (responseUrl: string, resource: FhirResourceWithoutId): Option.Option<URL> =>
  resourceTypeCannotHoldIdentifiers(resource.resourceType)
    ? ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers(responseUrl)
    : Option.none()

/**
 * The previews with every record whose source URL ({@link sourceUrlOf}) an
 * earlier record already has left out, and a response left with no record a
 * `duplicate` of the response that first held it.
 *
 * @remarks
 * So a Binary served by two reads (one with a query string, one without) is
 * one record, and the second read is noted as a duplicate, as a response
 * repeated byte for byte is. Only a record that cannot hold identifiers has
 * a source URL, so only such a record repeats.
 */
const withRepeatedRecordsAsDuplicates = (
  previews: readonly FhirPreview[]
): readonly FhirPreview[] => {
  const firstHolders = new Map<string, Extraction.ResponseRef>()
  return previews.map((previewed): FhirPreview => {
    const {
      outcome,
      response: { id, url },
    } = previewed
    if (outcome._tag !== 'resources') return previewed
    // Each record kept, or the response that first held its source URL.
    const [kept, holdersOfRepeats] = Arr.partitionMap(outcome.resources, (record) =>
      Option.match(sourceUrlOf(url, record.resource), {
        onNone: () => Either.left(record),
        onSome: ({ href }) => {
          const holder = firstHolders.get(href)
          if (holder !== undefined) return Either.right(holder)
          firstHolders.set(href, { id, url })
          return Either.left(record)
        },
      })
    )
    return Arr.match(holdersOfRepeats, {
      onEmpty: () => previewed,
      onNonEmpty: ([firstHolder]) => ({
        ...previewed,
        outcome:
          kept.length === 0
            ? { _tag: 'duplicate', of: firstHolder }
            : { _tag: 'resources', resources: kept },
      }),
    })
  })
}

/**
 * The previews' records as one section per response URL, in the order each
 * URL first appears in the archive, each record's file-set-scoped key its preview key
 * (`<response id>:<index>`) and its source URL from {@link sourceUrlOf}.
 */
const sectionsByUrl = (previews: readonly FhirPreview[]): SectionedList.Type<DecodedRecord.Type> =>
  SectionedList.map(
    SectionedList.groupBy(
      previews.flatMap(({ response: { url }, outcome }) =>
        outcome._tag === 'resources'
          ? outcome.resources.map(({ key, resource }) => ({
              url,
              record: {
                fileSetScopedKey: key,
                resource,
                sourceUrl: sourceUrlOf(url, resource),
              },
            }))
          : []
      ),
      ({ url }) => url
    ),
    ({ record }) => record
  )

/**
 * What the archive's decode notes, response by response, each by its job
 * for the reviewer: a response it could not read, or a Binary it would not
 * import, is a record they may have expected and will not see; a page of the
 * session no importer reads, or a response it already read, is how the
 * decode ran.
 */
const notesFor = (previews: readonly FhirPreview[]): readonly FileSetNote.Type[] =>
  previews.flatMap(({ response: { url }, outcome }) =>
    Match.value(outcome).pipe(
      // A read of a type that cannot hold identifiers that parsed to nothing is a
      // Binary served as its raw content: the Binary kind alone reads a body it
      // cannot parse as no records.
      Match.tag('resources', ({ resources }) =>
        resources.length === 0 &&
        Option.isSome(ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers(url))
          ? [
              FileSetNote.attentionNeeded(
                `A Binary served as its raw content, not as FHIR JSON — not imported: ${url}`
              ),
            ]
          : []
      ),
      Match.tag('duplicate', () => [
        FileSetNote.routine(`Duplicate of an earlier response — not imported: ${url}`),
      ]),
      Match.tag('parseError', () => [
        FileSetNote.attentionNeeded(`Could not be parsed and will not import: ${url}`),
      ]),
      Match.tag('bodyAbsent', () => [
        FileSetNote.attentionNeeded(`The archive captured no response body: ${url}`),
      ]),
      Match.tag('noPick', () => [FileSetNote.routine(`Matched no importer: ${url}`)]),
      Match.exhaustive
    )
  )

const format = 'har'

const display = {
  title: 'HAR archive',
  pluralTitle: 'HAR archives',
  description: 'Import FHIR records from a captured browsing session.',
}

const sourceFileFormat = {
  coding: { system: WEB_TRACE_CODE_SYSTEM, code: HAR_ARCHIVE_CODE },
  contentType: 'application/json',
  securityLabel: [{ system: WEB_TRACE_REDACTION_SYSTEM, code: WEB_TRACE_RAW_CODE }],
  descriptionPrefix: `${display.title}: `,
}

// SKETCH (source files).
// The decode writes one source file for the capture, a decoded record whose
// resource is:
//
//   DocumentReference
//     type             the HAR coding (WEB_TRACE_CODE_SYSTEM, HAR_ARCHIVE_CODE)
//     category         `SourceFile.category`
//     securityLabel    raw
//     identifier       `SourceFile.contentHashIdentifierOf` (its key)
//     context.related  each pharmacy store the capture's records name (#2223)
//     date             when the capture's last response began
//     description      "HAR archive: rexall.har (rexall.ca, 42 responses)"
//     content          `SourceFile.contentOf(pickedFile, 'application/json')`
//
// with no `subject`, as today: a capture is stored raw, cookies and portal
// tokens included, and filed under a patient it is readable by any app
// granted that patient's documents. That is this importer's line to change.
//
// `meta`: every record read from the capture names that source file
// (`MetaSource.stamp`), written here. `sourceFileFormat` goes, and the
// importer states `format`, `display`, `detect`, `defaultSettings`, `decode`.
/**
 * The HAR importer: one source file per pick, its recognized responses
 * folded into per-URL sections.
 *
 * @remarks
 * No settings: every response routes to its top-ranked kind, so the format's
 * settings are `null` and the shell shows no settings form for it. No `groupBy`
 * — a HAR stands alone, so every pick is its own set — and no `linkSourceFile`:
 * a captured browsing session is an engineering artifact, so its source file is
 * stored exactly as minted rather than filed under a patient, where it would
 * land in `Patient/$everything`.
 */
const harImporter: FileImporter.Type<null, typeof format> = {
  format,
  display,
  detect: detectHar,
  defaultSettings: null,
  sourceFileFormat,
  decode: DecodeFunction.make({
    format,
    decodeFileSet: (pickedFiles) =>
      Effect.gen(function* () {
        const responses = yield* decodeHar(pickedFiles[0].bytes)
        const previews = yield* preview(fhirPool, responses)
        const heldPreviews = withRepeatedRecordsAsDuplicates(
          mergeSharedResources(fhirSources, previews)
        )
        return {
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: sectionsByUrl(heldPreviews),
          notes: notesFor(heldPreviews),
          asOfTimes: responses.map(({ startedAt }) => startedAt),
          answeredDecodeDiagnosticQuestions: askAboutArchive(fhirSources, previews),
        }
      }),
  }),
}

export { harImporter }
