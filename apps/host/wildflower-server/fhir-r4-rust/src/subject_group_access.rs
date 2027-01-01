// SKETCH, not compiled code (no `mod` names this file): the model to agree
// before the access change is written.

//! What a `patient/` scope reaches through a subject group.
//!
//! HFS confines a `patient/` scope to the patient's compartment, and a
//! `DocumentReference` is in it only when its `subject` (or `author`) is that
//! `Patient`. A source file's `subject` is a `Group` of the people the file is
//! about, so HFS alone would refuse it. This server adds one rule:
//!
//! > A token for patient P whose `patient/` scopes read `DocumentReference`
//! > also reads a `DocumentReference` whose `subject` is a `Group` that lists
//! > `Patient/P` as a `member`.
//!
//! What must always hold:
//!
//! - The rule widens reads of `DocumentReference` only: not writes, not
//!   history, not `$export`, not a batch entry, and not the `Group` itself
//!   (a `patient/Group.r` scope already reads it, through `member`).
//! - Membership is read from the store on each request. Nothing is cached, so
//!   taking a patient out of a group ends the access with the next request.
//! - A member that is a `Practitioner` gains nothing: no token names a
//!   practitioner today.
//! - `user/` and `system/` scopes are untouched by the read rule.
//!
//! Two requests are served under it, both in front of HFS, as
//! `patientless_read` is:

/// `GET|HEAD /DocumentReference/{id}`: reads the stored record's `subject`,
/// and the group it names, before HFS is asked; HFS's bearer provider then
/// treats a token for a listed patient as reading this one record.
async fn mark_subject_group_read(request: Request, next: Next) -> Response;

/// `GET /DocumentReference?patient=P` (and `subject=Patient/P`): the search
/// the Imaging viewer lists files with. It is answered as
/// `subject=Patient/P,Group/g1,Group/g2…`, the groups being those with
/// `member=Patient/P`, so a file filed under a group is found by its patient.
///
/// This holds for every token, not only a `patient/` one: otherwise an app
/// with a `user/` scope would stop listing a patient's files the day their
/// `subject` became a group. Under a `patient/` token P must be the token's
/// patient, and a search with `_include`, `_revinclude`, `_has` or a chain is
/// left to HFS unwidened.
async fn search_by_patient_through_subject_groups(request: Request, next: Next) -> Response;

/// The ids of the groups listing `patient` as a member.
async fn subject_groups_of(store: &SqliteBackend, patient: &FhirId) -> Result<Vec<FhirId>, StorageError>;

// tests/subject_group_access.rs, the behaviour to hold it to:
//   a_patient_scope_reads_a_file_whose_subject_group_lists_its_patient
//   a_patient_scope_is_refused_a_file_whose_subject_group_lists_another_patient
//   a_patient_search_finds_files_filed_under_a_group_the_patient_is_in
//   a_patient_taken_out_of_the_group_no_longer_reads_the_file
//   a_patient_scope_without_document_reference_read_gains_nothing
//   the_group_rule_widens_no_write_history_export_or_batch_entry
// and `a_patient_scope_downloads_only_the_named_patient_s_image_files` in
// `wildflower-server-rust/tests/serve.rs` re-seeded with group subjects.
