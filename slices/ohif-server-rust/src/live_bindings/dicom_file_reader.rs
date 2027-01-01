use std::sync::Arc;

use wildflowerhealthio_scope_capabilities::{Capability, ScopeClaims};
use wildflowerhealthio_scopes::{Grant, Scope};

use super::state::OhifServerState;
use crate::domain::capabilities::DicomFileReader;
use crate::domain::DicomFileError;
use crate::hfs::HfsDicomFileStore;

pub(crate) type LiveDicomFileReader = DicomFileReader<HfsDicomFileStore>;

impl Capability for LiveDicomFileReader {
    type State = Arc<OhifServerState>;
    type Claims = ScopeClaims;
    type Error = DicomFileError;

    // Empty: any one of `dicom_file_reader_scopes` is enough, and this gate
    // asks for every scope it lists, so the reader checks the grant `build`
    // hands it on each read.
    fn required_scopes() -> Vec<Scope> {
        Vec::new()
    }

    fn build(state: Arc<OhifServerState>, granted: Grant) -> Self {
        DicomFileReader::new(state.store.clone(), granted)
    }
}
