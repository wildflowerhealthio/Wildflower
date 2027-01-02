//! What a client keeping [SMART App State] as `Basic` resources gets from this
//! server, driven through the real router `setup_fhir_r4` builds. HFS has no
//! App State handler: `Basic` is served like any other resource type, so each
//! test pins what HFS answers, including where that differs from the App State
//! page. "App state as `Basic`" in `docs/Capability Statement.md` is the
//! summary a client reads.
//!
//! Each test is one behaviour, sent to a server that starts empty, so the HFS
//! recordings can take the cases as they stand.
//!
//! [SMART App State]: https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html

mod support;

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{header, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;
use wildflowerhealthio_fhir_r4::{
    setup_fhir_r4, ui_login_config, AccessTokenVerifier, AccessTokenVerifyError, FhirR4Config,
    FhirR4Routers, VerifiedAccessToken, OWNER_PERSON_ID,
};

use support::NoRegisteredApps;

/// The base HFS answers as.
const FHIR_BASE: &str = "https://fhir.example";

/// The system of the state codes the tests' app keeps.
const STATE_CODE_SYSTEM: &str = "https://launcher.example";
const HOME_SCREEN: &str = "home-screen";
const SETTINGS: &str = "settings";

/// Unique temp dir per test so parallel tests don't share a sqlite file.
static COUNTER: AtomicU32 = AtomicU32::new(0);

/// Owns a temp dir for the lifetime of a test, removing it on drop.
struct TempDb {
    dir: PathBuf,
}

impl Drop for TempDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Fresh FHIR routers backed by a throwaway sqlite db, with no host gate in
/// front. HFS auth is on exactly when a verifier is given.
fn build_routers(
    access_token_verifier: Option<Arc<dyn AccessTokenVerifier>>,
) -> (FhirR4Routers, TempDb) {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "fhir-r4-rust-basic-app-state-{}-{n}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");

    let config = FhirR4Config {
        log_level: "error".to_string(),
        db_file_path: dir.join("health-data.sqlite"),
        bulk_export_dir: dir.join("fhir-exports"),
        search_parameter_data_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets"),
        public_origin: FHIR_BASE.parse().expect("parse public origin"),
        authorization_app_base:
            wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase::parse(
                "https://authorization.wildflowerhealth.io/",
            )
            .expect("parse the authorization app base"),
    };
    let ui_sessions = Arc::new(helios_auth::SessionStore::new(ui_login_config(
        &config.public_origin,
        "fhir-ui-client",
    )));

    let routers = setup_fhir_r4(
        &config,
        access_token_verifier,
        Arc::new(NoRegisteredApps),
        ui_sessions,
        tower::layer::util::Identity::new(),
    )
    .expect("setup_fhir_r4");
    (routers, TempDb { dir })
}

/// A FHIR router with HFS auth off.
fn build_router() -> (Router, TempDb) {
    let (routers, db) = build_routers(None);
    (routers.augmented_fhir_r4_router, db)
}

/// What a request carries besides its method and target.
#[derive(Default)]
struct RequestParts<'a> {
    if_match: Option<&'a str>,
    if_none_exist: Option<&'a str>,
    prefer: Option<&'a str>,
    bearer_token: Option<&'a str>,
    json: Option<Value>,
}

/// What the server answered: `body` is `Value::Null` for an empty one.
#[derive(Debug)]
struct Answer {
    status: StatusCode,
    e_tag: Option<String>,
    location: Option<String>,
    body: Value,
}

/// Drive the router with one in-process request.
async fn send(router: &Router, method: &str, target: &str, parts: RequestParts<'_>) -> Answer {
    let RequestParts {
        if_match,
        if_none_exist,
        prefer,
        bearer_token,
        json,
    } = parts;
    let mut builder = Request::builder()
        .method(method)
        .uri(target)
        .header(header::ACCEPT, "application/fhir+json");
    if let Some(if_match) = if_match {
        builder = builder.header(header::IF_MATCH, if_match);
    }
    if let Some(if_none_exist) = if_none_exist {
        builder = builder.header("if-none-exist", if_none_exist);
    }
    if let Some(prefer) = prefer {
        builder = builder.header("prefer", prefer);
    }
    if let Some(bearer_token) = bearer_token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {bearer_token}"));
    }
    let request_body = match &json {
        Some(value) => {
            builder = builder.header(header::CONTENT_TYPE, "application/fhir+json");
            Body::from(serde_json::to_vec(value).expect("serialize request body"))
        }
        None => Body::empty(),
    };
    let response = router
        .clone()
        .oneshot(builder.body(request_body).expect("build request"))
        .await
        .expect("router is infallible");
    let status = response.status();
    let header_text = |name: header::HeaderName| {
        response
            .headers()
            .get(name)
            .map(|value| value.to_str().expect("a text header").to_string())
    };
    let e_tag = header_text(header::ETAG);
    let location = header_text(header::LOCATION);
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read response body");
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).expect("parse response JSON")
    };
    Answer {
        status,
        e_tag,
        location,
        body,
    }
}

async fn get(router: &Router, target: &str) -> Answer {
    send(router, "GET", target, RequestParts::default()).await
}

/// App state as the App State page shapes it: one coding, an optional subject,
/// and the state itself as a top-level extension's `valueString`.
fn app_state(state_code: &str, subject_reference: Option<&str>, state_text: &str) -> Value {
    let mut state = json!({
        "resourceType": "Basic",
        "code": { "coding": [{ "system": STATE_CODE_SYSTEM, "code": state_code }] },
        "extension": [{
            "url": "https://launcher.example/StructureDefinition/state",
            "valueString": state_text,
        }],
    });
    if let Some(subject_reference) = subject_reference {
        state["subject"] = json!({ "reference": subject_reference });
    }
    state
}

fn with_id(mut resource: Value, id: &str) -> Value {
    resource["id"] = json!(id);
    resource
}

/// `Person/owner`, the form a reference inside this server may take.
fn relative_owner_reference() -> String {
    format!("Person/{OWNER_PERSON_ID}")
}

/// `https://fhir.example/Person/owner`, the form the App State page asks for.
fn absolute_owner_reference() -> String {
    format!("{FHIR_BASE}/Person/{OWNER_PERSON_ID}")
}

/// The `code=` search parameter for `state_code`, as `system|code`.
fn code_parameter(state_code: &str) -> String {
    format!("code={STATE_CODE_SYSTEM}%7C{state_code}")
}

/// `POST /Basic`, returning the id the server gave the state.
async fn create(router: &Router, state: Value) -> String {
    let created = send(
        router,
        "POST",
        "/Basic",
        RequestParts {
            json: Some(state),
            ..RequestParts::default()
        },
    )
    .await;
    assert_eq!(created.status, StatusCode::CREATED, "{created:?}");
    created.body["id"].as_str().expect("an id").to_string()
}

/// The ids `GET /Basic?{query}` finds.
async fn ids_found(router: &Router, query: &str) -> BTreeSet<String> {
    let found = get(router, &format!("/Basic?{query}")).await;
    assert_eq!(found.status, StatusCode::OK, "{found:?}");
    found.body["entry"]
        .as_array()
        .map(|entries| {
            entries
                .iter()
                .map(|entry| entry["resource"]["id"].as_str().expect("an id").to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn ids<const N: usize>(ids: [&String; N]) -> BTreeSet<String> {
    ids.into_iter().cloned().collect()
}

#[tokio::test]
async fn a_create_answers_the_state_with_a_server_id_version_1_and_its_e_tag() {
    let (router, _db) = build_router();
    let state = app_state(
        HOME_SCREEN,
        Some(&absolute_owner_reference()),
        r#"{"apps":[]}"#,
    );

    let created = send(
        &router,
        "POST",
        "/Basic",
        RequestParts {
            json: Some(state.clone()),
            ..RequestParts::default()
        },
    )
    .await;

    let id = created.body["id"].as_str().expect("an id");
    let mut stored = with_id(state, id);
    stored["meta"] = json!({
        "versionId": "1",
        "lastUpdated": created.body["meta"]["lastUpdated"],
    });
    assert_eq!(
        (
            created.status,
            created.e_tag.as_deref(),
            created.location,
            &created.body
        ),
        (
            StatusCode::CREATED,
            Some(r#"W/"1""#),
            Some(format!("{FHIR_BASE}/Basic/{id}/_history/1")),
            &stored
        )
    );
}

/// The App State page forbids a create from carrying an id or a version; HFS
/// takes the request and replaces both.
#[tokio::test]
async fn a_create_replaces_the_id_and_version_the_client_sent() {
    let (router, _db) = build_router();
    let mut state = with_id(
        app_state(HOME_SCREEN, None, "{}"),
        "the-id-the-client-chose",
    );
    state["meta"] = json!({ "versionId": "77" });

    let created = send(
        &router,
        "POST",
        "/Basic",
        RequestParts {
            json: Some(state),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(created.status, StatusCode::CREATED, "{created:?}");
    assert_ne!(created.body["id"], "the-id-the-client-chose");
    assert_eq!(created.body["meta"]["versionId"], "1");
    assert_eq!(
        get(&router, "/Basic/the-id-the-client-chose").await.status,
        StatusCode::NOT_FOUND
    );
}

/// The state text is the app's own JSON: its spacing, escapes and characters
/// outside ASCII come back as they were sent.
#[tokio::test]
async fn state_text_of_tens_of_kilobytes_round_trips_byte_for_byte() {
    let (router, _db) = build_router();
    let one_app = "{ \"name\":\t\"Médicaments \\\"💊\\\"\",\n  \"url\": \"https://apps.example/a?b=1&c=<2>\" }";
    let state_text = format!("[{}]", vec![one_app; 1024].join(",\n"));
    assert!(state_text.len() > 64 * 1024, "{}", state_text.len());

    let id = create(
        &router,
        app_state(HOME_SCREEN, Some(&absolute_owner_reference()), &state_text),
    )
    .await;

    let read = get(&router, &format!("/Basic/{id}")).await;
    assert_eq!(read.status, StatusCode::OK, "{read:?}");
    assert_eq!(
        read.body["extension"][0]["valueString"].as_str(),
        Some(state_text.as_str())
    );
}

/// The App State page caps a create's body at 256 KB unless the server
/// documents a higher limit. HFS has no cap of its own for `Basic`: the only
/// one is the request body limit `setup_fhir_r4` sets (`MAX_FHIR_BODY_BYTES`,
/// 1 GiB).
#[tokio::test]
async fn a_body_of_256_kb_is_stored_and_so_is_one_four_times_that() {
    let (router, _db) = build_router();
    let body_bytes = |state_text: &str| {
        serde_json::to_vec(&app_state(HOME_SCREEN, None, state_text))
            .expect("serialize")
            .len()
    };
    let bytes_around_the_state_text = body_bytes("");

    for whole_body_bytes in [256 * 1024, 1024 * 1024] {
        let state_text = "x".repeat(whole_body_bytes - bytes_around_the_state_text);
        assert_eq!(body_bytes(&state_text), whole_body_bytes);

        let id = create(&router, app_state(HOME_SCREEN, None, &state_text)).await;

        let read = get(&router, &format!("/Basic/{id}")).await;
        assert_eq!(read.status, StatusCode::OK, "{whole_body_bytes}");
        assert_eq!(
            read.body["extension"][0]["valueString"].as_str(),
            Some(state_text.as_str()),
            "{whole_body_bytes}"
        );
    }
}

/// Which stored `subject.reference` each searched form finds, for the Owner
/// `Person` the server stores. The App State page wants the absolute form
/// stored and searched, and that pair matches. A relative reference is stored
/// as it is and never found by the absolute form, though FHIR treats the two
/// as the same reference on the server that holds the target.
#[tokio::test]
async fn an_absolute_subject_search_finds_only_state_stored_with_the_absolute_reference() {
    let (routers, _db) = build_routers(None);
    let router = &routers.augmented_fhir_r4_router;
    routers
        .ensure_owner_person()
        .await
        .expect("the Owner Person is stored");
    assert_eq!(
        get(router, &format!("/{}", relative_owner_reference()))
            .await
            .status,
        StatusCode::OK
    );
    let stored_relative = create(
        router,
        app_state(HOME_SCREEN, Some(&relative_owner_reference()), "{}"),
    )
    .await;
    let stored_absolute = create(
        router,
        app_state(HOME_SCREEN, Some(&absolute_owner_reference()), "{}"),
    )
    .await;
    let home_screen = code_parameter(HOME_SCREEN);

    let found_by_relative = ids_found(
        router,
        &format!("{home_screen}&subject={}", relative_owner_reference()),
    )
    .await;
    let found_by_absolute = ids_found(
        router,
        &format!("{home_screen}&subject={}", absolute_owner_reference()),
    )
    .await;

    assert_eq!(
        (found_by_relative, found_by_absolute),
        (
            ids([&stored_relative, &stored_absolute]),
            ids([&stored_absolute])
        )
    );
}

/// A relative search matches on the type and id alone, so it also finds a
/// reference to a `Person` of that id on another server; the absolute form
/// matches the whole URL.
#[tokio::test]
async fn a_relative_subject_search_also_finds_a_reference_to_another_server() {
    let (router, _db) = build_router();
    let about_another_servers_person = create(
        &router,
        app_state(
            HOME_SCREEN,
            Some(&format!(
                "https://other.example/{}",
                relative_owner_reference()
            )),
            "{}",
        ),
    )
    .await;
    let home_screen = code_parameter(HOME_SCREEN);

    let found_by_relative = ids_found(
        &router,
        &format!("{home_screen}&subject={}", relative_owner_reference()),
    )
    .await;
    let found_by_absolute = ids_found(
        &router,
        &format!("{home_screen}&subject={}", absolute_owner_reference()),
    )
    .await;

    assert_eq!(
        (found_by_relative, found_by_absolute),
        (ids([&about_another_servers_person]), BTreeSet::new())
    );
}

#[tokio::test]
async fn a_search_by_code_alone_finds_that_code_s_state_for_every_subject_and_for_none() {
    let (router, _db) = build_router();
    let the_owners = create(
        &router,
        app_state(HOME_SCREEN, Some(&absolute_owner_reference()), "{}"),
    )
    .await;
    let someone_else_s = create(
        &router,
        app_state(
            HOME_SCREEN,
            Some(&format!("{FHIR_BASE}/Person/someone-else")),
            "{}",
        ),
    )
    .await;
    let global = create(&router, app_state(HOME_SCREEN, None, "{}")).await;
    create(&router, app_state(SETTINGS, None, "{}")).await;

    assert_eq!(
        ids_found(&router, &code_parameter(HOME_SCREEN)).await,
        ids([&the_owners, &someone_else_s, &global])
    );
    assert_eq!(
        ids_found(
            &router,
            &format!("code=https://other-app.example%7C{HOME_SCREEN}")
        )
        .await,
        BTreeSet::new()
    );
}

#[tokio::test]
async fn subject_missing_finds_only_the_state_with_no_subject() {
    let (router, _db) = build_router();
    create(
        &router,
        app_state(HOME_SCREEN, Some(&absolute_owner_reference()), "{}"),
    )
    .await;
    let global = create(&router, app_state(HOME_SCREEN, None, "{}")).await;

    assert_eq!(
        ids_found(
            &router,
            &format!("{}&subject:missing=true", code_parameter(HOME_SCREEN))
        )
        .await,
        ids([&global])
    );
}

#[tokio::test]
async fn two_states_of_one_subject_are_told_apart_by_code() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let home_screen = create(&router, app_state(HOME_SCREEN, Some(&owner), "{}")).await;
    let settings = create(&router, app_state(SETTINGS, Some(&owner), "{}")).await;

    let found_by = |state_code| {
        let query = format!("{}&subject={owner}", code_parameter(state_code));
        let router = &router;
        async move { ids_found(router, &query).await }
    };
    assert_eq!(
        (found_by(HOME_SCREEN).await, found_by(SETTINGS).await),
        (ids([&home_screen]), ids([&settings]))
    );
}

/// Nothing in the App State page keeps two creates from making two states of
/// one code and subject. HFS serves FHIR's conditional create, which does.
#[tokio::test]
async fn a_create_with_if_none_exist_answers_the_state_already_stored() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let one_home_screen = format!("{}&subject={owner}", code_parameter(HOME_SCREEN));
    let create_unless_stored = |state_text| {
        send(
            &router,
            "POST",
            "/Basic",
            RequestParts {
                if_none_exist: Some(&one_home_screen),
                json: Some(app_state(HOME_SCREEN, Some(&owner), state_text)),
                ..RequestParts::default()
            },
        )
    };

    let first = create_unless_stored("first").await;
    let second = create_unless_stored("second").await;

    assert_eq!(
        (first.status, second.status, &second.body),
        (StatusCode::CREATED, StatusCode::OK, &first.body)
    );
    assert_eq!(
        ids_found(&router, &one_home_screen).await.len(),
        1,
        "one home screen"
    );
}

#[tokio::test]
async fn an_update_with_the_current_if_match_answers_200_and_the_next_version() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let id = create(&router, app_state(HOME_SCREEN, Some(&owner), "first")).await;
    let second = with_id(app_state(HOME_SCREEN, Some(&owner), "second"), &id);

    let updated = send(
        &router,
        "PUT",
        &format!("/Basic/{id}"),
        RequestParts {
            if_match: Some(r#"W/"1""#),
            json: Some(second.clone()),
            ..RequestParts::default()
        },
    )
    .await;

    let mut stored = second;
    stored["meta"] = json!({
        "versionId": "2",
        "lastUpdated": updated.body["meta"]["lastUpdated"],
    });
    assert_eq!(
        (updated.status, updated.e_tag.as_deref(), &updated.body),
        (StatusCode::OK, Some(r#"W/"2""#), &stored)
    );
    assert_eq!(get(&router, &format!("/Basic/{id}")).await.body, stored);
}

#[tokio::test]
async fn an_update_with_a_stale_if_match_answers_412_and_the_state_is_unchanged() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let id = create(&router, app_state(HOME_SCREEN, Some(&owner), "first")).await;
    let target = format!("/Basic/{id}");
    let update_from_version_1 = |state_text| {
        send(
            &router,
            "PUT",
            &target,
            RequestParts {
                if_match: Some(r#"W/"1""#),
                json: Some(with_id(
                    app_state(HOME_SCREEN, Some(&owner), state_text),
                    &id,
                )),
                ..RequestParts::default()
            },
        )
    };
    let second = update_from_version_1("second").await;
    assert_eq!(second.status, StatusCode::OK, "{second:?}");

    let refused = update_from_version_1("third").await;

    assert_eq!(refused.status, StatusCode::PRECONDITION_FAILED);
    assert_eq!(
        get(&router, &format!("/Basic/{id}")).await.body,
        second.body
    );
}

/// The App State page has the server answer a create and an update with the
/// state. HFS does so with no `Prefer` (the tests above) and with
/// `return=representation`; `return=minimal` gets the same status, `ETag` and
/// `Location` with no body.
#[tokio::test]
async fn prefer_decides_whether_a_create_and_an_update_answer_the_state() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let mut answers = Vec::new();
    for prefer in ["return=representation", "return=minimal"] {
        let created = send(
            &router,
            "POST",
            "/Basic",
            RequestParts {
                prefer: Some(prefer),
                json: Some(app_state(HOME_SCREEN, Some(&owner), "first")),
                ..RequestParts::default()
            },
        )
        .await;
        let id = created
            .location
            .as_deref()
            .and_then(|location| location.strip_prefix(&format!("{FHIR_BASE}/Basic/")))
            .and_then(|rest| rest.split('/').next())
            .expect("an id in Location")
            .to_owned();
        let updated = send(
            &router,
            "PUT",
            &format!("/Basic/{id}"),
            RequestParts {
                prefer: Some(prefer),
                if_match: Some(r#"W/"1""#),
                json: Some(with_id(app_state(HOME_SCREEN, Some(&owner), "second"), &id)),
                ..RequestParts::default()
            },
        )
        .await;
        answers.push((
            prefer,
            (
                created.status,
                created.e_tag,
                created.body["id"] == json!(id),
            ),
            (
                updated.status,
                updated.e_tag,
                updated.body["extension"][0]["valueString"].clone(),
            ),
        ));
    }

    assert_eq!(
        answers,
        [
            (
                "return=representation",
                (StatusCode::CREATED, Some(r#"W/"1""#.to_owned()), true),
                (StatusCode::OK, Some(r#"W/"2""#.to_owned()), json!("second")),
            ),
            (
                "return=minimal",
                (StatusCode::CREATED, Some(r#"W/"1""#.to_owned()), false),
                (StatusCode::OK, Some(r#"W/"2""#.to_owned()), Value::Null),
            ),
        ]
    );
}

/// The App State page requires `If-Match` on an update. HFS's switch for that
/// (`require_if_match`) covers every resource type and is off, so an update
/// without the header replaces whatever is stored.
#[tokio::test]
async fn an_update_with_no_if_match_replaces_the_state() {
    let (router, _db) = build_router();
    let owner = absolute_owner_reference();
    let id = create(&router, app_state(HOME_SCREEN, Some(&owner), "first")).await;

    let updated = send(
        &router,
        "PUT",
        &format!("/Basic/{id}"),
        RequestParts {
            json: Some(with_id(app_state(HOME_SCREEN, Some(&owner), "second"), &id)),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(
        (
            updated.status,
            updated.e_tag.as_deref(),
            updated.body["extension"][0]["valueString"].as_str()
        ),
        (StatusCode::OK, Some(r#"W/"2""#), Some("second"))
    );
    let stored = get(&router, &format!("/Basic/{id}")).await;
    assert_eq!(stored.body, updated.body);
}

/// The App State page has an update that changes `code` or `subject` refused
/// with `412`. HFS stores it.
#[tokio::test]
async fn an_update_may_change_the_code_and_the_subject() {
    let (router, _db) = build_router();
    let id = create(
        &router,
        app_state(HOME_SCREEN, Some(&absolute_owner_reference()), "{}"),
    )
    .await;
    let someone_else = format!("{FHIR_BASE}/Person/someone-else");

    let updated = send(
        &router,
        "PUT",
        &format!("/Basic/{id}"),
        RequestParts {
            if_match: Some(r#"W/"1""#),
            json: Some(with_id(app_state(SETTINGS, Some(&someone_else), "{}"), &id)),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(updated.status, StatusCode::OK, "{updated:?}");
    assert_eq!(
        ids_found(
            &router,
            &format!("{}&subject={someone_else}", code_parameter(SETTINGS))
        )
        .await,
        ids([&id])
    );
}

#[tokio::test]
async fn a_delete_with_the_current_if_match_answers_204_and_the_state_is_gone() {
    let (router, _db) = build_router();
    let deleted_id = create(&router, app_state(HOME_SCREEN, None, "{}")).await;
    let kept_id = create(&router, app_state(HOME_SCREEN, None, "{}")).await;

    let deleted = send(
        &router,
        "DELETE",
        &format!("/Basic/{deleted_id}"),
        RequestParts {
            if_match: Some(r#"W/"1""#),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(
        (deleted.status, &deleted.body),
        (StatusCode::NO_CONTENT, &Value::Null)
    );
    assert_eq!(
        get(&router, &format!("/Basic/{deleted_id}")).await.status,
        StatusCode::GONE
    );
    assert_eq!(
        ids_found(&router, &code_parameter(HOME_SCREEN)).await,
        ids([&kept_id])
    );
}

#[tokio::test]
async fn a_delete_with_a_stale_if_match_answers_412_and_the_state_is_kept() {
    let (router, _db) = build_router();
    let id = create(&router, app_state(HOME_SCREEN, None, "{}")).await;

    let refused = send(
        &router,
        "DELETE",
        &format!("/Basic/{id}"),
        RequestParts {
            if_match: Some(r#"W/"2""#),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(refused.status, StatusCode::PRECONDITION_FAILED);
    assert_eq!(
        get(&router, &format!("/Basic/{id}")).await.status,
        StatusCode::OK
    );
}

/// The App State page requires `If-Match` on a delete, as on an update; HFS
/// deletes without it.
#[tokio::test]
async fn a_delete_with_no_if_match_deletes_the_state() {
    let (router, _db) = build_router();
    let id = create(&router, app_state(HOME_SCREEN, None, "{}")).await;

    let deleted = send(
        &router,
        "DELETE",
        &format!("/Basic/{id}"),
        RequestParts::default(),
    )
    .await;

    assert_eq!(deleted.status, StatusCode::NO_CONTENT);
    assert_eq!(
        get(&router, &format!("/Basic/{id}")).await.status,
        StatusCode::GONE
    );
}

/// Once state is deleted, a write to its id that carries `If-Match` fails its
/// precondition, as the App State page asks, whichever version it names.
#[tokio::test]
async fn deleted_state_refuses_an_update_and_a_delete_that_carry_if_match() {
    let (router, _db) = build_router();
    let id = create(&router, app_state(HOME_SCREEN, None, "{}")).await;
    let target = format!("/Basic/{id}");
    let deleted = send(&router, "DELETE", &target, RequestParts::default()).await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);

    let mut refused = Vec::new();
    for version_named in [r#"W/"1""#, r#"W/"2""#] {
        let update = send(
            &router,
            "PUT",
            &target,
            RequestParts {
                if_match: Some(version_named),
                json: Some(with_id(app_state(HOME_SCREEN, None, "{}"), &id)),
                ..RequestParts::default()
            },
        )
        .await;
        let delete = send(
            &router,
            "DELETE",
            &target,
            RequestParts {
                if_match: Some(version_named),
                ..RequestParts::default()
            },
        )
        .await;
        refused.push((update.status, delete.status));
    }

    assert_eq!(
        refused,
        [(
            StatusCode::PRECONDITION_FAILED,
            StatusCode::PRECONDITION_FAILED
        ); 2]
    );
}

/// Without `If-Match`, an update to a deleted state's id stores it again, as
/// the version after the deletion's.
#[tokio::test]
async fn an_update_with_no_if_match_stores_deleted_state_again() {
    let (router, _db) = build_router();
    let id = create(&router, app_state(HOME_SCREEN, None, "first")).await;
    let target = format!("/Basic/{id}");
    let deleted = send(&router, "DELETE", &target, RequestParts::default()).await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);

    let stored_again = send(
        &router,
        "PUT",
        &target,
        RequestParts {
            json: Some(with_id(app_state(HOME_SCREEN, None, "again"), &id)),
            ..RequestParts::default()
        },
    )
    .await;

    assert_eq!(
        (stored_again.status, stored_again.e_tag.as_deref()),
        (StatusCode::CREATED, Some(r#"W/"3""#))
    );
    assert_eq!(
        ids_found(&router, &code_parameter(HOME_SCREEN)).await,
        ids([&id])
    );
}

/// Takes the bearer token's text as the client it was issued to and the scope
/// it grants, `<client> <scope>`, so a test names both in what it sends.
struct ClientAndScopeAsToken;

impl AccessTokenVerifier for ClientAndScopeAsToken {
    fn verify(&self, token: &str) -> Result<VerifiedAccessToken, AccessTokenVerifyError> {
        let (client, scope) = token
            .split_once(' ')
            .ok_or_else(|| AccessTokenVerifyError::Rejected("no scope".to_owned()))?;
        Ok(VerifiedAccessToken {
            subject: client.to_owned(),
            issuer: FHIR_BASE.to_owned(),
            jti: None,
            expires_at: chrono::DateTime::from_timestamp(4_000_000_000, 0).expect("a time"),
            scope: Some(scope.to_owned()),
            patient: None,
        })
    }
}

/// The client that stores the state the scope test reaches for.
const STORING_CLIENT: &str = "the-launcher";
/// The client that reaches for it.
const ANOTHER_CLIENT: &str = "another-app";

/// What a token holding one scope is answered for each interaction on state.
#[derive(Debug, PartialEq)]
struct Reach {
    create: StatusCode,
    search: StatusCode,
    read: StatusCode,
    update: StatusCode,
    delete: StatusCode,
}

impl Reach {
    const EVERY_INTERACTION: Self = Self {
        create: StatusCode::CREATED,
        search: StatusCode::OK,
        read: StatusCode::OK,
        update: StatusCode::OK,
        delete: StatusCode::NO_CONTENT,
    };
    /// The App State page's scope, `cuds`, has no `r`: a read by id is refused.
    const ALL_BUT_READ: Self = Self {
        read: StatusCode::FORBIDDEN,
        ..Self::EVERY_INTERACTION
    };
    const SEARCH_AND_READ: Self = Self {
        search: StatusCode::OK,
        read: StatusCode::OK,
        ..Self::NONE
    };
    const NONE: Self = Self {
        create: StatusCode::FORBIDDEN,
        search: StatusCode::FORBIDDEN,
        read: StatusCode::FORBIDDEN,
        update: StatusCode::FORBIDDEN,
        delete: StatusCode::FORBIDDEN,
    };
}

/// What [`ANOTHER_CLIENT`] holding `scope` reaches of app state
/// [`STORING_CLIENT`] stored.
async fn reach_of(router: &Router, scope: &str) -> Reach {
    let storing_clients_token = format!("{STORING_CLIENT} system/*.cruds");
    let another_clients_token = format!("{ANOTHER_CLIENT} {scope}");
    let with_scope = || RequestParts {
        bearer_token: Some(&another_clients_token),
        ..RequestParts::default()
    };
    let stored = send(
        router,
        "POST",
        "/Basic",
        RequestParts {
            bearer_token: Some(&storing_clients_token),
            json: Some(app_state(HOME_SCREEN, None, "{}")),
            ..RequestParts::default()
        },
    )
    .await;
    assert_eq!(stored.status, StatusCode::CREATED);
    let id = stored.body["id"].as_str().expect("an id");
    let target = format!("/Basic/{id}");

    let create = send(
        router,
        "POST",
        "/Basic",
        RequestParts {
            json: Some(app_state(SETTINGS, None, "{}")),
            ..with_scope()
        },
    )
    .await;
    let search = send(
        router,
        "GET",
        &format!("/Basic?{}", code_parameter(HOME_SCREEN)),
        with_scope(),
    )
    .await;
    let read = send(router, "GET", &target, with_scope()).await;
    let update = send(
        router,
        "PUT",
        &target,
        RequestParts {
            if_match: Some(r#"W/"1""#),
            json: Some(with_id(app_state(HOME_SCREEN, None, "theirs now"), id)),
            ..with_scope()
        },
    )
    .await;
    let delete = send(router, "DELETE", &target, with_scope()).await;
    Reach {
        create: create.status,
        search: search.status,
        read: read.status,
        update: update.status,
        delete: delete.status,
    }
}

/// HFS gates `Basic` by SMART v2 scope like any other type, and nothing else
/// stands in front of it: state one client stored is reached by another
/// client's token on its scope alone, so a wildcard scope reaches every app's
/// state. These tokens name no patient, so a `patient/` scope reaches nothing,
/// and HFS refuses a scope narrowed to one state code (`?code=`) outright.
#[tokio::test]
async fn what_each_scope_reaches_of_another_client_s_state() {
    let (routers, _db) = build_routers(Some(Arc::new(ClientAndScopeAsToken)));
    let router = &routers.augmented_fhir_r4_router;
    let unauthenticated = get(router, "/Basic").await;
    assert_eq!(unauthenticated.status, StatusCode::UNAUTHORIZED);

    let mut reach_by_scope = Vec::new();
    for scope in [
        "system/*.cruds",
        "user/*.cruds",
        "system/*.rs",
        "system/Basic.cuds",
        "user/Basic.cuds",
        "user/Basic.cuds?code=https://launcher.example|home-screen",
        "patient/Basic.cuds",
        "system/Observation.rs",
    ] {
        reach_by_scope.push((scope, reach_of(router, scope).await));
    }

    assert_eq!(
        reach_by_scope,
        [
            ("system/*.cruds", Reach::EVERY_INTERACTION),
            ("user/*.cruds", Reach::EVERY_INTERACTION),
            ("system/*.rs", Reach::SEARCH_AND_READ),
            ("system/Basic.cuds", Reach::ALL_BUT_READ),
            ("user/Basic.cuds", Reach::ALL_BUT_READ),
            (
                "user/Basic.cuds?code=https://launcher.example|home-screen",
                Reach::NONE
            ),
            ("patient/Basic.cuds", Reach::NONE),
            ("system/Observation.rs", Reach::NONE),
        ]
    );
}
