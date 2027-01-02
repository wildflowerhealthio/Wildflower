//! The recordings the in-process FHIR server is compared with still say what
//! HFS answers.
//!
//! `fhir-r4-in-process-server` stands in for HFS in the web apps' tests and
//! demos. Each file in its `src/test/snapshots/hfs/` is one recording: requests
//! sent in order to a server that starts empty, each with what HFS answered. Its
//! TypeScript tests send the same requests to the in-process server and compare
//! the answers; the test here sends them to HFS, so an HFS release that answers
//! differently fails until the recordings are made again:
//!
//! ```text
//! UPDATE_HFS_RECORDINGS=1 cargo test -p wildflowerhealthio-fhir-r4 --test hfs_recordings
//! ```
//!
//! What differs on every run is recorded as a placeholder: a time HFS stamped as
//! `<time>`, an id it made up as `<id 1>`, `<id 2>`…, a page's cursor as
//! `<cursor>`. A request whose target is `<next page>` follows the `next` link of
//! the answer before it.

mod support;

use std::path::{Path, PathBuf};

use axum::body::{to_bytes, Body};
use axum::http::{header, HeaderName, Request, StatusCode};
use axum::response::Response;
use axum::Router;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{setup_fhir_r4, ui_login_config, FhirR4Config};

use support::NoRegisteredApps;

const RECORDINGS_DIR: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../../slices/in-process-fhir/fhir-r4-in-process-server/src/test/snapshots/hfs"
);

/// The base HFS answers as. The TypeScript side gives its server the same one.
const BASE_URL: &str = "https://fhir.example";

const NEXT_PAGE: &str = "<next page>";
const CURSOR_PARAMETER: &str = "_cursor=";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Recording {
    about: String,
    exchanges: Vec<Exchange>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Exchange {
    name: String,
    request: RecordedRequest,
    /// Absent only while a newly written request waits to be recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    answer: Option<RecordedAnswer>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RecordedRequest {
    method: String,
    /// The path and query under the base, with no leading slash.
    target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    if_match: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    json: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    form: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RecordedAnswer {
    status: u16,
    e_tag: Option<String>,
    last_modified: Option<String>,
    location: Option<String>,
    body: Value,
}

/// A FHIR router over an empty database in `dir`. HFS auth is off.
fn build_router(dir: &Path) -> Router {
    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        search_parameter_data_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets"),
        public_origin: BASE_URL.parse().expect("parse public origin"),
        authorization_app_base:
            wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("parse the authorization app base"),
    };
    let ui_sessions = std::sync::Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )));
    setup_fhir_r4(
        &config,
        // No verifier: HFS auth is off.
        None,
        std::sync::Arc::new(NoRegisteredApps),
        ui_sessions,
        // No host gate in front: these drive HFS directly.
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4")
    .augmented_fhir_r4_router
}

/// `answer`'s `link` to the page after it, under the base.
fn next_page_target(answer: &RecordedAnswer) -> String {
    answer.body["link"]
        .as_array()
        .and_then(|links| links.iter().find(|link| link["relation"] == "next"))
        .and_then(|link| link["url"].as_str())
        .and_then(|url| url.strip_prefix(BASE_URL))
        .map(|target| target.trim_start_matches('/').to_string())
        .unwrap_or_else(|| panic!("the answer before a {NEXT_PAGE} links no next page: {answer:?}"))
}

fn header_text(response: &Response, name: HeaderName) -> Option<String> {
    response
        .headers()
        .get(name)
        .map(|value| value.to_str().expect("a text header").to_string())
}

/// What `router` answers `request` sent to `target`, as it came.
async fn answer_to(router: &Router, request: &RecordedRequest, target: &str) -> RecordedAnswer {
    let mut builder = Request::builder()
        .method(request.method.as_str())
        .uri(format!("/{target}"))
        .header(header::ACCEPT, "application/fhir+json");
    if let Some(if_match) = &request.if_match {
        builder = builder.header(header::IF_MATCH, if_match);
    }
    let http_request = match (&request.json, &request.form) {
        (Some(json), None) => builder
            .header(header::CONTENT_TYPE, "application/fhir+json")
            .body(Body::from(json.to_string())),
        (None, Some(form)) => builder
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Body::from(form.clone())),
        (None, None) => builder.body(Body::empty()),
        (Some(_), Some(_)) => panic!("a request carries json or a form, not both: {request:?}"),
    }
    .expect("build request");
    let response = router
        .clone()
        .oneshot(http_request)
        .await
        .expect("router is infallible");
    let status = response.status();
    assert_ne!(
        status,
        StatusCode::INTERNAL_SERVER_ERROR,
        "HFS failed on {request:?}"
    );
    let e_tag = header_text(&response, header::ETAG);
    let last_modified = header_text(&response, header::LAST_MODIFIED);
    let location = header_text(&response, header::LOCATION);
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    RecordedAnswer {
        status: status.as_u16(),
        e_tag,
        last_modified,
        location,
        body: if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).expect("parse response JSON")
        },
    }
}

/// `url` with the cursor it carries, if any, as a placeholder.
fn with_cursor_placeholder(url: &str) -> String {
    match url.split_once(CURSOR_PARAMETER) {
        None => url.to_string(),
        Some((before, from_cursor)) => {
            let after = from_cursor
                .split_once('&')
                .map(|(_, rest)| format!("&{rest}"))
                .unwrap_or_default();
            format!("{before}{CURSOR_PARAMETER}<cursor>{after}")
        }
    }
}

/// Every `id` in `json`, at any depth, in the order they are met.
fn ids_in(json: &Value) -> Vec<&str> {
    match json {
        Value::Object(fields) => fields
            .iter()
            .flat_map(|(name, value)| match value {
                Value::String(id) if name == "id" => vec![id.as_str()],
                _ => ids_in(value),
            })
            .collect(),
        Value::Array(items) => items.iter().flat_map(ids_in).collect(),
        _ => vec![],
    }
}

/// The placeholders of one recording: the ids HFS has made up so far.
struct Placeholders {
    /// Every request, as text: an id found in it was not made up by HFS.
    requests: String,
    made_up_ids: Vec<String>,
}

impl Placeholders {
    fn new(recording: &Recording) -> Self {
        let requests: Vec<&RecordedRequest> = recording
            .exchanges
            .iter()
            .map(|exchange| &exchange.request)
            .collect();
        Self {
            requests: serde_json::to_string(&requests).expect("serialize requests"),
            made_up_ids: vec![],
        }
    }

    fn in_text(&self, text: &str) -> String {
        self.made_up_ids
            .iter()
            .enumerate()
            .fold(with_cursor_placeholder(text), |text, (index, id)| {
                text.replace(id.as_str(), &format!("<id {}>", index + 1))
            })
    }

    fn in_json(&self, json: Value) -> Value {
        match json {
            Value::Object(fields) => Value::Object(
                fields
                    .into_iter()
                    .map(|(name, value)| {
                        let is_stamped = value.is_string()
                            && ["lastUpdated", "lastModified", "timestamp"]
                                .contains(&name.as_str());
                        let value = if is_stamped {
                            "<time>".into()
                        } else {
                            self.in_json(value)
                        };
                        (name, value)
                    })
                    .collect(),
            ),
            Value::Array(items) => {
                Value::Array(items.into_iter().map(|item| self.in_json(item)).collect())
            }
            Value::String(text) => Value::String(self.in_text(&text)),
            other => other,
        }
    }

    /// `answer` with its placeholders in, the ids it is the first to carry among them.
    fn in_answer(&mut self, answer: RecordedAnswer) -> RecordedAnswer {
        for id in ids_in(&answer.body) {
            if !self.requests.contains(id) && !self.made_up_ids.iter().any(|known| known == id) {
                self.made_up_ids.push(id.to_string());
            }
        }
        RecordedAnswer {
            status: answer.status,
            e_tag: answer.e_tag,
            last_modified: answer.last_modified.map(|_| "<time>".to_string()),
            location: answer.location.map(|location| self.in_text(&location)),
            body: self.in_json(answer.body),
        }
    }
}

/// `recording`'s requests, with what HFS answers them now.
async fn recorded_now(recording: &Recording) -> Recording {
    let dir = tempfile::tempdir().expect("create temp dir");
    let router = build_router(dir.path());
    let mut placeholders = Placeholders::new(recording);
    let mut previous_answer: Option<RecordedAnswer> = None;
    let mut exchanges = vec![];
    for Exchange { name, request, .. } in &recording.exchanges {
        let target = if request.target == NEXT_PAGE {
            next_page_target(previous_answer.as_ref().expect("a page before the next"))
        } else {
            request.target.clone()
        };
        let answer = answer_to(&router, request, &target).await;
        previous_answer = Some(answer.clone());
        exchanges.push(Exchange {
            name: name.clone(),
            request: request.clone(),
            answer: Some(placeholders.in_answer(answer)),
        });
    }
    Recording {
        about: recording.about.clone(),
        exchanges,
    }
}

/// Each exchange of `committed` that HFS no longer answers as recorded.
fn stale_exchanges(file: &Path, committed: &Recording, now: &Recording) -> Vec<String> {
    committed
        .exchanges
        .iter()
        .zip(&now.exchanges)
        .filter(|(committed, now)| committed != now)
        .map(|(committed, now)| {
            format!(
                "{} / {}\n  recorded: {}\n  HFS now:  {}",
                file.file_name().unwrap_or_default().to_string_lossy(),
                committed.name,
                serde_json::to_string(&committed.answer).expect("serialize answer"),
                serde_json::to_string(&now.answer).expect("serialize answer"),
            )
        })
        .collect()
}

#[tokio::test]
async fn hfs_answers_as_recorded() {
    let updating = std::env::var_os("UPDATE_HFS_RECORDINGS").is_some();
    let mut files: Vec<PathBuf> = std::fs::read_dir(RECORDINGS_DIR)
        .expect("read the recordings folder")
        .map(|entry| entry.expect("read a folder entry").path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
        })
        .collect();
    files.sort();
    assert!(!files.is_empty(), "no recordings in {RECORDINGS_DIR}");

    let mut stale = vec![];
    for file in &files {
        let text = std::fs::read_to_string(file).expect("read a recording");
        let committed: Recording = serde_json::from_str(&text)
            .unwrap_or_else(|error| panic!("{} is no recording: {error}", file.display()));
        let now = recorded_now(&committed).await;
        if updating {
            let json = serde_json::to_string_pretty(&now).expect("serialize a recording");
            std::fs::write(file, format!("{json}\n")).expect("write a recording");
        } else {
            stale.extend(stale_exchanges(file, &committed, &now));
        }
    }
    assert!(
        stale.is_empty(),
        "HFS answers differently from {} recorded exchange(s). Record them again with \
         UPDATE_HFS_RECORDINGS=1 cargo test -p wildflowerhealthio-fhir-r4 --test hfs_recordings, \
         then make the in-process server match:\n{}",
        stale.len(),
        stale.join("\n")
    );
}
