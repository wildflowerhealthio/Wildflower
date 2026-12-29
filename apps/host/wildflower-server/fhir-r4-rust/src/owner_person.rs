//! The Owner `Person`: the stand-in for the one person a server belongs to,
//! for a resource that must name a user, such as SMART App State's
//! `Basic.subject`. Tokens carry no user (`sub` is the client), so every
//! client names the Owner by this fixed reference.

use anyhow::Context;
use helios_fhir::FhirVersion;
use helios_persistence::backends::sqlite::SqliteBackend;
use helios_persistence::core::ResourceStorage;
use helios_persistence::error::{ResourceError, StorageError};
use helios_persistence::tenant::TenantContext;
use serde_json::{json, Value};

/// The Owner `Person`'s logical id: it is `Person/owner` on every server.
pub const OWNER_PERSON_ID: &str = "owner";

/// What the Owner `Person` says of itself to someone who meets it in the
/// record: its narrative.
const NARRATIVE: &str = "The owner of this server. The server stores this record so that apps can keep their settings under one subject.";

/// The Owner `Person` as the server first stores it.
fn new_owner_person() -> Value {
    json!({
        "resourceType": "Person",
        "id": OWNER_PERSON_ID,
        "text": {
            "status": "generated",
            "div": format!(r#"<div xmlns="http://www.w3.org/1999/xhtml">{NARRATIVE}</div>"#),
        },
    })
}

/// Store the Owner `Person` in `tenant`'s store if it has never held one. One
/// that is stored is left as it is, whatever a client has written into it,
/// and one that was deleted is left deleted.
pub(crate) async fn ensure_stored(
    sqlite_backend: &SqliteBackend,
    tenant: &TenantContext,
) -> anyhow::Result<()> {
    match sqlite_backend.read(tenant, "Person", OWNER_PERSON_ID).await {
        Ok(Some(_stored)) => return Ok(()),
        // The sqlite backend answers a deleted resource with `Gone`.
        Err(StorageError::Resource(ResourceError::Gone { .. })) => return Ok(()),
        Ok(None) => {}
        Err(error) => {
            return Err(error).context("failed to look for the Owner Person");
        }
    }
    sqlite_backend
        .create_or_update(
            tenant,
            "Person",
            OWNER_PERSON_ID,
            new_owner_person(),
            FhirVersion::R4,
        )
        .await
        .context("failed to store the Owner Person")?;
    Ok(())
}
