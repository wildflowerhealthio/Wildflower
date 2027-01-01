use wildflowerhealthio_scopes::{
    ContextLevel, FhirResourceScope, Grant, Permission, ResourceType, Scope,
};

use crate::domain::{DicomFile, DicomFileError, DicomFileStore};

/// The scopes that let a caller read a DICOM file, any **one** of them: a
/// `patient/` read of `DocumentReference`, or a `user/` one. A `system/` scope
/// covers both. Which files a `patient/` scope reaches is HFS's to decide: the
/// store reads the `DocumentReference` with the caller's own token, so another
/// patient's file is refused there.
pub(crate) fn dicom_file_reader_scopes() -> Vec<Scope> {
    [ContextLevel::Patient, ContextLevel::User]
        .into_iter()
        .map(|context| {
            Scope::FhirResource(FhirResourceScope {
                context,
                resource: ResourceType::Known("DocumentReference".to_owned()),
                permission: Permission::READ,
            })
        })
        .collect()
}

/// Reads DICOM files for a caller whose grant covers one of
/// [`dicom_file_reader_scopes`]. Any one of them is enough, and a static gate
/// asks for every scope it lists, so the reader keeps the caller's grant and
/// checks it on each read.
pub(crate) struct DicomFileReader<S: DicomFileStore> {
    store: S,
    granted: Grant,
}

impl<S: DicomFileStore> DicomFileReader<S> {
    pub(crate) fn new(store: S, granted: Grant) -> Self {
        Self { store, granted }
    }

    /// The file `id` names, when the caller's grant covers one of
    /// [`dicom_file_reader_scopes`]; otherwise
    /// [`InsufficientScope`](DicomFileError::InsufficientScope) naming them
    /// all, before the store is asked.
    pub(crate) async fn get_file(
        &self,
        id: &str,
        auth_token: &str,
    ) -> Result<DicomFile, DicomFileError> {
        let reader_scopes = dicom_file_reader_scopes();
        if !reader_scopes.iter().any(|scope| self.granted.covers(scope)) {
            return Err(DicomFileError::InsufficientScope {
                missing_scopes: wildflowerhealthio_scopes::render_scopes(&reader_scopes),
            });
        }
        self.store.get_file(id, auth_token).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::test_fake::FakeDicomFileStore;

    fn reader_granted(scopes: &str) -> DicomFileReader<FakeDicomFileStore> {
        let store = FakeDicomFileStore::default();
        store.seed("doc-1", vec![0xDE, 0xAD], "application/dicom");
        DicomFileReader::new(store, Grant::parse(scopes.split_whitespace()))
    }

    #[tokio::test]
    async fn reader_returns_seeded_file() {
        let file = reader_granted("user/DocumentReference.r")
            .get_file("doc-1", "fake-token")
            .await
            .expect("seeded file");
        assert_eq!(file.bytes.as_ref(), &[0xDE, 0xAD]);
        assert_eq!(file.content_type, "application/dicom");
    }

    #[tokio::test]
    async fn reader_returns_not_found_for_unknown_id() {
        let err = reader_granted("user/DocumentReference.r")
            .get_file("ghost", "fake-token")
            .await
            .expect_err("unknown id");
        assert!(matches!(err, DicomFileError::NotFound { .. }));
    }

    #[tokio::test]
    async fn a_patient_document_reference_read_reaches_the_store() {
        let file = reader_granted("patient/DocumentReference.rs")
            .get_file("doc-1", "fake-token")
            .await
            .expect("a patient/ read reaches the store");
        assert_eq!(file.bytes.as_ref(), &[0xDE, 0xAD]);
    }

    #[tokio::test]
    async fn a_grant_with_no_document_reference_read_is_refused_naming_both_scopes() {
        let err = reader_granted("patient/ImagingStudy.rs user/DocumentReference.c")
            .get_file("doc-1", "fake-token")
            .await
            .expect_err("no DocumentReference read");
        let DicomFileError::InsufficientScope { missing_scopes } = err else {
            panic!("expected InsufficientScope, got {err:?}");
        };
        assert_eq!(
            missing_scopes,
            ["patient/DocumentReference.r", "user/DocumentReference.r"],
        );
    }

    /// The fake store hands each file out once, so the file still being there
    /// for a covered read shows the refused read never asked for it.
    #[tokio::test]
    async fn the_store_is_not_asked_for_a_caller_the_grant_does_not_cover() {
        let store = FakeDicomFileStore::default();
        store.seed("doc-1", vec![0xDE, 0xAD], "application/dicom");
        let reader_for = |scopes: &str| {
            DicomFileReader::new(store.clone(), Grant::parse(scopes.split_whitespace()))
        };

        reader_for("patient/ImagingStudy.rs")
            .get_file("doc-1", "fake-token")
            .await
            .expect_err("no DocumentReference read");
        let file = reader_for("patient/DocumentReference.rs")
            .get_file("doc-1", "fake-token")
            .await
            .expect("the file is still in the store");
        assert_eq!(file.bytes.as_ref(), &[0xDE, 0xAD]);
    }
}
