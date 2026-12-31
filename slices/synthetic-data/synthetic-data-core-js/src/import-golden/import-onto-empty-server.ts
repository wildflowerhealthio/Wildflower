import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  FileSet,
  notesOf,
  RecordDesignation,
  FileSetMember,
  type Suggestion,
  OnePerRecord,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type DecodeRequirements,
  type FormatKind,
  formatKinds,
  formatRegistry,
  isSourceFileOf,
} from '@wildflowerhealthio/importer-core/formats'
import {
  asTickedAtFirst,
  importWithSuggestions,
  type SuggestedImport,
} from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { type FileSetNote, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Effect, Option, Order, Predicate, Schema } from 'effect'

/**
 * A picked batch imported headless through `importer-core` with every
 * suggestion taken, onto a server that holds nothing
 * (`importWithSuggestions` with `FindCandidates.nothingFound` and
 * `FindExternalReferenceTargets.nothingFound`), so every record is
 * saved as new but one that names no patient, which is not added, and the
 * records presumed one person, which are combined (`asTickedAtFirst`).
 * What comes back is what the transaction writes and the plan it is written
 * from, as the golden JSON the import golden pin compares.
 *
 * @packageDocumentation
 */

/**
 * One resolved record of the plan as a row of the golden: the
 * batch-scoped keys of its file-set records, its designation, why it is suggested what
 * it is, its label, whether it is implied, and the resource written
 * for it (`null` when nothing is).
 */
interface ResolvedRecordRow {
  readonly keys: readonly string[]
  readonly designation: string
  readonly reason: Suggestion.Reason['_tag']
  readonly label: PlanResolution.Label
  /** Whether the record is implied (`FileSetMember.isImplied`). */
  readonly isImplied: boolean
  readonly written: string | null
}

/** A written source file, and the id the same file mints when it is picked again off the server. */
interface SourceFileRePick {
  readonly written: string
  readonly rePicked: readonly string[]
}

/** What an import with every suggestion taken writes onto an empty server, and the plan it writes it from. */
interface EmptyServerImport {
  /** Every resource the transaction writes, as JSON, in `Type/id` order. */
  readonly written: readonly unknown[]
  /** Every resolved record of the plan as a row, in plan order. */
  readonly plan: readonly ResolvedRecordRow[]
  /** Every note of each claimed format's file sets (`notesOf`), each by its job, by format. */
  readonly notes: Readonly<Record<string, readonly FileSetNote.Type[]>>
  /** Every written source file, picked again as the server's source-file list picks it. */
  readonly sourceFileRePicks: readonly SourceFileRePick[]
}

/**
 * The format registry with DICOM's default time zone fixed: its default is
 * the runtime's own zone, which would make a golden depend on the machine.
 */
const REGISTRY = {
  ...formatRegistry,
  dicom: {
    ...formatRegistry.dicom,
    defaultSettings: makeDicomSettings({
      timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
    }),
  },
}

const encodeResource = Schema.encodeSync(FhirResourceSchema)

/** `picks` imported with every suggestion taken, with no server (`importWithSuggestions`). */
const suggestedImportOf = (
  picks: readonly PickedFile.NamedBytes[]
): Effect.Effect<SuggestedImport, unknown, DecodeRequirements> =>
  importWithSuggestions(
    REGISTRY,
    picks,
    FindCandidates.nothingFound,
    FindExternalReferenceTargets.nothingFound,
    asTickedAtFirst
  )

/** Every format that read a file set of `imported`, in registry order. */
const claimedFormatsOf = (imported: SuggestedImport): readonly FormatKind[] =>
  formatKinds.filter((format) => imported.fileSets.some((fileSet) => fileSet.format === format))

/** Every source file among `imported`'s resources, beside the claimed format it is a source file of. */
const sourceFilesOf = (
  imported: SuggestedImport
): readonly (readonly [FormatKind, FhirResourceWithId])[] =>
  claimedFormatsOf(imported).flatMap((format) =>
    imported.resources
      .filter((resource) => isSourceFileOf(format, resource))
      .map((resource) => [format, resource] as const)
  )

/**
 * `sourceFile`, a source file of `kind`, picked again as the server's
 * source-file list picks it (`PickedFile.FromDocumentReference` under the
 * format's constants, its name and bytes alone), and imported: the ids of the
 * source files the import writes.
 */
const rePickedIdsOf = (
  kind: FormatKind,
  sourceFile: FhirResourceWithId
): Effect.Effect<readonly string[], unknown, DecodeRequirements> =>
  Schema.decodeUnknown(PickedFile.FromDocumentReference)(sourceFile).pipe(
    Effect.provideService(PickedFile.Format, formatRegistry[kind].sourceFileFormat),
    Effect.flatMap(({ fileName, bytes, lastModified }) =>
      suggestedImportOf([{ fileName, bytes, lastModified }])
    ),
    Effect.map((rePicked) =>
      sourceFilesOf(rePicked).map(([, resource]) => literalReferenceOf(resource))
    )
  )

/** Every resolved record of `imported`'s resolution as a {@link ResolvedRecordRow}, in plan order. */
const resolvedRecordRowsOf = (imported: SuggestedImport): readonly ResolvedRecordRow[] =>
  OnePerRecord.inOrder(imported.resolution).map((resolved) => ({
    keys: resolved.entry.record.batchScopedKeys,
    designation: RecordDesignation.designationOf(resolved),
    reason: resolved.entry.suggestion.reason._tag,
    label: PlanResolution.labelOf(resolved),
    isImplied: FileSetMember.isImplied(resolved),
    written: Option.getOrNull(Option.map(PlanResolution.writtenOf(resolved), literalReferenceOf)),
  }))

/**
 * `picks` imported with every suggestion taken, onto an empty server. The
 * read requires the registry's `DecodeRequirements`, which the caller
 * provides.
 *
 * @param picks - The batch, in pick order
 * @returns What the transaction writes and the plan it writes it from; fails
 *   when a file is unreadable or unrecognized, so a golden never pins a
 *   broken input
 */
const importOntoEmptyServer = (
  picks: readonly PickedFile.NamedBytes[]
): Effect.Effect<EmptyServerImport, unknown, DecodeRequirements> =>
  Effect.gen(function* () {
    const imported = yield* suggestedImportOf(picks)
    const unread = [
      ...imported.unrecognizedFiles.map(({ fileName }) => fileName),
      ...imported.unreadableFiles.map(({ pickedFile }) => pickedFile.fileName),
      ...imported.fileSets
        .filter(Predicate.not(FileSet.isRead))
        .flatMap(({ pickedFiles }) => pickedFiles.map(({ fileName }) => fileName)),
    ]
    if (unread.length > 0) return yield* Effect.fail(`Not read: ${unread.join(', ')}`)

    const sourceFileRePicks = yield* Effect.forEach(sourceFilesOf(imported), ([kind, sourceFile]) =>
      Effect.map(rePickedIdsOf(kind, sourceFile), (rePicked): SourceFileRePick => ({
        written: literalReferenceOf(sourceFile),
        rePicked,
      }))
    )
    return {
      written: imported.resources
        .toSorted(Order.mapInput(Order.string, literalReferenceOf))
        .map((resource) => encodeResource(resource)),
      plan: resolvedRecordRowsOf(imported),
      notes: Object.fromEntries(
        claimedFormatsOf(imported).map((format) => [
          format,
          imported.fileSets
            .filter((fileSet) => fileSet.format === format)
            .flatMap((fileSet) => notesOf(REGISTRY, imported, fileSet)),
        ])
      ),
      sourceFileRePicks,
    }
  })

/** A JSON value with every object's keys in code-unit order. */
const withSortedKeys = (_key: string, value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).toSorted(Order.mapInput(Order.string, ([key]) => key))
      )
    : value

/** `imported` as its golden file's text: sorted keys, two-space indent, a trailing newline. */
const goldenTextOf = (imported: EmptyServerImport): string =>
  `${JSON.stringify(imported, withSortedKeys, 2)}\n`

export { goldenTextOf, importOntoEmptyServer }
export type { EmptyServerImport }
