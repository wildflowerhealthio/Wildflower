/**
 * "A file-format importer" as one first-class value.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type {
  FhirResourceWithId,
  FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type Effect } from 'effect'

import type * as DecodeFunction from './decode-function.ts'
import type * as FileSetNote from './file-set-note.ts'
import type * as PickedFile from './picked-file.ts'
import type * as SectionedList from './sectioned-list.ts'

// SKETCH (source files).
// `FileImporter.Type` is what every format states, and nothing about source
// files:
//
//   interface Type<TSettings, TFormat extends string, R = never> {
//     readonly format: TFormat
//     readonly display: { readonly title: string; readonly pluralTitle: string; readonly description: string }
//     readonly detect: (fileBytes: Uint8Array, fileName: string) => boolean
//     readonly defaultSettings: TSettings
//     readonly decode: DecodeFunction.Type<TSettings, TFormat, R>
//     readonly notesAcrossFileSets?: ...   // as today
//   }
//
// Gone from this file:
// - `linkSourceFile` and `linkToSourceFiles`, with `PickedSourceFile` and
//   `SourceFileNotFound`. What they patched in after the decode, the decode
//   writes: it makes the source files, so it knows each one while it writes
//   the records.
// - `sourceFileFormat`. Its `contentType`, `securityLabel` and
//   `descriptionPrefix` were inputs to the shared mint, and each decode now
//   writes those fields itself. Its `coding` was how the server's list of
//   stored files found and sorted documents by format. The list finds them
//   by one shared category instead (`SourceFile.category`), and which format
//   reads a stored file is decided from its bytes by `detect`, as for a file
//   picked from the device. `claimPicks` has always done that for every pick.
//
// `notesAcrossFileSets` is the one optional field left, and only DICOM states
// it (two file sets stating one study under different patients). It is not
// drawn as going here: it can go when files that disagree about a record are
// shown for every format (#1852).
/** One picked file of a set, beside the source file Place stores it as. */
interface PickedSourceFile {
  readonly pickedFile: PickedFile.Type
  readonly sourceFile: PickedFile.SourceFile
}

/**
 * A record names a file by an identifier that no picked file of its set
 * identifies as, so `linkToSourceFiles` has no source file to point it at.
 *
 * @remarks
 * Place reports the set's picked files as unreadable rather than
 * write a record pointing at a file that is not there.
 */
class SourceFileNotFound extends Data.TaggedError('SourceFileNotFound')<{
  readonly identifier: IdentifierAndReference.IdentifierType
}> {
  // Data.TaggedError leaves `.message` empty by default; a human-readable
  // description keeps the failure legible to whoever surfaces it.
  override get message(): string {
    return `no picked file identifies as ${this.identifier.system?.href ?? '(no system)'} ${this.identifier.value ?? '(no value)'}`
  }
}

/**
 * Everything the shell needs to turn a picked file of one format into
 * reviewed, opt-in-written resources. Each format binding
 * (`har-importer-core`, etc.) writes one as a literal; the registry lists
 * them.
 *
 * @remarks
 * A plain record, not a class instance: an adapter layer extends an importer
 * by spreading it — which is how `importer-react`'s registry attaches a
 * format's `SettingsPicker` — and a spread is only total when there is no
 * prototype to lose.
 *
 * There is no constructor: every field is either a constant the binding states
 * or a function it already has. `decode` comes from `DecodeFunction.make`;
 * the source-file constants and the two hooks below are what `importer-core`'s
 * Place step reads when it builds and stores a set's source files.
 *
 * `R` is what `decode` requires of whoever runs it: `never` for a format that
 * reads its bytes itself, a platform service (LifeLabs' PDF extraction) for
 * one that cannot. The registry's union of them is what `importer-core`'s
 * `readPickedFiles` requires, and the host provides it.
 */
interface Type<TSettings, TFormat extends string, R = never> {
  readonly format: TFormat
  /** How the page names the format: `title` for one file ("DICOM image"), `pluralTitle` for several ("DICOM images"). */
  readonly display: {
    readonly title: string
    readonly pluralTitle: string
    readonly description: string
  }
  /** Claims a picked file — `format` and this together satisfy `FormatDetector.Type`. */
  readonly detect: (fileBytes: Uint8Array, fileName: string) => boolean
  readonly defaultSettings: TSettings
  /** The format's decode the shell runs: never failing, requiring `R` of its caller. */
  readonly decode: DecodeFunction.Type<TSettings, TFormat, R>
  /**
   * The format's source file constants — what its source files are written under,
   * and what a reader of the server's list searches, recognizes and decodes
   * with (`PickedFile.categoryToken`, `PickedFile.isSourceFile`,
   * `PickedFile.FromDocumentReference`).
   */
  readonly sourceFileFormat: PickedFile.FormatValue
  /**
   * Fills in what a source file points at, from the records read out of the
   * files it was decoded with.
   *
   * @remarks
   * Place calls it once for each picked file, after it has decoded
   * the file's set and built the file's source-file `DocumentReference`. It is
   * given that `DocumentReference` and the resource of every record of the
   * set, under its provisional id, in the set's sections, and returns the
   * `DocumentReference` to write. DICOM's sets `subject` to the study's
   * `Patient` and `context.related` to its `ImagingStudy`, so the stored file
   * sits in the patient's record beside the study it holds.
   *
   * **It must return the `id` it was given.** That id is a hash of the file's
   * bytes and name, which is what makes importing the same file again update
   * the one server record instead of adding a second; its file-set record and
   * every record's `meta.source` use whatever id comes back.
   *
   * Left out, the source file is stored as built, with no `subject` and no
   * `related`, which keeps a file that is not about a patient out of
   * `Patient/$everything`.
   */
  readonly linkSourceFile?:
    | ((
        sourceFile: PickedFile.SourceFile,
        fileSetResources: SectionedList.Type<FhirResourceWithId>
      ) => PickedFile.SourceFile)
    | undefined
  /**
   * Points a record at the source files it was read from, for a format whose
   * records name their own file.
   *
   * @remarks
   * Place calls it once for each record of a set, after
   * `linkSourceFile` has run on every source file of the set. It is given the
   * record and, for each picked file of the set, the picked file and its
   * source-file `DocumentReference` ({@link PickedSourceFile}), and returns the
   * record to write. The decode never sees a source file's id, so the hook
   * finds a record's file by `masterIdentifier`: each `DocumentReference`
   * carries there what the decode said its picked file identifies as
   * (`DecodedFileSet.PickedFileIdentity`).
   *
   * DICOM's sets each `ImagingStudy` instance's `gridfsFileId` extension to the
   * id of the source file whose `masterIdentifier` is the instance's SOP
   * Instance UID, so the OHIF viewer can fetch that instance's image.
   *
   * A record naming a file that no source file of the set identifies as fails
   * with {@link SourceFileNotFound}; Place then reads that set as
   * unreadable and the rest of the batch stays reviewable.
   *
   * Left out, every record is stored as it is.
   */
  readonly linkToSourceFiles?:
    | ((
        resource: FhirResourceWithId,
        sourceFiles: readonly PickedSourceFile[]
      ) => Effect.Effect<FhirResourceWithId, SourceFileNotFound>)
    | undefined
  /**
   * The notes `fileSet` earns from the batch's other file sets of the
   * format, `otherFileSets`, each given by its records' resources: a note
   * about several file sets, which no file set's decode sees alone. DICOM:
   * another file set states its study.
   *
   * @remarks
   * `importer-core` asks it each time a file set's notes are asked for,
   * with the file sets as they stand, so a file set read again under other
   * settings changes the notes of the others with it. Left out, a file set
   * has only the notes its own decode left.
   */
  readonly notesAcrossFileSets?:
    | ((
        fileSet: readonly FhirResourceWithoutId[],
        otherFileSets: readonly (readonly FhirResourceWithoutId[])[]
      ) => readonly FileSetNote.Type[])
    | undefined
}

export { SourceFileNotFound }
export type { PickedSourceFile, Type }
