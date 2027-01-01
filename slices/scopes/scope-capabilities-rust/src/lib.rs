//! Scope-gated capability extractors — the reusable core of the **default-safe**
//! authorization pattern, and the enforcement half of the scope system (the
//! grammar half is `scopes-rust`, this crate's sibling in the scopes slice). The
//! pattern originated on the authorization server's `/authorization` surface; the copy-this-pattern
//! recipe is `docs/Authorization/Scope-Gated Endpoints How-To.md`.
//!
//! The shape a slice adopts:
//!
//! 1. An authN middleware verifies the caller once and inserts a value carrying
//!    the caller's scope claim into the request extensions — either the slice's
//!    own claims type (implementing [`GrantedScopes`]) or the ready-made
//!    [`ScopeClaims`].
//! 2. Each data-touching handler acquires the store **only** through a
//!    [`Scoped<F>`] extractor. It reads those claims, builds a coverage-checkable
//!    [`Grant`], and hands back the narrow capability `F` **only if** the token
//!    covers `F`'s [`required_scopes`](Capability::required_scopes) — otherwise
//!    it rejects with the slice's own domain error (`F::Error`), built from the
//!    [`MissingScopes`] and rendered as the `403` naming them
//!    ([`insufficient_scope`]).
//!
//! A capability comes in three flavours, and the flavour is visible at the
//! `impl` line:
//!
//! - **Fixed-scope** — `impl FixedScopeCapability for …`: the whole capability is
//!   gated by one static scope set, checked by the extractor before `build` runs.
//!   Most capabilities are this flavour.
//! - **Data-dependent** — `impl Capability for …` directly: the required scope
//!   depends on *which* resource a method targets, so the extractor's static gate
//!   requires only what every method needs (possibly nothing, "authenticated
//!   only") and [`build`](Capability::build) stores the caller's [`Grant`] for
//!   the methods to re-check per call. The same shape serves a capability that
//!   any one of several scopes unlocks, which a static gate (every scope it
//!   lists) cannot say: its methods check that the stored grant covers one of
//!   them. A direct
//!   `Capability` impl that neither declares scopes nor stores the grant is a
//!   bug — that's what `FixedScopeCapability` is for.
//! - **Authenticated-only** — `impl AuthenticatedCapability for …`, acquired
//!   through [`Authenticated<F>`]: no scope at all, for a caller acting on
//!   their *own* session (logout, reading back their own scopes). It receives
//!   the caller's claims whole, and nothing else.
//!
//! Because the capability is the sole door to the store for these handlers, a
//! handler that skips the scope check simply has no way to reach any data: the
//! check isn't a step you remember to add, it's the price of admission to the
//! store. A slice pairs this with a source-guard test (asserting its handler
//! files never touch the store directly) to make the "only door" property a test
//! failure to violate.

use std::ops::Deref;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

use wildflowerhealthio_scopes::{Grant, Scope};

use wildflowerhealthio_shared_structures::http_errors::InternalError;

/// Parse a token's space-separated `scope` claim into a coverage-checkable
/// [`Grant`]. A missing claim yields an empty grant (covers nothing) — the one
/// fail-closed reading of a raw scope claim, shared by every [`GrantedScopes`]
/// implementor so the authorization server's gate and a downstream slice's gate can't disagree
/// on how a claim string becomes authority.
#[must_use]
pub fn grant_from_scope_claim(scope: Option<&str>) -> Grant {
    Grant::parse(scope.unwrap_or("").split_whitespace())
}

/// The caller's granted scopes, read from whatever claims value a slice's authN
/// middleware stashed in the request extensions. Implemented by the slice's own
/// verified-claims type (the authorization server's `VerifiedClaims`) or by the ready-made
/// [`ScopeClaims`] for slices that only need the scope string.
pub trait GrantedScopes: Clone + Send + Sync + 'static {
    /// Parse the caller's authority into a coverage-checkable [`Grant`]. A
    /// missing scope claim must yield an empty grant (covers nothing) — the
    /// authorization is fail-closed. Implement via [`grant_from_scope_claim`].
    fn granted(&self) -> Grant;
}

/// The minimal, framework-agnostic claims value a slice can insert into the
/// request extensions when it only needs the caller's scopes (not a full JWT
/// claim set). The authorization server bearer gate inserts one of these for every
/// downstream slice router, so a slice can scope-gate without depending on
/// the authorization server's domain claims type.
#[derive(Debug, Clone)]
pub struct ScopeClaims {
    scope: Option<String>,
}

impl ScopeClaims {
    /// Wrap a token's space-separated `scope` claim (absent → covers nothing).
    #[must_use]
    pub fn new(scope: Option<String>) -> Self {
        Self { scope }
    }
}

impl GrantedScopes for ScopeClaims {
    fn granted(&self) -> Grant {
        grant_from_scope_claim(self.scope.as_deref())
    }
}

/// The rendered scopes a caller's token doesn't cover — what the [`Scoped`]
/// extractor hands a capability's [`Error`](Capability::Error) when it rejects.
/// A slice converts it into its own `InsufficientScope` variant (via
/// `From<MissingScopes>`), so the rejection travels the slice's domain error
/// channel like any other failure and renders through the slice's
/// `IntoResponse` onto the shared `403` body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MissingScopes(Vec<String>);

impl MissingScopes {
    /// The scopes a token failed to cover, rendered for the wire.
    #[must_use]
    pub fn uncovered(scopes: &[Scope]) -> Self {
        Self(wildflowerhealthio_scopes::render_scopes(scopes))
    }

    /// The rendered scopes, for a slice's `InsufficientScope { missing_scopes }`.
    #[must_use]
    pub fn into_rendered(self) -> Vec<String> {
        self.0
    }
}

/// A narrow, scope-gated view of a slice's store — the **data-dependent**
/// flavour's trait, and the one the [`Scoped`] extractor drives. Implement
/// [`FixedScopeCapability`] instead when one static scope set gates the whole
/// capability (the common case); implement this directly only when the required
/// scope depends on the target resource, or when any one of several scopes is
/// enough, and then store `granted` for the methods to check per call.
pub trait Capability: Sized {
    /// The slice's router state (e.g. `Arc<AuthorizationServerState>`) — the same type the
    /// router is built over, so `Scoped<Self>` is a valid extractor for it.
    type State: Clone + Send + Sync + 'static;

    /// The claims value the slice's authN middleware inserts into the request
    /// extensions. [`ScopeClaims`] for the common case; a slice's own type when
    /// its handlers need more than the scopes.
    type Claims: GrantedScopes;

    /// The slice's domain error. When the caller's token doesn't cover
    /// [`required_scopes`](Capability::required_scopes), [`Scoped`] rejects with
    /// this error built from the [`MissingScopes`] (the slice maps it onto its
    /// `InsufficientScope` variant) and rendered through its `IntoResponse`.
    type Error: From<MissingScopes> + IntoResponse;

    /// Whether an empty [`required_scopes`](Capability::required_scopes) is a
    /// wiring bug. `true` for every [`FixedScopeCapability`] (via the blanket
    /// impl): an empty fixed requirement would gate nothing while looking gated
    /// at the impl line, so [`Scoped`] refuses it with a `500`. The legitimate
    /// "empty" shape is a data-dependent capability, which implements
    /// `Capability` directly, keeps this `false`, and stores the [`Grant`] for its
    /// methods to re-check per resource.
    const REQUIRES_SCOPES: bool = false;

    /// The scope(s) the caller's token must cover — **all** of them — to obtain
    /// this capability. Empty means the static gate is "authenticated only" and
    /// the real check is data-dependent inside the methods; a capability with a
    /// genuinely fixed scope should implement [`FixedScopeCapability`] instead so
    /// the flavour is visible at the impl line.
    fn required_scopes() -> Vec<Scope>;

    /// Build the capability from the router state and the caller's granted
    /// scopes, called by [`Scoped`] **only after** every
    /// [`required_scopes`](Capability::required_scopes) entry is covered — so
    /// constructing a capability is proof the static gate passed. A
    /// data-dependent capability stores `granted` and re-checks coverage per
    /// call.
    fn build(state: Self::State, granted: Grant) -> Self;
}

/// The **fixed-scope** flavour: one static scope set gates the whole capability,
/// so `build` never sees the caller's [`Grant`] — the extractor has already
/// checked it. The blanket impl lifts every `FixedScopeCapability` into
/// [`Capability`], so `Scoped<F>` works for both flavours.
pub trait FixedScopeCapability: Sized {
    /// See [`Capability::State`].
    type State: Clone + Send + Sync + 'static;
    /// See [`Capability::Claims`].
    type Claims: GrantedScopes;
    /// See [`Capability::Error`].
    type Error: From<MissingScopes> + IntoResponse;

    /// The static scope(s) gating this capability — must be non-empty. An empty
    /// set is refused at request time: [`Scoped`] fails closed with a `500`
    /// (see [`Capability::REQUIRES_SCOPES`]). A per-resource check is
    /// [`Capability`] implemented directly.
    fn required_scopes() -> Vec<Scope>;

    /// Build the capability from the router state alone; the covering-scope
    /// check already passed.
    fn build(state: Self::State) -> Self;
}

impl<F: FixedScopeCapability> Capability for F {
    type State = F::State;
    type Claims = F::Claims;
    type Error = F::Error;

    const REQUIRES_SCOPES: bool = true;

    fn required_scopes() -> Vec<Scope> {
        F::required_scopes()
    }

    fn build(state: F::State, _granted: Grant) -> Self {
        F::build(state)
    }
}

/// Extractor that yields the capability `F` iff the caller's claims cover `F`'s
/// [`required_scopes`](Capability::required_scopes); otherwise it rejects with
/// `F`'s [`Error`](Capability::Error) built from the uncovered
/// [`MissingScopes`] — the slice's `InsufficientScope`, rendered as the `403`
/// naming them. A missing claims value or an empty fixed requirement (see
/// [`Capability::REQUIRES_SCOPES`]) is a wiring bug and fails closed with a
/// `500`. Derefs to `F`, so a handler writes
/// `grants: Scoped<GrantsRevoker>` and calls `grants.revoke(...)`.
pub struct Scoped<F: Capability>(pub F);

impl<F: Capability> Deref for Scoped<F> {
    type Target = F;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl<F: Capability> FromRequestParts<F::State> for Scoped<F> {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &F::State,
    ) -> Result<Self, Self::Rejection> {
        // The claims are placed here by the slice's authN layer. Their absence is
        // a wiring bug (a `Scoped<…>` handler mounted without a claims-inserting
        // layer), not a client error — fail closed with a 500 rather than admit
        // the request or guess at a 401.
        let Some(claims) = parts.extensions.get::<F::Claims>() else {
            return Err(InternalError::new(
                "scoped capability",
                "claims missing from request extensions; an authN layer that inserts \
                 the claims must run before a Scoped<…> handler",
            )
            .into_response());
        };
        let required_scopes = F::required_scopes();
        // An empty fixed requirement is the same kind of wiring bug: it would
        // admit any authenticated caller while looking gated — fail closed.
        if F::REQUIRES_SCOPES && required_scopes.is_empty() {
            return Err(InternalError::new(
                "scoped capability",
                "a FixedScopeCapability must require at least one scope; make the \
                 capability data-dependent (impl Capability directly, storing the \
                 Grant) if its check is per-resource",
            )
            .into_response());
        }
        let granted = claims.granted();
        let missing: Vec<Scope> = required_scopes
            .into_iter()
            .filter(|required| !granted.covers(required))
            .collect();
        if missing.is_empty() {
            Ok(Scoped(F::build(state.clone(), granted)))
        } else {
            Err(F::Error::from(MissingScopes::uncovered(&missing)).into_response())
        }
    }
}

/// The **authenticated-only** flavour: a capability unlocked by the caller
/// having authenticated at all, with no scope check — for self-service
/// operations on the caller's *own* session (logging out, reading back one's
/// own scopes), where a scope gate would lock out exactly the under-scoped
/// callers who need them. `build` receives the claims the authN layer inserted,
/// so the capability acts on the caller's own identity and nothing else.
///
/// Distinct from a data-dependent [`Capability`] with empty scopes: that flavour
/// promises a per-resource check inside its methods; this one promises there is
/// no resource — only the caller's own claims.
pub trait AuthenticatedCapability: Sized {
    /// See [`Capability::State`].
    type State: Clone + Send + Sync + 'static;
    /// The claims value the slice's authN middleware inserts into the request
    /// extensions — the caller's own identity, handed to `build` whole.
    type Claims: Clone + Send + Sync + 'static;

    /// Build the capability from the router state and the caller's claims.
    fn build(state: Self::State, claims: Self::Claims) -> Self;
}

/// Extractor that yields the authenticated-only capability `F` for the caller
/// whose claims the authN layer inserted. Like [`Scoped`], a missing claims
/// value is a wiring bug (the handler was mounted without its authN layer) and
/// fails closed with a 500 rather than admitting the request. Derefs to `F`.
pub struct Authenticated<F: AuthenticatedCapability>(pub F);

impl<F: AuthenticatedCapability> Deref for Authenticated<F> {
    type Target = F;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl<F: AuthenticatedCapability> FromRequestParts<F::State> for Authenticated<F> {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &F::State,
    ) -> Result<Self, Self::Rejection> {
        let Some(claims) = parts.extensions.get::<F::Claims>() else {
            return Err(InternalError::new(
                "authenticated capability",
                "claims missing from request extensions; an authN layer that inserts \
                 the claims must run before an Authenticated<…> handler",
            )
            .into_response());
        };
        Ok(Authenticated(F::build(state.clone(), claims.clone())))
    }
}

/// Wire shape for a 403 — the caller authenticated, but their token doesn't cover
/// the scope(s) an operation requires. `missingScopes` names the scopes the
/// token doesn't cover: all of them are needed when the operation requires
/// every one, and any one is enough when it requires one of several.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct InsufficientScopeBody {
    /// Always `"InsufficientScope"` — the discriminant a client switches on.
    pub error: &'static str,
    /// The rendered scopes the caller lacks.
    pub missing_scopes: Vec<String>,
}

/// A `403 Forbidden` carrying the rendered scopes the caller lacks — the
/// authorization (not authentication) failure a slice's `InsufficientScope`
/// error variant renders onto the wire, whether the [`Scoped`] extractor or a
/// data-dependent capability method raised it. Shared so every slice renders the
/// same body.
#[must_use]
pub fn insufficient_scope(missing_scopes: Vec<String>) -> Response {
    (
        StatusCode::FORBIDDEN,
        Json(InsufficientScopeBody {
            error: "InsufficientScope",
            missing_scopes,
        }),
    )
        .into_response()
}

/// A [`utoipa::Modify`] addon that documents the shared `403 InsufficientScope`
/// on the operations of the given **gated paths** — so a slice declares the
/// authorization-failure response **once**, where it assembles its `OpenApi`,
/// instead of repeating `#[utoipa::path(responses((status = 403, …)))]` on every
/// scope-gated handler.
///
/// It injects only the `403` *response* (a `$ref` to `InsufficientScopeBody`).
/// Register the schema itself declaratively — add
/// `#[openapi(components(schemas(wildflowerhealthio_scope_capabilities::InsufficientScopeBody)))]`
/// to the slice's `ApiDoc` — so the `$ref` resolves. Apply it after the routes
/// are merged (the paths must be present), e.g. in the slice's `openapi_spec()`:
///
/// ```ignore
/// use utoipa::Modify as _;
/// let mut spec = documented_router().split_for_parts().1;
/// InsufficientScopeResponses::for_paths(["/databases/{id}"]).modify(&mut spec);
/// ```
///
/// Paths match the generated OpenAPI path keys exactly (e.g. `"/databases/{id}"`,
/// `{id}` not `:id`). **Every** operation present on a listed path gets the 403,
/// so list only paths whose every method is scope-gated — a path mixing a gated
/// and a public method would need splitting (none do today). An operation that
/// already documents a `403` is left untouched.
#[cfg(feature = "openapi")]
#[derive(Debug, Clone)]
pub struct InsufficientScopeResponses {
    gated_paths: Vec<String>,
}

#[cfg(feature = "openapi")]
impl InsufficientScopeResponses {
    /// Document the shared 403 on every operation of each given gated path.
    #[must_use]
    pub fn for_paths<I, S>(gated_paths: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self {
            gated_paths: gated_paths.into_iter().map(Into::into).collect(),
        }
    }
}

#[cfg(feature = "openapi")]
impl utoipa::Modify for InsufficientScopeResponses {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        use utoipa::openapi::{Content, Ref, RefOr, Response};

        for path in &self.gated_paths {
            let Some(item) = openapi.paths.paths.get_mut(path) else {
                continue;
            };
            let operations = [
                item.get.as_mut(),
                item.put.as_mut(),
                item.post.as_mut(),
                item.delete.as_mut(),
                item.options.as_mut(),
                item.head.as_mut(),
                item.patch.as_mut(),
                item.trace.as_mut(),
            ];
            for operation in operations.into_iter().flatten() {
                operation
                    .responses
                    .responses
                    .entry("403".to_owned())
                    .or_insert_with(|| {
                        let mut response = Response::new(
                            "The caller's token doesn't cover the scope this operation requires",
                        );
                        response.content.insert(
                            "application/json".to_owned(),
                            RefOr::T(Content::new(Some(Ref::from_schema_name(
                                "InsufficientScopeBody",
                            )))),
                        );
                        RefOr::T(response)
                    });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_claims_missing_claim_covers_nothing() {
        // Fail-closed: no `scope` claim → an empty grant that covers no scope.
        let claims = ScopeClaims::new(None);
        let granted = claims.granted();
        let some_scope = Scope::from("wildflower/Grant.r");
        assert!(!granted.covers(&some_scope));
    }

    #[test]
    fn scope_claims_parses_space_separated_scopes() {
        let claims = ScopeClaims::new(Some("wildflower/Grant.r system/*.r".to_owned()));
        let granted = claims.granted();
        assert!(granted.covers(&Scope::from("wildflower/Grant.r")));
        // A `system/*` (all-resources) grant covers a named FHIR resource read.
        assert!(granted.covers(&Scope::from("system/Observation.r")));
    }

    #[test]
    fn insufficient_scope_renders_a_403() {
        let response = insufficient_scope(vec!["wildflower/Grant.d".to_owned()]);
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    /// The addon documents the 403 on every operation of a gated path, and on no
    /// operation of a path it isn't told about.
    #[cfg(feature = "openapi")]
    #[test]
    fn addon_documents_403_on_gated_paths_only() {
        use utoipa::openapi::path::OperationBuilder;
        use utoipa::openapi::{HttpMethod, OpenApiBuilder, PathItem, RefOr};
        use utoipa::Modify as _;

        let mut openapi = OpenApiBuilder::new().build();
        // A gated path with both a GET and a DELETE, and a separate public path.
        let mut gated = PathItem::new(HttpMethod::Get, OperationBuilder::new().build());
        gated.delete = Some(OperationBuilder::new().build());
        openapi.paths.paths.insert("/grants/{id}".to_owned(), gated);
        openapi.paths.paths.insert(
            "/token".to_owned(),
            PathItem::new(HttpMethod::Post, OperationBuilder::new().build()),
        );

        InsufficientScopeResponses::for_paths(["/grants/{id}"]).modify(&mut openapi);

        let gated = &openapi.paths.paths["/grants/{id}"];
        for op in [gated.get.as_ref(), gated.delete.as_ref()] {
            let response = op
                .expect("operation present")
                .responses
                .responses
                .get("403")
                .expect("gated operation documents a 403");
            match response {
                RefOr::T(response) => {
                    assert!(response.content.contains_key("application/json"));
                }
                RefOr::Ref(_) => panic!("expected an inline 403 response, not a $ref"),
            }
        }

        assert!(
            !openapi.paths.paths["/token"]
                .post
                .as_ref()
                .expect("post present")
                .responses
                .responses
                .contains_key("403"),
            "a path not listed as gated must not advertise a 403",
        );
    }

    /// An operation that already documents a 403 keeps its own — the addon fills
    /// gaps, it doesn't overwrite.
    #[cfg(feature = "openapi")]
    #[test]
    fn addon_leaves_an_existing_403_untouched() {
        use utoipa::openapi::path::OperationBuilder;
        use utoipa::openapi::{HttpMethod, OpenApiBuilder, PathItem, RefOr, Response};
        use utoipa::Modify as _;

        let mut operation = OperationBuilder::new().build();
        operation
            .responses
            .responses
            .insert("403".to_owned(), RefOr::T(Response::new("pre-existing")));
        let mut openapi = OpenApiBuilder::new().build();
        openapi.paths.paths.insert(
            "/grants".to_owned(),
            PathItem::new(HttpMethod::Get, operation),
        );

        InsufficientScopeResponses::for_paths(["/grants"]).modify(&mut openapi);

        let response = &openapi.paths.paths["/grants"]
            .get
            .as_ref()
            .expect("get present")
            .responses
            .responses["403"];
        match response {
            RefOr::T(response) => assert_eq!(response.description, "pre-existing"),
            RefOr::Ref(_) => panic!("expected the pre-existing inline response"),
        }
    }

    /// A slice error whose response is distinguishable from the shared `403`, so
    /// a test can tell the extractor's rejection came through `F::Error`.
    #[derive(Debug)]
    struct TeapotError(MissingScopes);

    impl From<MissingScopes> for TeapotError {
        fn from(missing: MissingScopes) -> Self {
            TeapotError(missing)
        }
    }

    impl IntoResponse for TeapotError {
        fn into_response(self) -> Response {
            (StatusCode::IM_A_TEAPOT, Json(self.0.into_rendered())).into_response()
        }
    }

    struct GrantsReader;

    impl FixedScopeCapability for GrantsReader {
        type State = ();
        type Claims = ScopeClaims;
        type Error = TeapotError;

        fn required_scopes() -> Vec<Scope> {
            vec![Scope::from("wildflower/Grant.r")]
        }

        fn build((): ()) -> Self {
            GrantsReader
        }
    }

    /// A token that doesn't cover the capability's scope is rejected with the
    /// capability's own error, built from the uncovered scopes — not a response
    /// the extractor renders itself.
    #[tokio::test]
    async fn scoped_rejects_through_the_capability_error() {
        let mut parts = parts();
        parts
            .extensions
            .insert(ScopeClaims::new(Some("wildflower/Grant.d".to_owned())));
        let rejection = Scoped::<GrantsReader>::from_request_parts(&mut parts, &())
            .await
            .err()
            .expect("scope not covered");
        assert_eq!(rejection.status(), StatusCode::IM_A_TEAPOT);
        let body = axum::body::to_bytes(rejection.into_body(), usize::MAX)
            .await
            .expect("read body");
        assert_eq!(&body[..], br#"["wildflower/Grant.r"]"#);
    }

    /// A covering token yields the capability.
    #[tokio::test]
    async fn scoped_builds_when_the_scope_is_covered() {
        let mut parts = parts();
        parts
            .extensions
            .insert(ScopeClaims::new(Some("wildflower/Grant.r".to_owned())));
        assert!(Scoped::<GrantsReader>::from_request_parts(&mut parts, &())
            .await
            .is_ok());
    }

    /// Without the claims `Scoped` fails closed with a 500, not the capability's
    /// error — a wiring bug, not an under-scoped caller.
    #[tokio::test]
    async fn scoped_fails_closed_without_claims() {
        let mut parts = parts();
        let rejection = Scoped::<GrantsReader>::from_request_parts(&mut parts, &())
            .await
            .err()
            .expect("claims absent");
        assert_eq!(rejection.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    /// A fixed-scope capability wired with an empty requirement — the misuse
    /// `Scoped` must refuse.
    struct UngatedReader;

    impl FixedScopeCapability for UngatedReader {
        type State = ();
        type Claims = ScopeClaims;
        type Error = TeapotError;

        fn required_scopes() -> Vec<Scope> {
            Vec::new()
        }

        fn build((): ()) -> Self {
            UngatedReader
        }
    }

    /// A data-dependent capability: an empty static gate, with the grant stored
    /// for per-resource checks.
    struct PerResourceReader(Grant);

    impl Capability for PerResourceReader {
        type State = ();
        type Claims = ScopeClaims;
        type Error = TeapotError;

        fn required_scopes() -> Vec<Scope> {
            Vec::new()
        }

        fn build((): (), granted: Grant) -> Self {
            PerResourceReader(granted)
        }
    }

    /// An empty `FixedScopeCapability` fails closed with a 500 even for claims
    /// that cover everything — it never admits a caller, in release builds too.
    #[tokio::test]
    async fn scoped_fails_closed_for_an_empty_fixed_scope_capability() {
        let mut parts = parts();
        parts.extensions.insert(ScopeClaims::new(Some(
            "system/*.cruds wildflower/*.cruds".to_owned(),
        )));
        let rejection = Scoped::<UngatedReader>::from_request_parts(&mut parts, &())
            .await
            .err()
            .expect("empty fixed requirement refused");
        assert_eq!(rejection.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    /// A direct `Capability` with an empty static gate still builds, carrying the
    /// caller's grant for its per-resource checks.
    #[tokio::test]
    async fn scoped_builds_a_data_dependent_capability_with_empty_scopes() {
        let mut parts = parts();
        parts
            .extensions
            .insert(ScopeClaims::new(Some("wildflower/Grant.r".to_owned())));
        let Scoped(reader) = Scoped::<PerResourceReader>::from_request_parts(&mut parts, &())
            .await
            .expect("authenticated-only static gate");
        assert!(reader.0.covers(&Scope::from("wildflower/Grant.r")));
    }

    #[derive(Clone)]
    struct FakeClaims(&'static str);

    struct WhoAmI(&'static str);

    impl AuthenticatedCapability for WhoAmI {
        type State = ();
        type Claims = FakeClaims;

        fn build((): (), claims: FakeClaims) -> Self {
            WhoAmI(claims.0)
        }
    }

    fn parts() -> Parts {
        axum::http::Request::builder()
            .body(())
            .expect("empty request")
            .into_parts()
            .0
    }

    /// With the claims inserted, the extractor builds the capability from
    /// exactly those claims.
    #[tokio::test]
    async fn authenticated_builds_from_the_inserted_claims() {
        let mut parts = parts();
        parts.extensions.insert(FakeClaims("owner"));
        let Authenticated(who) = Authenticated::<WhoAmI>::from_request_parts(&mut parts, &())
            .await
            .expect("claims present");
        assert_eq!(who.0, "owner");
    }

    /// Without the claims the extractor fails closed with a 500 — a wiring bug,
    /// never an admitted request.
    #[tokio::test]
    async fn authenticated_fails_closed_without_claims() {
        let mut parts = parts();
        let rejection = Authenticated::<WhoAmI>::from_request_parts(&mut parts, &())
            .await
            .err()
            .expect("claims absent");
        assert_eq!(rejection.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }
}
