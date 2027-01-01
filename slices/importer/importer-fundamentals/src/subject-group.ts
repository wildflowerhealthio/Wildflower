// SKETCH, not compiled code: the model to agree before the importer is changed.
//
// | Name           | What it is                                                | What it is not                                   |
// | -------------- | --------------------------------------------------------- | ------------------------------------------------ |
// | subject group  | The `Group` a file set's source files name as `subject`:  | Not a care team, a household or a list the       |
// |                | the people the files are about.                           | reviewer edits. Nobody picks its members.        |
// | member         | A `Patient` or `Practitioner` record of the file set.     | Not an `Organization` (FHIR allows none), not a  |
// |                |                                                           | person a record only mentions by display text.   |

/**
 * The subject group of one adopted file set.
 *
 * @remarks
 * What must always hold:
 *
 * - One group per file set, whatever the format: HAR, LifeLabs PDF and DICOM
 *   alike. Every source file of the set names it as `subject`, and no source
 *   file names a `Patient` as `subject` any more. DICOM still sets
 *   `context.related` to its `ImagingStudy`.
 * - Its members are every `Patient` and every `Practitioner` row of the set,
 *   implied ones included, each once, in the set's row order.
 * - A set with no such row has no group, and its source files keep no
 *   `subject`, as a HAR with nothing recognized in it does today.
 * - Its id is derived from the set's representative source file (the one
 *   `meta.source` names), so importing the same files again updates the one
 *   group. It is not derived from the members, whose ids change when the
 *   reviewer links them to stored records.
 * - It is a row like any other: it sits in the "Source file" section after
 *   the source files, is stamped with `meta.source`, and the link plan
 *   rewrites `member.entity` when a member is linked to a stored record, the
 *   way it rewrites any reference. It offers no per-member choice in review.
 * - When a member's row is left out of the import and is not on the server,
 *   that member is left out of the written group.
 */
const of: (
  adopted: AdoptedFileSet.Type,
  representative: PickedFile.SourceFile
) => Option.Option<WithMandatoryId<Group.Type>>

/** `sourceFile` with `subject` naming `group`. */
const asSubjectOf: (
  group: WithMandatoryId<Group.Type>
) => (sourceFile: PickedFile.SourceFile) => PickedFile.SourceFile

// import-decoded.ts, in `importFileSet`, replacing the `subject` half of
// DICOM's `linkSourceFile`:
//
//   const group = SubjectGroup.of(adopted, representative)
//   const linked = sourceFiles.map(linkSourceFile).map(Option.match(group, { … asSubjectOf }))
//   Section.make(title, [...sourceFileRows, ...Option.toArray(groupRow)])
//
// The importer and the synthetic-data Loader ask for `system/Group.cruds` as
// well, so approvals of both are asked once more.
