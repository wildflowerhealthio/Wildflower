/**
 * The format's decode every format binding exposes — files and settings in, one
 * `FormatDecode.Decoded` out, never failing — and the one constructor that
 * builds it.
 *
 * @remarks
 * {@link make} groups a format's picks into file sets, decodes each set, and
 * keeps a set that fails apart, as an `unreadableFileSets` entry. It returns
 * each set's decode apart, with its picked files and its records under their
 * file-set-scoped keys, because `importer-core`'s Place step (`fileSetsOf`) mints each set's
 * source files, builds its batch-scoped keys and places its records under the ids
 * they are written under.
 *
 * What differs between formats is {@link Config.groupBy} — which files are
 * decoded together. Left out, every file is its own set; a format whose files
 * must be read together (DICOM's studies) says which key they share and gets
 * the same failure folding around it. A format that needs
 * a parse to state that key parses twice — once in `groupBy` for the key, once
 * in `decodeFileSet` for the contents — which is a deliberate trade of a
 * little work for a constructor with no parsed-value passthrough in it.
 *
 * @packageDocumentation
 */

import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { withPatientReferenceTyped } from '@wildflowerhealthio/fhir-r4/resources'
import type { ParseResult } from 'effect'
import { Array as Arr, Effect, Either } from 'effect'

import * as ContentDecodeDiagnostics from './content-decode-diagnostics.ts'
import type * as DecodedFileSet from './decoded-file-set.ts'
import * as FormatDecode from './format-decode.ts'
import type * as PickedFile from './picked-file.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * The format's decode the shell runs: every file of one format, under that
 * format's settings, never failing.
 *
 * @typeParam R - What the format's decode requires of its caller — `never`
 *   for a format that reads its bytes itself, a service such as
 *   `positioned-text`'s `PositionedTextExtractor` for one that needs a
 *   platform library to read them
 *
 * @remarks
 * Generic in the picked files it is given, `P`, so its file sets hold
 * those picked files as they were given: a `PickedFile.WithContentHash` comes back
 * with its hash.
 */
type Type<in TSettings, TFormat extends string, out R = never> = <P extends PickedFile.Type>(
  files: readonly P[],
  settings: TSettings
) => Effect.Effect<FormatDecode.Decoded<TFormat, P>, never, R>

// SKETCH (source files).
// `Type` and `Config.decodeFileSet` take `PickedFile.WithContentHash`, no
// longer any `P extends PickedFile.Type`: the decode writes source files,
// whose attachment and identifier hold the content hash. `claimPicks`
// already hashes every pick before its format's decode runs, so no caller
// changes. `DecodedFileSet.Type` and `FormatDecode.Decoded` lose their `P`
// with it.
//
//   type Type<in TSettings, TFormat extends string, out R = never> = (
//     files: readonly PickedFile.WithContentHash[],
//     settings: TSettings
//   ) => Effect.Effect<FormatDecode.Decoded<TFormat>, never, R>
/** What {@link make} needs of a format, `R` being what its `decodeFileSet` requires. */
interface Config<TFormat extends string, TSettings, R = never> {
  readonly format: TFormat
  /**
   * Which files are decoded together, as the key they share.
   *
   * @remarks
   * Left out, each file is its own set, keyed by its own id. A `Left` keeps
   * the file out of every set and reports it as an `unreadableFiles` row —
   * a file that states no key belongs to no set, and folding it into a
   * neighbour's would hide which file failed.
   */
  readonly groupBy?:
    | ((file: PickedFile.Type) => Either.Either<string, ParseResult.ParseError>)
    | undefined
  /**
   * One set's decode, as Place receives it: its picked files, each
   * beside what its own content identifies it as
   * (`DecodedFileSet.PickedFileIdentity`; `DecodedFileSet.unidentified` for a
   * format whose files do not name themselves, DICOM pairing each file with
   * its SOP Instance UID), its records in sections under their file-set-scoped keys,
   * and its notes.
   */
  readonly decodeFileSet: <P extends PickedFile.Type>(
    pickedFiles: Arr.NonEmptyReadonlyArray<P>,
    settings: TSettings
  ) => Effect.Effect<DecodedFileSet.Type<P>, ParseResult.ParseError, R>
}

/** What the sets a format's picks group into, and the picked files that reached none of them. */
interface Grouped<P extends PickedFile.Type> {
  readonly fileSets: readonly Arr.NonEmptyReadonlyArray<P>[]
  readonly unreadable: readonly {
    readonly file: P
    readonly error: ParseResult.ParseError
  }[]
}

/**
 * Group a format's picks by the key its format states, keeping the picked files that
 * stated none.
 *
 * @remarks
 * The sets come out ordered by the picked file that opened each — the order the
 * reviewer picked the files in, which is also the order their picked files keep
 * within a set. A `Map` rather than `Array.groupBy`'s record, which hoists
 * integer-like keys ahead of the rest in numeric order.
 */
const groupFiles = <P extends PickedFile.Type>(
  files: readonly P[],
  groupBy: (file: PickedFile.Type) => Either.Either<string, ParseResult.ParseError>
): Grouped<P> => {
  const [unreadable, keyed] = Arr.partitionMap(files, (file) =>
    Either.mapBoth(groupBy(file), {
      onLeft: (error) => ({ file, error }),
      onRight: (key) => ({ file, key }),
    })
  )
  const byKey = new Map<string, Arr.NonEmptyArray<P>>()
  for (const { file, key } of keyed) {
    const fileSet = byKey.get(key)
    if (fileSet === undefined) byKey.set(key, [file])
    else fileSet.push(file)
  }
  return { fileSets: [...byKey.values()], unreadable }
}

/**
 * `fileSet` with the content questions answered from its records
 * and appended to its answered questions.
 *
 * @remarks
 * Each resource is read as Place holds it, naming a Patient where it names
 * its patient by an identifier with no `type` (`withPatientReferenceTyped`),
 * so an answer counts the references the import plan links.
 */
const withContentAnswers = <P extends PickedFile.Type>(
  fileSet: DecodedFileSet.Type<P>
): DecodedFileSet.Type<P> => {
  const records = SectionedList.rows(fileSet.sectionedList).map((record) => ({
    ...record,
    resource: withPatientReferenceTyped(record.resource),
  }))
  return {
    ...fileSet,
    answeredDecodeDiagnosticQuestions: [
      ...fileSet.answeredDecodeDiagnosticQuestions,
      ...ContentDecodeDiagnostics.questions.map((question) =>
        DecodeDiagnosticQuestion.ask(question, records)
      ),
    ],
  }
}

/**
 * Build a format's `decode` from how its files group and how one group
 * reads.
 *
 * @param config - The format's tag, its `decodeFileSet`, and optionally its
 *   `groupBy`, for a format whose files are read together
 * @returns The format's decode: never failing, requiring what
 *   `decodeFileSet` requires
 *
 * @remarks
 * Sets are decoded concurrently and each is independent: one that rejects
 * is an `unreadableFileSets` entry, its picked files and why, while the rest
 * stay reviewable. Each set it reads has the content questions answered
 * after its format's own (`ContentDecodeDiagnostics.questions`), so no format
 * writes or forgets them.
 */
const make = <TFormat extends string, TSettings, R = never>(
  config: Config<TFormat, TSettings, R>
): Type<TSettings, TFormat, R> => {
  const groupBy = config.groupBy ?? ((file: PickedFile.Type) => Either.right(file.id))
  return <P extends PickedFile.Type>(
    files: readonly P[],
    settings: TSettings
  ): Effect.Effect<FormatDecode.Decoded<TFormat, P>, never, R> => {
    const grouped = groupFiles(files, groupBy)
    return Effect.partition(
      grouped.fileSets,
      (pickedFiles) =>
        config.decodeFileSet(pickedFiles, settings).pipe(
          Effect.map(withContentAnswers),
          Effect.mapError((error): FormatDecode.UnreadableFileSet<P> => ({ pickedFiles, error }))
        ),
      { concurrency: 'unbounded' }
    ).pipe(
      Effect.map(([rejected, fileSets]): FormatDecode.Decoded<TFormat, P> => ({
        format: config.format,
        files,
        fileSets,
        unreadableFiles: grouped.unreadable.map((one) =>
          FormatDecode.makeUnreadableFile(config.format, one.file, one.error)
        ),
        unreadableFileSets: rejected,
      }))
    )
  }
}

export { make }
export type { Config, Type }
