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

    // Empty: the data-dependent flavour. Any one of `dicom_file_reader_scopes`
    // is enough, which a static gate (every one of them) cannot say, so the
    // reader keeps the grant and checks it on each read.
    fn required_scopes() -> Vec<Scope> {
        Vec::new()
    }

    fn build(state: Arc<OhifServerState>, granted: Grant) -> Self {
        DicomFileReader::new(state.store.clone(), granted)
    }
}
