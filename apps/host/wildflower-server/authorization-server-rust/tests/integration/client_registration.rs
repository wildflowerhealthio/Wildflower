//! Client registration at `/authorization/register` (RFC 7591) and each
//! client's configuration endpoint, `/authorization/register/{clientId}` (RFC
//! 7592): the Owner's bearer registers a public client, under the id it
//! presents or one minted for it, reads it back and deletes it with
//! everything it holds. A registration is never widened, narrowed or written
//! over a server-defined client here.

use wildflowerhealthio_authorization_server::domain::launch_context::LaunchContext;

use crate::common::*;

/// The id the catalog-style registrations below present.
const CATALOG_CLIENT_ID: &str = "catalog-app";

/// The FHIR server UI's client id, as `spin_up` configures it.
const FHIR_UI_CLIENT_ID: &str = "fhir-ui-client";

/// A catalog entry's client metadata for `client_id`: a public client
/// returning to the shared `https://app.example/cb` redirect.
fn catalog_metadata(client_id: &str) -> Value {
    serde_json::json!({
        "client_id": client_id,
        "redirect_uris": ["https://app.example/cb"],
        "grant_types": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_method": "none",
        "client_name": "Catalog App",
        "scope": "openid patient/*.rs",
        "software_id": "catalog-entry-1",
        "initiate_login_uri": "https://app.example/launch",
        "logo_uri": "https://app.example/logo.png",
    })
}

/// [`catalog_metadata`] for [`CATALOG_CLIENT_ID`] with `fields` added or
/// replaced.
fn catalog_metadata_with(fields: &Value) -> Value {
    let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
    for (field, value) in fields.as_object().expect("an object of fields") {
        metadata[field] = value.clone();
    }
    metadata
}

/// `POST /authorization/register` with `metadata`, as `token`.
async fn register(
    g: &AuthorizationServer,
    token: &str,
    metadata: &Value,
) -> axum::response::Response {
    g.router
        .clone()
        .oneshot(build_request(
            Request::post("/authorization/register")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json"),
            Body::from(metadata.to_string()),
        ))
        .await
        .expect("oneshot")
}

/// `GET` the configuration endpoint at `path`, as `token`.
async fn read_registration(
    g: &AuthorizationServer,
    token: &str,
    path: &str,
) -> axum::response::Response {
    g.router
        .clone()
        .oneshot(build_request(
            Request::get(path)
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot")
}

/// `DELETE /authorization/register/{client_id}`, as `token`.
async fn delete_registration(
    g: &AuthorizationServer,
    token: &str,
    client_id: &str,
) -> axum::response::Response {
    g.router
        .clone()
        .oneshot(build_request(
            Request::delete(format!("/authorization/register/{client_id}"))
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {token}")),
            Body::empty(),
        ))
        .await
        .expect("oneshot")
}

/// The `client_id` row as stored, if there is one.
fn stored_client(db: &TestDb, client_id: &str) -> Option<Client> {
    store_handle(db)
        .read(|tx| tx.client_by_id(client_id))
        .expect("read the client")
}

/// The path of a `registration_client_uri` this server answered with.
fn path_of(registration_client_uri: &Value) -> String {
    let uri = registration_client_uri
        .as_str()
        .expect("a registration_client_uri");
    uri.strip_prefix(SERVER_ORIGIN)
        .unwrap_or_else(|| panic!("{uri} is on the server's origin"))
        .to_owned()
}

/// A preassigned id is registered as presented: `201` with the stored
/// metadata in RFC 7591's shape, no secret and no registration access token,
/// and its `registration_client_uri` reads back the same body.
#[tokio::test]
async fn a_preassigned_client_id_is_registered_and_reads_back() {
    let (g, owner_token, db) = spin_up();

    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = body_json(res.into_body()).await;
    let stored = stored_client(&db, CATALOG_CLIENT_ID).expect("the client is stored");
    assert_eq!(
        registered,
        serde_json::json!({
            "client_id": CATALOG_CLIENT_ID,
            "client_id_issued_at": stored.registered_at.timestamp(),
            "redirect_uris": ["https://app.example/cb"],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
            "client_name": "Catalog App",
            "scope": "openid patient/*.rs",
            "software_id": "catalog-entry-1",
            "initiate_login_uri": "https://app.example/launch",
            "logo_uri": "https://app.example/logo.png",
            "registration_client_uri":
                format!("{SERVER_ORIGIN}/authorization/register/{CATALOG_CLIENT_ID}"),
        }),
    );
    assert_eq!(stored.kind, ClientKind::Public);
    assert_eq!(
        stored.registration_source,
        RegistrationSource::TrustedOnFirstUse
    );

    let res = read_registration(
        &g,
        &owner_token,
        &path_of(&registered["registration_client_uri"]),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await, registered);
}

/// A `client_id` that isn't a plain path segment is percent-encoded in its
/// `registration_client_uri`, and decoded again when that URI is read.
#[tokio::test]
async fn a_client_id_is_percent_encoded_in_its_configuration_endpoint() {
    let (g, owner_token, _db) = spin_up();

    let res = register(&g, &owner_token, &catalog_metadata("an app/v2")).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = body_json(res.into_body()).await;
    assert_eq!(
        registered["registration_client_uri"],
        format!("{SERVER_ORIGIN}/authorization/register/an%20app%2Fv2"),
    );

    let res = read_registration(
        &g,
        &owner_token,
        &path_of(&registered["registration_client_uri"]),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(body_json(res.into_body()).await["client_id"], "an app/v2");
}

/// A registered client signing in with its registered redirect and scopes
/// shows the Owner no change to its registration: the consent prompt reads
/// `registered`, not `new`.
#[tokio::test]
async fn a_registered_client_signs_in_with_no_registration_change() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(CATALOG_CLIENT_ID, "openid%20patient/Observation.rs"),
    )
    .await;
    let request_id = parked_request_id(&res);
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(
        consent["registration"],
        serde_json::json!({ "status": "registered" })
    );
    assert_eq!(consent["clientName"], "Catalog App");
}

/// Without a `client_id` the server mints one, 32 hex characters like the
/// seeded ids, and stores the client under it.
#[tokio::test]
async fn a_registration_without_a_client_id_is_given_one() {
    let (g, owner_token, db) = spin_up();
    let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
    metadata
        .as_object_mut()
        .expect("an object")
        .remove("client_id");

    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = body_json(res.into_body()).await;
    let client_id = registered["client_id"].as_str().expect("a minted id");
    assert_eq!(client_id.len(), 32);
    assert!(client_id.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(
        stored_client(&db, client_id).map(|client| client.name),
        Some("Catalog App".to_owned())
    );
    assert!(stored_client(&db, CATALOG_CLIENT_ID).is_none());
}

/// Registering again part of the metadata a migration seeded for an app, its
/// redirect and its scopes in another order, is `200`
/// and fills only the blank `software_id`: the seeded name, redirects, scopes
/// and everything else stay. Another `software_id` afterwards is refused.
#[tokio::test]
async fn re_registering_within_a_seeded_client_fills_only_its_software_id() {
    const WATCH_LIFTS: &str = "41525769337d543d1206bfcca47f2e99";
    let (g, owner_token, db) = spin_up();
    let seeded = stored_client(&db, WATCH_LIFTS).expect("a migration seeds WatchLifts");
    let mut scopes = seeded.allowed_scopes.clone();
    scopes.reverse();
    let metadata = serde_json::json!({
        "client_id": WATCH_LIFTS,
        "redirect_uris": [seeded.redirect_uris[0].as_str()],
        "grant_types": ["authorization_code"],
        "token_endpoint_auth_method": "none",
        "client_name": "Renamed",
        "scope": scopes.join(" "),
        "software_id": "watch-lifts-catalog-entry",
    });

    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::OK);
    let registered = body_json(res.into_body()).await;
    assert_eq!(registered["software_id"], "watch-lifts-catalog-entry");
    assert_eq!(registered["client_name"], seeded.name.as_str());
    let filled = Client {
        software_id: Some("watch-lifts-catalog-entry".to_owned()),
        ..seeded
    };
    assert_eq!(stored_client(&db, WATCH_LIFTS).as_ref(), Some(&filled));

    let mut repointed = metadata.clone();
    repointed["software_id"] = serde_json::json!("another-catalog-entry");
    let res = register(&g, &owner_token, &repointed).await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await["error"],
        "invalid_client_metadata"
    );
    assert_eq!(stored_client(&db, WATCH_LIFTS), Some(filled));
}

/// Presenting part of a seeded client's registration under another name
/// cannot rename it: a client named for real keeps its name. A placeholder
/// name, the `client_id` that trust on first use gives, is replaced.
#[tokio::test]
async fn a_real_name_is_never_replaced_but_a_placeholder_is() {
    const WATCH_LIFTS: &str = "41525769337d543d1206bfcca47f2e99";
    let (g, owner_token, db) = spin_up();
    let seeded = stored_client(&db, WATCH_LIFTS).expect("a migration seeds WatchLifts");
    let metadata = serde_json::json!({
        "client_id": WATCH_LIFTS,
        "redirect_uris": [seeded.redirect_uris[0].as_str()],
        "grant_types": ["authorization_code"],
        "token_endpoint_auth_method": "none",
        "client_name": "Plots",
        "scope": "openid",
    });
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(stored_client(&db, WATCH_LIFTS), Some(seeded));

    let mut unnamed = catalog_metadata(CATALOG_CLIENT_ID);
    unnamed
        .as_object_mut()
        .expect("an object")
        .remove("client_name");
    let res = register(&g, &owner_token, &unnamed).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert_eq!(
        body_json(res.into_body()).await["client_name"],
        CATALOG_CLIENT_ID
    );
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        body_json(res.into_body()).await["client_name"],
        "Catalog App"
    );
}

/// A registration naming a stored client that steps outside its
/// registration, by a redirect, a scope its scopes don't cover or a grant
/// type, is `400 invalid_client_metadata`, and the row is left exactly as it
/// was. One inside it is `200` and leaves the row as it was too.
#[tokio::test]
async fn re_registering_other_metadata_is_refused_and_changes_nothing() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = stored_client(&db, CATALOG_CLIENT_ID).expect("stored");

    for (field, value) in [
        (
            "redirect_uris",
            serde_json::json!(["https://elsewhere.example/cb"]),
        ),
        (
            "redirect_uris",
            serde_json::json!(["https://app.example/cb", "https://elsewhere.example/cb"]),
        ),
        ("scope", serde_json::json!("openid patient/*.cruds")),
        ("scope", serde_json::json!("openid launch")),
        (
            "grant_types",
            serde_json::json!([
                "authorization_code",
                "refresh_token",
                "urn:ietf:params:oauth:grant-type:device_code"
            ]),
        ),
    ] {
        let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
        metadata["client_name"] = serde_json::json!("Renamed");
        metadata[field] = value.clone();
        let res = register(&g, &owner_token, &metadata).await;
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{field}: {value}");
        assert_eq!(
            body_json(res.into_body()).await["error"],
            "invalid_client_metadata",
            "{field}: {value}"
        );
        assert_eq!(
            stored_client(&db, CATALOG_CLIENT_ID).as_ref(),
            Some(&registered),
            "{field}: {value}"
        );
    }

    for (field, value) in [
        ("scope", serde_json::json!("openid")),
        ("scope", serde_json::json!("patient/Observation.rs")),
        ("grant_types", serde_json::json!(["authorization_code"])),
    ] {
        let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
        metadata[field] = value.clone();
        let res = register(&g, &owner_token, &metadata).await;
        assert_eq!(res.status(), StatusCode::OK, "{field}: {value}");
        assert_eq!(
            stored_client(&db, CATALOG_CLIENT_ID).as_ref(),
            Some(&registered),
            "{field}: {value}"
        );
    }
}

/// Only public clients are registered: a `token_endpoint_auth_method` other
/// than `none`, or none at all (RFC 7591's default is `client_secret_basic`),
/// is `400 invalid_client_metadata`, as is a `client_id`, `software_id` or
/// `client_name` too long or holding a control character, a `client_id` or
/// `client_name` holding a bidirectional formatting character, a `client_id`
/// that is a dot segment, an `initiate_login_uri` that isn't `https` or loopback
/// `http` without a fragment, a `logo_uri` that isn't `https`, a `scope` too
/// long, or a field of the wrong type; a
/// missing or malformed redirect URI, one in an app's own scheme, one with a
/// fragment, plain `http` to a host that isn't loopback, or more than 20 is
/// `400 invalid_redirect_uri`. Nothing is stored either way.
#[tokio::test]
async fn metadata_the_server_cannot_register_is_refused_with_the_rfc_codes() {
    let (g, owner_token, db) = spin_up();

    for (field, value, error) in [
        (
            "token_endpoint_auth_method",
            Some(serde_json::json!("client_secret_basic")),
            "invalid_client_metadata",
        ),
        (
            "token_endpoint_auth_method",
            Some(serde_json::json!("private_key_jwt")),
            "invalid_client_metadata",
        ),
        (
            "token_endpoint_auth_method",
            None,
            "invalid_client_metadata",
        ),
        (
            "grant_types",
            Some(serde_json::json!(["client_credentials"])),
            "invalid_client_metadata",
        ),
        (
            "client_id",
            Some(serde_json::json!(" ")),
            "invalid_client_metadata",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!([])),
            "invalid_redirect_uri",
        ),
        ("redirect_uris", None, "invalid_redirect_uri"),
        (
            "redirect_uris",
            Some(serde_json::json!(["/cb"])),
            "invalid_redirect_uri",
        ),
        (
            "initiate_login_uri",
            Some(serde_json::json!("http://app.example/launch")),
            "invalid_client_metadata",
        ),
        (
            "initiate_login_uri",
            Some(serde_json::json!("https://app.example/launch#top")),
            "invalid_client_metadata",
        ),
        (
            "initiate_login_uri",
            Some(serde_json::json!("javascript:alert(1)")),
            "invalid_client_metadata",
        ),
        (
            "logo_uri",
            Some(serde_json::json!("http://localhost/logo.png")),
            "invalid_client_metadata",
        ),
        (
            "logo_uri",
            Some(serde_json::json!("data:image/svg+xml,<svg/>")),
            "invalid_client_metadata",
        ),
        (
            "client_id",
            Some(serde_json::json!(".")),
            "invalid_client_metadata",
        ),
        (
            "client_id",
            Some(serde_json::json!("..")),
            "invalid_client_metadata",
        ),
        (
            "client_id",
            Some(serde_json::json!("app\u{202E}di")),
            "invalid_client_metadata",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!("https://app.example/cb")),
            "invalid_client_metadata",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(null)),
            "invalid_client_metadata",
        ),
        (
            "scope",
            Some(serde_json::json!(["openid"])),
            "invalid_client_metadata",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(["exampleapp://oauth_redirect"])),
            "invalid_redirect_uri",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(["ftp://app.example/cb"])),
            "invalid_redirect_uri",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(["https://app.example/cb#fragment"])),
            "invalid_redirect_uri",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(["http://app.example/cb"])),
            "invalid_redirect_uri",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!(["http://192.168.1.20/cb"])),
            "invalid_redirect_uri",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!([
                "https://app.example/cb",
                "http://localhost.example/cb"
            ])),
            "invalid_redirect_uri",
        ),
        (
            "client_id",
            Some(serde_json::json!("a".repeat(256))),
            "invalid_client_metadata",
        ),
        (
            "client_id",
            Some(serde_json::json!("app\nid")),
            "invalid_client_metadata",
        ),
        (
            "client_name",
            Some(serde_json::json!("n".repeat(101))),
            "invalid_client_metadata",
        ),
        (
            "client_name",
            Some(serde_json::json!("Catalog\u{7}App")),
            "invalid_client_metadata",
        ),
        (
            "client_name",
            Some(serde_json::json!("Catalog\u{202E}ppA")),
            "invalid_client_metadata",
        ),
        (
            "software_id",
            Some(serde_json::json!("s".repeat(256))),
            "invalid_client_metadata",
        ),
        (
            "software_id",
            Some(serde_json::json!("entry\tid")),
            "invalid_client_metadata",
        ),
        (
            "scope",
            Some(serde_json::json!("openid ".repeat(600))),
            "invalid_client_metadata",
        ),
        (
            "redirect_uris",
            Some(serde_json::json!((0..21)
                .map(|n| format!("https://app.example/cb{n}"))
                .collect::<Vec<_>>())),
            "invalid_redirect_uri",
        ),
    ] {
        let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
        let fields = metadata.as_object_mut().expect("an object");
        match &value {
            Some(value) => fields.insert(field.to_owned(), value.clone()),
            None => fields.remove(field),
        };
        let res = register(&g, &owner_token, &metadata).await;
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{field}: {value:?}");
        let body = body_json(res.into_body()).await;
        assert_eq!(body["error"], error, "{field}: {value:?}");
        assert!(body["error_description"].is_string(), "{field}: {value:?}");
        assert!(
            stored_client(&db, CATALOG_CLIENT_ID).is_none(),
            "{field}: {value:?}"
        );
    }
}

/// A body that isn't JSON is `400 invalid_client_metadata` in RFC 7591's
/// shape, like metadata of the wrong type.
#[tokio::test]
async fn a_body_that_is_not_json_is_refused_with_the_rfc_code() {
    let (g, owner_token, _db) = spin_up();
    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::post("/authorization/register")
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {owner_token}"))
                .header("content-type", "application/json"),
            Body::from("{"),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await["error"],
        "invalid_client_metadata"
    );
}

/// Metadata whose fields contradict each other is `400
/// invalid_client_metadata` (RFC 7591 §2.1), and nothing is stored: grant
/// types that never get a first token, response types the grant types don't
/// imply, or `offline_access` without the `refresh_token` grant type, whether
/// left out or sent without it.
#[tokio::test]
async fn an_inconsistent_registration_is_refused() {
    const DEVICE_CODE: &str = "urn:ietf:params:oauth:grant-type:device_code";
    let (g, owner_token, db) = spin_up();
    for inconsistent in [
        serde_json::json!({ "grant_types": [] }),
        serde_json::json!({ "grant_types": ["refresh_token"] }),
        serde_json::json!({ "response_types": ["token"] }),
        serde_json::json!({ "response_types": ["code", "token"] }),
        serde_json::json!({ "response_types": [] }),
        serde_json::json!({ "grant_types": [DEVICE_CODE], "response_types": ["code"] }),
        serde_json::json!({ "grant_types": null, "scope": "openid offline_access" }),
        serde_json::json!({
            "grant_types": ["authorization_code"],
            "scope": "openid offline_access",
        }),
    ] {
        let metadata = catalog_metadata_with(&inconsistent);
        let res = register(&g, &owner_token, &metadata).await;
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{inconsistent}");
        assert_eq!(
            body_json(res.into_body()).await["error"],
            "invalid_client_metadata",
            "{inconsistent}"
        );
        assert!(
            stored_client(&db, CATALOG_CLIENT_ID).is_none(),
            "{inconsistent}"
        );
    }
}

/// The response types the grant types imply are accepted, and answered
/// whether they were sent or not: `code` for a client that signs in through
/// the browser, none for one that only uses the device flow.
#[tokio::test]
async fn response_types_are_the_ones_the_grant_types_imply() {
    const DEVICE_CODE: &str = "urn:ietf:params:oauth:grant-type:device_code";
    let (g, owner_token, _db) = spin_up();
    for (client_id, consistent, response_types) in [
        (
            "browser-app",
            serde_json::json!({ "response_types": ["code"] }),
            serde_json::json!(["code"]),
        ),
        (
            "offline-app",
            serde_json::json!({ "scope": "openid offline_access" }),
            serde_json::json!(["code"]),
        ),
        (
            "device",
            serde_json::json!({ "grant_types": [DEVICE_CODE], "response_types": [] }),
            serde_json::json!([]),
        ),
        (
            "device-sending-none",
            serde_json::json!({ "grant_types": [DEVICE_CODE] }),
            serde_json::json!([]),
        ),
    ] {
        let mut metadata = catalog_metadata_with(&consistent);
        metadata["client_id"] = serde_json::json!(client_id);
        metadata["software_id"] = serde_json::json!(client_id);
        let res = register(&g, &owner_token, &metadata).await;
        assert_eq!(res.status(), StatusCode::CREATED, "{client_id}");
        assert_eq!(
            body_json(res.into_body()).await["response_types"],
            response_types,
            "{client_id}"
        );
    }
}

/// Metadata this server doesn't use is ignored, as RFC 7591 §2 requires: the
/// client is registered, and the answer doesn't repeat it.
#[tokio::test]
async fn unknown_metadata_is_ignored() {
    let (g, owner_token, _db) = spin_up();
    let metadata = catalog_metadata_with(&serde_json::json!({
        "policy_uri": "https://app.example/privacy",
        "contacts": ["support@app.example"],
        "example_extension": { "nested": true },
    }));
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = body_json(res.into_body()).await;
    for unknown in ["policy_uri", "contacts", "example_extension"] {
        assert!(registered.get(unknown).is_none(), "{unknown}");
    }
}

/// A registration that omits `grant_types` gets `authorization_code` alone,
/// RFC 7591 §2's default.
#[tokio::test]
async fn omitted_grant_types_are_authorization_code_alone() {
    let (g, owner_token, db) = spin_up();
    let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
    metadata
        .as_object_mut()
        .expect("an object")
        .remove("grant_types");
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert_eq!(
        body_json(res.into_body()).await["grant_types"],
        serde_json::json!(["authorization_code"])
    );
    assert_eq!(
        stored_client(&db, CATALOG_CLIENT_ID).map(|client| client.allowed_grant_types),
        Some(vec![AllowedGrantType::AuthorizationCode])
    );
}

/// `PUT` on a configuration endpoint is `405`: a registration is never
/// updated (RFC 7592 §2.2 is optional).
#[tokio::test]
async fn updating_a_registration_is_method_not_allowed() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = stored_client(&db, CATALOG_CLIENT_ID);

    let res = g
        .router
        .clone()
        .oneshot(build_request(
            Request::put(format!("/authorization/register/{CATALOG_CLIENT_ID}"))
                .header("host", "127.0.0.1")
                .header("authorization", format!("Bearer {owner_token}"))
                .header("content-type", "application/json"),
            Body::from(catalog_metadata(CATALOG_CLIENT_ID).to_string()),
        ))
        .await
        .expect("oneshot");
    assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(stored_client(&db, CATALOG_CLIENT_ID), registered);
}

/// Every answer of the registration routes is `Cache-Control: no-store`, as
/// RFC 7591 §3.2.1 and RFC 7592 §3 show theirs: a client created, one already
/// registered, a refusal, a read and a delete.
#[tokio::test]
async fn registration_responses_are_cache_suppressed() {
    let (g, owner_token, _db) = spin_up();
    let metadata = catalog_metadata(CATALOG_CLIENT_ID);
    let path = format!("/authorization/register/{CATALOG_CLIENT_ID}");

    let created = register(&g, &owner_token, &metadata).await;
    assert_eq!(created.status(), StatusCode::CREATED);
    assert_cache_suppressed(&created, "a created client");
    let already_registered = register(&g, &owner_token, &metadata).await;
    assert_eq!(already_registered.status(), StatusCode::OK);
    assert_cache_suppressed(&already_registered, "an already registered client");
    let refused = register(&g, &owner_token, &serde_json::json!({})).await;
    assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
    assert_cache_suppressed(&refused, "a refused registration");
    let read = read_registration(&g, &owner_token, &path).await;
    assert_eq!(read.status(), StatusCode::OK);
    assert_cache_suppressed(&read, "a read registration");
    let deleted = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
    assert_cache_suppressed(&deleted, "a deleted client");
}

/// Each registration route is behind the session gate: without a token, a
/// `401`, and nothing is written.
#[tokio::test]
async fn each_registration_route_refuses_a_request_without_a_token() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = stored_client(&db, CATALOG_CLIENT_ID);
    let configuration_endpoint = format!("/authorization/register/{CATALOG_CLIENT_ID}");

    for (request, body) in [
        (
            Request::post("/authorization/register").header("content-type", "application/json"),
            Body::from(catalog_metadata("another-app").to_string()),
        ),
        (Request::get(&configuration_endpoint), Body::empty()),
        (Request::delete(&configuration_endpoint), Body::empty()),
    ] {
        let request = build_request(request.header("host", "127.0.0.1"), body);
        let route = format!("{} {}", request.method(), request.uri());
        let res = g.router.clone().oneshot(request).await.expect("oneshot");
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{route}");
    }
    assert!(stored_client(&db, "another-app").is_none());
    assert_eq!(stored_client(&db, CATALOG_CLIENT_ID), registered);
}

/// An access token the client was issued at `/oauth/token` passes the gate
/// until the client is deleted, and is a `401` afterwards, even once the id is
/// registered again.
#[tokio::test]
async fn a_deleted_clients_access_token_is_refused() {
    let (g, owner_token, db) = spin_up();
    let metadata = catalog_metadata(CATALOG_CLIENT_ID);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    plant_authorization_code(
        &store_handle(&db),
        &db.paired_browser_sid,
        CATALOG_CLIENT_ID,
        &Url::parse("https://app.example/cb").expect("a redirect"),
        &["wildflower/Grant.r"],
        "code",
        Utc::now() + Duration::minutes(1),
    );
    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=authorization_code&client_id=catalog-app&code=code&\
         code_verifier=verifierverifierverifierverifierverifierabc&\
         redirect_uri=https%3A%2F%2Fapp.example%2Fcb",
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let access_token = body_json(res.into_body()).await["access_token"]
        .as_str()
        .expect("an access token")
        .to_owned();
    let gate_status = || async {
        g.router
            .clone()
            .oneshot(owner_grants_probe(&access_token))
            .await
            .expect("oneshot")
            .status()
    };
    assert_eq!(gate_status().await, StatusCode::OK);

    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);
    assert_eq!(gate_status().await, StatusCode::UNAUTHORIZED);

    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert_eq!(gate_status().await, StatusCode::UNAUTHORIZED);
}

/// A deleted client can still ask at `/oauth/authorize`, where RFC 7592 §2.3
/// has its id refused: trust on first use sends the request to the Owner as a
/// `new` app's, with nothing of the deleted registration, and no code is
/// issued without their approval.
#[tokio::test]
async fn a_deleted_client_reaches_the_owner_as_a_new_app() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    authorize_and_approve(
        &g,
        &owner_token,
        &db.paired_browser_token,
        CATALOG_CLIENT_ID,
        "openid",
        r#"{"approvedScopes":["openid"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#,
    )
    .await;
    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &authorize_query(CATALOG_CLIENT_ID, "openid"),
    )
    .await;
    let consent = get_oauth_consent(&g, &owner_token, &parked_request_id(&res)).await;
    assert_eq!(
        consent["registration"],
        serde_json::json!({ "status": "new" })
    );
    assert_eq!(consent["clientName"], CATALOG_CLIENT_ID);
    assert!(stored_client(&db, CATALOG_CLIENT_ID).is_none());
}

/// A disable goes with the client it was set on: a disabled client deleted
/// and registered again is enabled.
#[tokio::test]
async fn a_client_registered_again_is_not_disabled() {
    let (g, owner_token, db) = spin_up();
    let metadata = catalog_metadata(CATALOG_CLIENT_ID);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    disable_client(&g, &owner_token, CATALOG_CLIENT_ID, Utc::now()).await;
    let is_disabled = || {
        stored_client(&db, CATALOG_CLIENT_ID)
            .expect("stored")
            .disabled_at
            .is_some()
    };
    assert!(is_disabled());
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(is_disabled(), "registering alone leaves the disable");

    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert!(!is_disabled());
}

/// Deleting a client ends everything it holds: its grant and the launch bound
/// to it are deleted, its refresh token is refused at `/oauth/token` (the client is unknown there
/// now), its access tokens fall under its revocation epoch, and its
/// configuration endpoint is a `404`.
#[tokio::test]
async fn deleting_a_client_ends_its_grants_and_tokens() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    authorize_and_approve(
        &g,
        &owner_token,
        &db.paired_browser_token,
        CATALOG_CLIENT_ID,
        "openid",
        r#"{"approvedScopes":["openid"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":false,"acknowledgedPatientAccessWidening":false}"#,
    )
    .await;
    let store = store_handle(&db);
    let grants_of_client = || {
        store
            .read(|tx| tx.all_grants())
            .expect("read grants")
            .into_iter()
            .filter(|grant| grant.client_id() == CATALOG_CLIENT_ID)
            .count()
    };
    assert_eq!(grants_of_client(), 1, "the approval recorded a grant");
    plant_refresh_token(
        &store,
        "catalog-refresh",
        CATALOG_CLIENT_ID,
        Utc::now() + Duration::days(7),
    );

    store
        .write(|tx| {
            tx.insert_launch_context(&LaunchContext::for_client(
                "catalog-launch".to_owned(),
                CATALOG_CLIENT_ID,
                Some("patient-1".to_owned()),
                Utc::now(),
            ))
        })
        .expect("plant a launch bound to the client");

    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    assert_eq!(grants_of_client(), 0, "the grant is gone");
    assert_eq!(
        store
            .read(|tx| tx.launch_context_by_nonce("catalog-launch"))
            .expect("read the launch"),
        None,
        "the launch bound to the client is gone"
    );
    assert!(stored_client(&db, CATALOG_CLIENT_ID).is_none());
    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=refresh_token&refresh_token=catalog-refresh&client_id=catalog-app",
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_client");
    let (_token, family) = store
        .read(|tx| tx.refresh_token_with_family_by_hash(&token_storage_hash("catalog-refresh")))
        .expect("read the family")
        .expect("the family row is kept");
    assert!(family.expires_at <= Utc::now(), "the family has ended");
    assert!(
        revocation_store_handle(&db)
            .is_revoked(
                None,
                Some(Utc::now() - Duration::minutes(1)),
                CATALOG_CLIENT_ID
            )
            .expect("read the revocation store"),
        "an access token issued before the delete is revoked"
    );
    let res = read_registration(
        &g,
        &owner_token,
        &format!("/authorization/register/{CATALOG_CLIENT_ID}"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "error": "ClientNotFound", "clientId": CATALOG_CLIENT_ID }),
    );
    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(
        res.status(),
        StatusCode::NOT_FOUND,
        "a second delete misses"
    );
}

/// The clients the server defines can be read here, but a registration
/// naming one or a delete of one is `403 ServerDefinedClient`, and the row
/// stays as it was.
#[tokio::test]
async fn a_server_defined_client_is_read_but_never_registered_over_or_deleted() {
    let (g, owner_token, db) = spin_up();

    for client_id in [
        WILDFLOWER_HOST_APP_CLIENT_ID,
        BROWSER_SESSION_CLIENT_ID,
        FHIR_UI_CLIENT_ID,
    ] {
        let seeded = stored_client(&db, client_id).expect("seeded at boot");
        let refused = serde_json::json!({ "error": "ServerDefinedClient", "clientId": client_id });

        let res = register(&g, &owner_token, &catalog_metadata(client_id)).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{client_id}");
        assert_eq!(body_json(res.into_body()).await, refused);
        let res = delete_registration(&g, &owner_token, client_id).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{client_id}");
        assert_eq!(body_json(res.into_body()).await, refused);
        assert_eq!(stored_client(&db, client_id), Some(seeded), "{client_id}");

        let res = read_registration(
            &g,
            &owner_token,
            &format!("/authorization/register/{client_id}"),
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{client_id}");
    }
}

/// The sign-in request of `client_id`, asking for `scope_query` and
/// returning to `redirect_uri`.
fn sign_in_query(client_id: &str, scope_query: &str, redirect_uri: &str) -> String {
    let challenge = compute_code_challenge(CODE_VERIFIER);
    let redirect_uri: String =
        url::form_urlencoded::byte_serialize(redirect_uri.as_bytes()).collect();
    format!(
        "response_type=code&code_challenge_method=S256&client_id={client_id}&\
         scope={scope_query}&code_challenge={challenge}&redirect_uri={redirect_uri}&state=xyz"
    )
}

/// Part of what the launcher asks for: all within its registration, and all
/// held by [`TestDb::paired_browser_token`]'s session.
const LAUNCHER_SCOPE_QUERY: &str = "launch%20wildflower/launch%20system/*.cruds";

/// The redirect the launcher at [`LAUNCHER_URL`] presents: the folder of its
/// path, which has no trailing slash.
const LAUNCHER_ROOT: &str = "https://apps.test/";

/// The redirect the Authorization app at [`AUTHORIZATION_URL`] presents.
const AUTHORIZATION_APP_ROOT: &str = "https://manage.test/authorization/";

/// Load `res`'s parked consent and return its registration verdict.
async fn registration_verdict(
    g: &AuthorizationServer,
    owner_token: &str,
    res: &axum::response::Response,
) -> Value {
    let request_id = parked_request_id(res);
    get_oauth_consent(g, owner_token, &request_id).await["registration"].clone()
}

/// A fresh server defines a client for the launcher and the Authorization
/// app it is configured with: each returns only to the folder of its app's
/// page and allows exactly the app's scopes, in place of the redirects the
/// migrations seed, and is trusted on first use.
#[tokio::test]
async fn a_server_defines_its_launcher_s_and_authorization_app_s_clients() {
    let (_g, _owner_token, db) = spin_up();

    for (client_id, root) in [
        (LAUNCHER_CLIENT_ID, LAUNCHER_ROOT),
        (AUTHORIZATION_APP_CLIENT_ID, AUTHORIZATION_APP_ROOT),
    ] {
        let defined = stored_client(&db, client_id).expect("ensured at boot");
        assert_eq!(
            (
                defined.redirect_uris,
                defined.registration_source,
                defined.disabled_at
            ),
            (
                vec![Url::parse(root).expect("a redirect")],
                RegistrationSource::TrustedOnFirstUse,
                None
            ),
            "{client_id}"
        );
    }
}

/// The clients the host ensures can be read here, but a registration naming
/// one or a delete of one is `403 HostEnsuredClient`, with or without a row,
/// and a disable is `409 EssentialClient`. The row stays as it was, a boot
/// puts back a row removed by hand, and the launcher still signs in
/// afterwards with no registration change.
#[tokio::test]
async fn a_host_ensured_client_is_never_registered_over_deleted_or_disabled() {
    let (g, owner_token, db) = spin_up();

    for client_id in [LAUNCHER_CLIENT_ID, AUTHORIZATION_APP_CLIENT_ID] {
        let ensured = stored_client(&db, client_id).expect("ensured at boot");
        let refused = serde_json::json!({ "error": "HostEnsuredClient", "clientId": client_id });

        let res = register(&g, &owner_token, &catalog_metadata(client_id)).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{client_id}");
        assert_eq!(body_json(res.into_body()).await, refused);
        let res = delete_registration(&g, &owner_token, client_id).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{client_id}");
        assert_eq!(body_json(res.into_body()).await, refused);
        let res = disable_client(&g, &owner_token, client_id, Utc::now()).await;
        assert_eq!(res.status(), StatusCode::CONFLICT, "{client_id}");
        assert_eq!(
            body_json(res.into_body()).await,
            serde_json::json!({ "error": "EssentialClient", "clientId": client_id })
        );
        assert_eq!(stored_client(&db, client_id), Some(ensured), "{client_id}");

        let res = read_registration(
            &g,
            &owner_token,
            &format!("/authorization/register/{client_id}"),
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{client_id}");

        assert!(store_handle(&db)
            .write(|tx| tx.delete_client(client_id))
            .expect("remove the row by hand"));
        let res = delete_registration(&g, &owner_token, client_id).await;
        assert_eq!(
            res.status(),
            StatusCode::FORBIDDEN,
            "{client_id}: refused with no row, not 404"
        );
        assert_eq!(body_json(res.into_body()).await, refused);
    }

    let g = restart(&db, &[]);
    for client_id in [LAUNCHER_CLIENT_ID, AUTHORIZATION_APP_CLIENT_ID] {
        assert!(stored_client(&db, client_id).is_some(), "{client_id}");
    }
    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &sign_in_query(LAUNCHER_CLIENT_ID, LAUNCHER_SCOPE_QUERY, LAUNCHER_ROOT),
    )
    .await;
    assert_eq!(
        registration_verdict(&g, &owner_token, &res).await,
        serde_json::json!({ "status": "registered" })
    );
}

/// A row stored disabled, as one disabled before these clients were
/// essential, is enabled at the next boot, and the launcher signs in again.
#[tokio::test]
async fn a_disabled_host_ensured_client_is_enabled_at_boot() {
    let (_g, owner_token, db) = spin_up();
    for client_id in [LAUNCHER_CLIENT_ID, AUTHORIZATION_APP_CLIENT_ID] {
        assert!(store_handle(&db)
            .write(|tx| tx.set_client_disabled(client_id, Some(Utc::now())))
            .expect("disable the row by hand"));
    }

    let g = restart(&db, &[]);
    for client_id in [LAUNCHER_CLIENT_ID, AUTHORIZATION_APP_CLIENT_ID] {
        assert_eq!(
            stored_client(&db, client_id).map(|client| client.disabled_at),
            Some(None),
            "{client_id}"
        );
    }
    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &sign_in_query(LAUNCHER_CLIENT_ID, LAUNCHER_SCOPE_QUERY, LAUNCHER_ROOT),
    )
    .await;
    assert_eq!(
        registration_verdict(&g, &owner_token, &res).await,
        serde_json::json!({ "status": "registered" })
    );
}

/// The Owner's list carries the catalog entry, launch address and logo a
/// client was registered with, and why the server keeps each client the registration endpoint refuses,
/// named as the refusal names it, whether or not the client is essential (the
/// FHIR server UI's is kept but not essential). A client with neither, such as
/// a SMART app the migrations seed, carries both as `null`.
#[tokio::test]
async fn the_list_names_each_client_s_software_id_and_why_the_server_keeps_it() {
    let (g, owner_token, _db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);

    let clients = listed_clients(&g, &owner_token).await;
    let listed = |client_id: &str| {
        find_client(&clients, client_id).unwrap_or_else(|| panic!("{client_id} is listed"))
    };
    let registered = listed(CATALOG_CLIENT_ID);
    assert_eq!(
        registered,
        &serde_json::json!({
            "clientId": CATALOG_CLIENT_ID,
            "name": "Catalog App",
            "kind": "public",
            "redirectUris": ["https://app.example/cb"],
            "allowedScopes": ["openid", "patient/*.rs"],
            "allowedGrantTypes": ["authorization_code", "refresh_token"],
            "registeredAt": registered["registeredAt"],
            "disabledAt": null,
            "softwareId": "catalog-entry-1",
            "initiateLoginUri": "https://app.example/launch",
            "logoUri": "https://app.example/logo.png",
            "essential": false,
            "kept": null,
            "refreshPolicy": registered["refreshPolicy"],
        }),
    );
    let launcher = listed(LAUNCHER_CLIENT_ID);
    assert_eq!(
        launcher,
        &serde_json::json!({
            "clientId": LAUNCHER_CLIENT_ID,
            "name": "Wildflower Launcher",
            "kind": "public",
            "redirectUris": ["https://apps.test/"],
            "allowedScopes": [
                "launch",
                "launch/patient",
                "wildflower/launch",
                "system/*.cruds",
                "wildflower/*.cruds",
            ],
            "allowedGrantTypes": ["authorization_code", "refresh_token"],
            "registeredAt": launcher["registeredAt"],
            "disabledAt": null,
            "softwareId": null,
            "essential": true,
            "kept": "host_ensured",
            "refreshPolicy": {
                "idleTtlSeconds": 7_200,
                "maxTtlSeconds": null,
                "endsWithBrowserSession": true,
            },
        }),
    );
    for (client_id, essential, kept) in [
        (WILDFLOWER_HOST_APP_CLIENT_ID, true, "server_defined"),
        (BROWSER_SESSION_CLIENT_ID, true, "server_defined"),
        (FHIR_UI_CLIENT_ID, false, "server_defined"),
        (LAUNCHER_CLIENT_ID, true, "host_ensured"),
        (AUTHORIZATION_APP_CLIENT_ID, true, "host_ensured"),
    ] {
        let client = listed(client_id);
        assert_eq!(
            (
                client.get("essential"),
                client.get("kept"),
                client.get("softwareId")
            ),
            (
                Some(&Value::from(essential)),
                Some(&Value::from(kept)),
                Some(&Value::Null)
            ),
            "{client_id}"
        );
    }
    let seeded_app = listed("41525769337d543d1206bfcca47f2e99");
    assert_eq!(
        (seeded_app.get("kept"), seeded_app.get("softwareId")),
        (Some(&Value::Null), Some(&Value::Null))
    );
}

/// A copy of the launcher served elsewhere, such as a PR preview, signs in
/// under the same client: its new redirect reaches the Owner with a
/// warning, and approving it adds the redirect to the row until the next
/// boot. After a restart the preview gets the warning again, and no code
/// without the Owner, though a standing grant for it remains. A restart
/// with another launcher and Authorization app configured defines each row
/// for the new page alone.
#[tokio::test]
async fn a_launcher_preview_is_approved_with_a_warning_until_the_next_boot() {
    const PREVIEW_ROOT: &str = "https://apps.test/launcher/pr-7/";
    let (g, owner_token, db) = spin_up();
    let defined = stored_client(&db, LAUNCHER_CLIENT_ID).expect("the launcher's client");
    let preview_sign_in = sign_in_query(LAUNCHER_CLIENT_ID, LAUNCHER_SCOPE_QUERY, PREVIEW_ROOT);
    let preview_is_new = serde_json::json!({
        "status": "changed",
        "redirectUriIsNew": true,
        "newScopes": [],
    });

    let res = get_authorize(&g.router, &db.paired_browser_token, &preview_sign_in).await;
    let request_id = parked_request_id(&res);
    let consent = get_oauth_consent(&g, &owner_token, &request_id).await;
    assert_eq!(consent["registration"], preview_is_new);
    let res = approve_oauth_consent(
        &g,
        &owner_token,
        &request_id,
        r#"{"approvedScopes":["launch","wildflower/launch","system/*.cruds"],"patientLimit":{"kind":"patients","ids":[]},"acknowledgedRegistrationChange":true,"acknowledgedPatientAccessWidening":false}"#
            .to_owned(),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(stored_client(&db, LAUNCHER_CLIENT_ID)
        .expect("the launcher's client")
        .redirect_uris
        .contains(&Url::parse(PREVIEW_ROOT).expect("a redirect")));

    let g = restart(&db, &[]);
    assert_eq!(
        stored_client(&db, LAUNCHER_CLIENT_ID),
        Some(defined),
        "the boot drops the approved preview"
    );
    let preview_grant = store_handle(&db)
        .read(|tx| {
            tx.grant_by_client_and_redirect(
                LAUNCHER_CLIENT_ID,
                &Url::parse(PREVIEW_ROOT).expect("a redirect"),
            )
        })
        .expect("read the grant");
    assert!(preview_grant.is_some(), "the standing grant remains");
    let res = get_authorize(&g.router, &db.paired_browser_token, &preview_sign_in).await;
    assert_eq!(
        registration_verdict(&g, &owner_token, &res).await,
        preview_is_new,
        "parked for the Owner again, with the warning"
    );

    restart_with_host_app_urls(
        &db,
        &[],
        &HostAppUrls {
            launcher_url: "https://other-launcher.test/",
            authorization_url: "https://manage.test/team/authorization/index.html?iss=x",
        },
    );
    for (client_id, root) in [
        (LAUNCHER_CLIENT_ID, "https://other-launcher.test/"),
        (
            AUTHORIZATION_APP_CLIENT_ID,
            "https://manage.test/team/authorization/",
        ),
    ] {
        assert_eq!(
            stored_client(&db, client_id).map(|client| client.redirect_uris),
            Some(vec![Url::parse(root).expect("a redirect")]),
            "{client_id}"
        );
    }
}

/// The Authorization app at a page under a sub-path, opened with a query,
/// signs in from the folder of that page with no registration change.
#[tokio::test]
async fn the_authorization_app_signs_in_from_a_sub_path_with_no_change() {
    const AUTHORIZATION_APP_PAGE: &str = "https://manage.test/team/authorization/?iss=x";
    let (_g, owner_token, db) = spin_up();
    let g = restart_with_host_app_urls(
        &db,
        &[],
        &HostAppUrls {
            launcher_url: LAUNCHER_URL,
            authorization_url: AUTHORIZATION_APP_PAGE,
        },
    );

    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &sign_in_query(
            AUTHORIZATION_APP_CLIENT_ID,
            "openid",
            "https://manage.test/team/authorization/",
        ),
    )
    .await;
    assert_eq!(
        registration_verdict(&g, &owner_token, &res).await,
        serde_json::json!({ "status": "registered" })
    );
    let res = get_authorize(
        &g.router,
        &db.paired_browser_token,
        &sign_in_query(
            AUTHORIZATION_APP_CLIENT_ID,
            "openid",
            AUTHORIZATION_APP_ROOT,
        ),
    )
    .await;
    assert_eq!(
        registration_verdict(&g, &owner_token, &res).await["redirectUriIsNew"],
        true,
        "the app's earlier page is no longer registered"
    );
}

/// Registering takes `wildflower/Client.c`, reading `wildflower/Client.r` and
/// deleting `wildflower/Client.d`. The scope gate runs before the handler, so
/// a refused caller writes nothing.
#[tokio::test]
async fn each_registration_route_takes_its_own_client_scope() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let registered = stored_client(&db, CATALOG_CLIENT_ID).expect("stored");
    let grants_reader = mint_scoped_token(&db, &["wildflower/Grant.r"]);
    let clients_reader = mint_scoped_token(&db, &["wildflower/Client.r"]);
    let missing_scopes = |scope: &str| serde_json::json!([scope]);

    let res = register(&g, &clients_reader, &catalog_metadata("another-app")).await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        body_json(res.into_body()).await["missingScopes"],
        missing_scopes("wildflower/Client.c")
    );
    assert!(stored_client(&db, "another-app").is_none());

    let res = read_registration(
        &g,
        &grants_reader,
        &format!("/authorization/register/{CATALOG_CLIENT_ID}"),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        body_json(res.into_body()).await["missingScopes"],
        missing_scopes("wildflower/Client.r")
    );

    let res = delete_registration(&g, &clients_reader, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        body_json(res.into_body()).await["missingScopes"],
        missing_scopes("wildflower/Client.d")
    );
    assert_eq!(stored_client(&db, CATALOG_CLIENT_ID), Some(registered));
}

/// The longest `client_id`, `client_name` and `software_id`, and the most
/// redirect URIs, the endpoint takes are registered.
#[tokio::test]
async fn the_largest_metadata_within_the_limits_is_registered() {
    let (g, owner_token, db) = spin_up();
    let client_id = "a".repeat(255);
    let mut metadata = catalog_metadata(&client_id);
    metadata["client_name"] = serde_json::json!("n".repeat(100));
    metadata["software_id"] = serde_json::json!("s".repeat(255));
    metadata["redirect_uris"] = serde_json::json!((0..20)
        .map(|n| format!("https://app.example/cb{n}"))
        .collect::<Vec<_>>());
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert!(stored_client(&db, &client_id).is_some());
}

/// Delete, then register the same id again, as removing and adding an app
/// does: the authorization code issued before the delete is refused, though
/// the id is registered again.
#[tokio::test]
async fn a_code_issued_before_a_delete_is_refused_after_re_registering() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    plant_authorization_code(
        &store_handle(&db),
        &db.paired_browser_sid,
        CATALOG_CLIENT_ID,
        &Url::parse("https://app.example/cb").expect("a redirect"),
        &["openid"],
        "code-before-delete",
        Utc::now() + Duration::minutes(1),
    );

    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);

    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=authorization_code&client_id=catalog-app&code=code-before-delete&\
         code_verifier=verifierverifierverifierverifierverifierabc&\
         redirect_uri=https%3A%2F%2Fapp.example%2Fcb",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_grant");
}

/// Delete, then register the same id again: a device request the Owner
/// approved before the delete is refused, though the id is registered again.
#[tokio::test]
async fn a_device_request_approved_before_a_delete_is_refused_after_re_registering() {
    let (g, owner_token, db) = spin_up();
    let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
    metadata["grant_types"] = serde_json::json!(["urn:ietf:params:oauth:grant-type:device_code"]);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    plant_device_request(
        &store_handle(&db),
        CATALOG_CLIENT_ID,
        "device-before-delete",
        &["openid"],
        RequestStatus::Approved,
        Utc::now() + Duration::minutes(5),
    );

    let res = delete_registration(&g, &owner_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::NO_CONTENT);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);

    let res = post_form(
        &g.router,
        "/oauth/token",
        "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&\
         client_id=catalog-app&device_code=device-before-delete",
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(res.into_body()).await["error"], "invalid_grant");
}

/// A caller can't delete the client its own token was issued to: `403
/// OwnClient`, and the client stays.
#[tokio::test]
async fn a_caller_cannot_delete_its_own_client() {
    let (g, owner_token, db) = spin_up();
    let res = register(&g, &owner_token, &catalog_metadata(CATALOG_CLIENT_ID)).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let own_token = mint_client_token(&db, CATALOG_CLIENT_ID, &["wildflower/Client.d"]);

    let res = delete_registration(&g, &own_token, CATALOG_CLIENT_ID).await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        body_json(res.into_body()).await,
        serde_json::json!({ "error": "OwnClient", "clientId": CATALOG_CLIENT_ID }),
    );
    assert!(stored_client(&db, CATALOG_CLIENT_ID).is_some());
}

/// A plain `http` redirect is registered only to a loopback host:
/// `localhost`, an address in `127.0.0.0/8`, or `[::1]`.
#[tokio::test]
async fn a_loopback_http_redirect_is_registered() {
    let (g, owner_token, db) = spin_up();
    let mut metadata = catalog_metadata(CATALOG_CLIENT_ID);
    metadata["redirect_uris"] = serde_json::json!([
        "http://localhost:5173/",
        "http://127.0.0.1:8080/cb",
        "http://127.20.0.9/cb",
        "http://[::1]:3000/cb",
        "https://app.example/cb",
    ]);
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    assert_eq!(
        body_json(res.into_body()).await["redirect_uris"],
        metadata["redirect_uris"]
    );
    assert!(stored_client(&db, CATALOG_CLIENT_ID).is_some());
}
