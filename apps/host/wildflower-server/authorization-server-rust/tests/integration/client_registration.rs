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
    })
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
            "token_endpoint_auth_method": "none",
            "client_name": "Catalog App",
            "scope": "openid patient/*.rs",
            "software_id": "catalog-entry-1",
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

/// Registering again part of the metadata a migration seeded for a catalog
/// app, one of its two redirects and its scopes in another order, is `200`
/// and fills only the blank `software_id`: the seeded name, redirects, scopes
/// and everything else stay. Another `software_id` afterwards is refused.
#[tokio::test]
async fn re_registering_within_a_seeded_client_fills_only_its_software_id() {
    const MEDICATIONS: &str = "9769f8b274370708d0d3ebb2e3e59b7c";
    let (g, owner_token, db) = spin_up();
    let seeded = stored_client(&db, MEDICATIONS).expect("a migration seeds Medications");
    let mut scopes = seeded.allowed_scopes.clone();
    scopes.reverse();
    let metadata = serde_json::json!({
        "client_id": MEDICATIONS,
        "redirect_uris": [seeded.redirect_uris[0].as_str()],
        "grant_types": ["authorization_code"],
        "token_endpoint_auth_method": "none",
        "client_name": "Renamed",
        "scope": scopes.join(" "),
        "software_id": "medications-catalog-entry",
    });

    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::OK);
    let registered = body_json(res.into_body()).await;
    assert_eq!(registered["software_id"], "medications-catalog-entry");
    assert_eq!(registered["client_name"], seeded.name.as_str());
    let filled = Client {
        software_id: Some("medications-catalog-entry".to_owned()),
        ..seeded
    };
    assert_eq!(stored_client(&db, MEDICATIONS).as_ref(), Some(&filled));

    let mut repointed = metadata.clone();
    repointed["software_id"] = serde_json::json!("another-catalog-entry");
    let res = register(&g, &owner_token, &repointed).await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(res.into_body()).await["error"],
        "invalid_client_metadata"
    );
    assert_eq!(stored_client(&db, MEDICATIONS), Some(filled));
}

/// Presenting part of the Launcher's own registration under another name
/// cannot rename it: a client named for real keeps its name. A placeholder
/// name, the `client_id` that trust on first use gives, is replaced.
#[tokio::test]
async fn a_real_name_is_never_replaced_but_a_placeholder_is() {
    const LAUNCHER: &str = "03a513940b52f8c2649a5366d1a26d19";
    let (g, owner_token, db) = spin_up();
    let seeded = stored_client(&db, LAUNCHER).expect("a migration seeds the Launcher");
    let metadata = serde_json::json!({
        "client_id": LAUNCHER,
        "redirect_uris": [seeded.redirect_uris[0].as_str()],
        "grant_types": ["authorization_code"],
        "token_endpoint_auth_method": "none",
        "client_name": "Medications",
        "scope": "launch",
    });
    let res = register(&g, &owner_token, &metadata).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(stored_client(&db, LAUNCHER), Some(seeded));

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
/// `client_name` too long or holding a control character, a `client_name`
/// holding a bidirectional formatting character, or a `scope` too long; a
/// missing or malformed redirect URI, one with a fragment, plain `http` to a
/// host that isn't loopback, or more than 20 is `400 invalid_redirect_uri`.
/// Nothing is stored either way.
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
        r#"{"approvedScopes":["openid"],"acknowledgedRegistrationChange":false}"#,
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
