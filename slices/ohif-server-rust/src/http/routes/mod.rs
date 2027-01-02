mod dicom_files;

use std::sync::Arc;

use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::live_bindings::state::OhifServerState;

pub(crate) fn openapi_router() -> OpenApiRouter<Arc<OhifServerState>> {
    OpenApiRouter::new().routes(routes!(dicom_files::get_by_id::handle_get_dicom_file))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::Body;
    use axum::http::{header, HeaderMap, HeaderName, Request, StatusCode};
    use axum::Router;
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    use wildflowerhealthio_scope_capabilities::ScopeClaims;

    use crate::hfs::HfsDicomFileStore;
    use crate::live_bindings::state::OhifServerState;

    fn state() -> Arc<OhifServerState> {
        Arc::new(OhifServerState::new(HfsDicomFileStore::new(
            mock_hfs_router(),
        )))
    }

    fn router() -> Router<Arc<OhifServerState>> {
        super::openapi_router().split_for_parts().0
    }

    fn mock_hfs_router() -> Router {
        use axum::extract::Path;
        use axum::routing::get;
        use axum::Json;
        use base64::engine::general_purpose::STANDARD;
        use base64::Engine;

        fn document_reference(id: &str, content_type: &str) -> axum::response::Response {
            let data = STANDARD.encode(b"\xDE\xAD\xBE\xEF");
            let body = serde_json::json!({
                "resourceType": "DocumentReference",
                "id": id,
                "content": [{
                    "attachment": {
                        "contentType": content_type,
                        "data": data,
                    }
                }]
            });
            Json(body).into_response()
        }

        async fn mock_document_reference(Path(id): Path<String>) -> axum::response::Response {
            match id.as_str() {
                "doc-1" => document_reference(&id, "application/dicom"),
                "html-doc" => document_reference(&id, "text/html"),
                "deleted" => (StatusCode::GONE, "deleted").into_response(),
                _ => (StatusCode::NOT_FOUND, "not found").into_response(),
            }
        }

        use axum::response::IntoResponse;
        Router::new().route("/DocumentReference/{id}", get(mock_document_reference))
    }

    async fn send_scoped(
        state: &Arc<OhifServerState>,
        mut req: Request<Body>,
        scopes: &str,
    ) -> (StatusCode, Vec<u8>) {
        req.extensions_mut()
            .insert(ScopeClaims::new(Some(scopes.to_owned())));
        let res = router()
            .with_state(Arc::clone(state))
            .oneshot(req)
            .await
            .expect("oneshot");
        let status = res.status();
        let bytes = res.into_body().collect().await.expect("body").to_bytes();
        (status, bytes.to_vec())
    }

    async fn send(state: &Arc<OhifServerState>, req: Request<Body>) -> (StatusCode, Vec<u8>) {
        send_scoped(state, req, "user/DocumentReference.cruds").await
    }

    fn get(uri: &str) -> Request<Body> {
        Request::builder()
            .uri(uri)
            .header("Authorization", "Bearer test-token")
            .body(Body::empty())
            .unwrap()
    }

    #[tokio::test]
    async fn get_dicom_file_returns_raw_bytes() {
        let st = state();
        let (status, body) = send(&st, get("/api/dicom/files/doc-1")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, vec![0xDE, 0xAD, 0xBE, 0xEF]);
    }

    /// The headers that decide how a browser treats the served file, in a
    /// fixed order so one assertion covers them all.
    fn file_handling_headers_of(headers: &HeaderMap) -> Vec<(HeaderName, Option<&str>)> {
        [
            header::CONTENT_TYPE,
            header::X_CONTENT_TYPE_OPTIONS,
            header::CONTENT_DISPOSITION,
            header::CONTENT_SECURITY_POLICY,
        ]
        .into_iter()
        .map(|name| {
            let value = headers.get(&name).and_then(|value| value.to_str().ok());
            (name, value)
        })
        .collect()
    }

    async fn send_for_headers(state: &Arc<OhifServerState>, mut req: Request<Body>) -> HeaderMap {
        req.extensions_mut().insert(ScopeClaims::new(Some(
            "user/DocumentReference.cruds".to_owned(),
        )));
        let res = router()
            .with_state(Arc::clone(state))
            .oneshot(req)
            .await
            .expect("oneshot");
        assert_eq!(res.status(), StatusCode::OK);
        res.headers().clone()
    }

    #[tokio::test]
    async fn get_dicom_file_serves_a_non_dicom_attachment_as_an_octet_stream_download() {
        let st = state();
        let headers = send_for_headers(&st, get("/api/dicom/files/html-doc")).await;
        assert_eq!(
            file_handling_headers_of(&headers),
            vec![
                (header::CONTENT_TYPE, Some("application/octet-stream")),
                (header::X_CONTENT_TYPE_OPTIONS, Some("nosniff")),
                (header::CONTENT_DISPOSITION, Some("attachment")),
                (header::CONTENT_SECURITY_POLICY, Some("sandbox")),
            ],
        );
    }

    #[tokio::test]
    async fn get_dicom_file_serves_a_dicom_attachment_as_a_dicom_download() {
        let st = state();
        let headers = send_for_headers(&st, get("/api/dicom/files/doc-1")).await;
        assert_eq!(
            file_handling_headers_of(&headers),
            vec![
                (header::CONTENT_TYPE, Some("application/dicom")),
                (header::X_CONTENT_TYPE_OPTIONS, Some("nosniff")),
                (header::CONTENT_DISPOSITION, Some("attachment")),
                (header::CONTENT_SECURITY_POLICY, Some("sandbox")),
            ],
        );
    }

    #[tokio::test]
    async fn get_dicom_file_not_found() {
        let st = state();
        let (status, _body) = send(&st, get("/api/dicom/files/no-such-id")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn get_dicom_file_of_a_deleted_document_reference_is_not_found() {
        let st = state();
        let (status, body) = send(&st, get("/api/dicom/files/deleted")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let json: serde_json::Value = serde_json::from_slice(&body).expect("json");
        assert_eq!(json["error"], "DicomFileNotFound");
    }

    #[tokio::test]
    async fn get_dicom_file_with_a_query_in_the_id_does_not_reach_another_resource() {
        let st = state();
        let (status, body) = send(&st, get("/api/dicom/files/doc-1%3F_summary=true")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let json: serde_json::Value = serde_json::from_slice(&body).expect("json");
        assert_eq!(json["id"], "doc-1?_summary=true");
    }

    #[tokio::test]
    async fn get_dicom_file_with_a_non_uri_id_is_not_found() {
        let st = state();
        let (status, _body) = send(&st, get("/api/dicom/files/doc%201")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn read_403_without_the_document_reference_read_scope() {
        let st = state();
        let (status, body) = send_scoped(
            &st,
            get("/api/dicom/files/doc-1"),
            "wildflower/RequestLog.r",
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let json: serde_json::Value = serde_json::from_slice(&body).expect("json");
        assert_eq!(json["error"], "InsufficientScope");
        assert_eq!(
            json["missingScopes"],
            serde_json::json!(["patient/DocumentReference.r", "user/DocumentReference.r"]),
        );
    }

    #[tokio::test]
    async fn a_patient_document_reference_read_scope_reads_the_file() {
        let st = state();
        let (status, body) = send_scoped(
            &st,
            get("/api/dicom/files/doc-1"),
            "patient/DocumentReference.rs",
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, vec![0xDE, 0xAD, 0xBE, 0xEF]);
    }

    #[tokio::test]
    async fn system_wildcard_scope_reads_the_file() {
        let st = state();
        let (status, body) =
            send_scoped(&st, get("/api/dicom/files/doc-1"), "system/*.cruds").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, vec![0xDE, 0xAD, 0xBE, 0xEF]);
    }

    #[tokio::test]
    async fn missing_claims_fails_closed_with_a_500() {
        let st = state();
        let res = router()
            .with_state(Arc::clone(&st))
            .oneshot(get("/api/dicom/files/doc-1"))
            .await
            .expect("oneshot");
        assert_eq!(res.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }
}
