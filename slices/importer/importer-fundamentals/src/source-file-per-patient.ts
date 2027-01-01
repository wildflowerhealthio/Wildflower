// SKETCH, not compiled code: the model to agree before the importer is changed.
//
// | Name                    | What it is                                              | What it is not                                    |
// | ----------------------- | ------------------------------------------------------- | ------------------------------------------------- |
// | source file             | The `DocumentReference` a picked file is stored as, for | No longer one per picked file: a file naming two  |
// |                         | one patient it names, holding the file's bytes.         | people is stored as two source files.             |
// | patientless source file | The one source file of a picked file whose set names no | Not a fallback for a patient the reviewer left    |
// |                         | patient. It has no `subject`, as every HAR's has today. | out; that patient's source file is left out too.  |

/**
 * The source files one picked file is stored as, given the records its file
 * set decoded to.
 *
 * @remarks
 * What must always hold:
 *
 * - Every format: HAR, LifeLabs PDF and DICOM alike. The format's own
 *   `linkSourceFile` no longer sets `subject`; DICOM's still sets
 *   `context.related` to its `ImagingStudy`.
 * - One source file per `Patient` row of the set, its `subject` that patient.
 *   A set with no `Patient` row has one, with no `subject`.
 * - `subject` is always a `Patient` or absent, so a source file is in its
 *   patient's compartment by FHIR's own definition. A `patient/` scope and a
 *   `?patient=` search reach it on any FHIR server, and this server needs no
 *   rule of its own.
 * - Each holds the file's bytes itself (`content.attachment.data`), with the
 *   same `hash`. Nothing is shared between them, so removing one patient's
 *   source file takes nothing from another's.
 * - Its id is derived from the file's bytes and name, as today, and from the
 *   patient's decoded id when it has one. Importing the same file again
 *   updates the same source files; linking the patient to a stored record
 *   rewrites `subject` and leaves the id alone.
 * - `context.related` names each `Practitioner` the patient's records of the
 *   set name (all of the set's, for a patientless source file), after
 *   whatever the format put there. Not `author`: a prescriber in a pharmacy
 *   capture did not write the capture.
 * - When the reviewer leaves a patient out of the import, that patient's
 *   source file is left out with them.
 */
const sourceFilesOf: (
  pickedFile: PickedFile.Type,
  adopted: AdoptedFileSet.Type
) => Effect.Effect<Arr.NonEmptyReadonlyArray<SourceFile>, ParseResult.ParseIssue, Format>

/**
 * The source file a record's `meta.source` names: the set's representative
 * among the source files of the record's own patient.
 *
 * @remarks
 * A record of no patient (a `Practitioner`, a `Medication`) names the
 * representative of the whole set, as every record does today. The
 * representative is still the smallest id, so it does not depend on pick
 * order.
 */
const sourceOf: (
  record: FhirResourceWithId,
  sourceFiles: Arr.NonEmptyReadonlyArray<SourceFile>
) => SourceFile

// Review: each source file is its own row in the "Source file" section. A
// file stored for two people reads "report.pdf, for Ada Lovelace" and
// "report.pdf, for Grace Hopper".
//
// The server's list of source files (`importer-react/src/queries/source-files.ts`)
// shows a file once, whatever number of people it is stored for: rows with
// the same attachment `hash` and `title` are one row.
