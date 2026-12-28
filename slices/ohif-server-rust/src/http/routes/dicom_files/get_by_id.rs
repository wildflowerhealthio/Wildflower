use axum::extract::Path;
use axum::http::{header, HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};

use wildflowerhealthio_scope_capabilities::Scoped;

use crate::domain::DicomFileError;
use crate::http::errors::{DicomFileForbiddenBody, DicomFileNotFoundBody};
use crate::live_bindings::LiveDicomFileReader;

#[utoipa::path(
    get,
    tag = "DICOM Files",
    path = "/api/dicom/files/{id}",
    params(("id" = String, Path, description = "DocumentReference id")),
    responses(
        (status = 200, description = "Raw DICOM file bytes, as a download: `application/dicom` when the attachment declares exactly that type, otherwise `application/octet-stream`", content_type = "application/octet-stream"),
        (status = 403, description = "Missing/invalid bearer token or insufficient scopes", body = DicomFileForbiddenBody),
        (status = 404, description = "No DocumentReference with this id or no attachment data", body = DicomFileNotFoundBody),
    ),
)]
pub(crate) async fn handle_get_dicom_file(
    reader: Scoped<LiveDicomFileReader>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, DicomFileError> {
    let auth_token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| DicomFileError::Forbidden {
            id: id.clone(),
            detail: "missing or malformed Authorization header".to_owned(),
        })?;

    let file = reader.get_file(&id, auth_token).await?;

    let headers = [
        (
            header::CONTENT_TYPE,
            served_content_type(&file.content_type),
        ),
        (
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ),
        (
            header::CONTENT_DISPOSITION,
            HeaderValue::from_static("attachment"),
        ),
        (
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox"),
        ),
    ];
    Ok((headers, file.bytes).into_response())
}

/// The `Content-Type` the file is served as: `application/dicom` when the
/// attachment declares exactly that, otherwise `application/octet-stream`, so
/// the response is never a type a browser renders.
fn served_content_type(stored_content_type: &str) -> HeaderValue {
    if stored_content_type == DICOM_CONTENT_TYPE {
        HeaderValue::from_static(DICOM_CONTENT_TYPE)
    } else {
        HeaderValue::from_static("application/octet-stream")
    }
}

const DICOM_CONTENT_TYPE: &str = "application/dicom";
