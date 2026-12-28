//! The Owner `Person`: the stand-in for the one person a server belongs to,
//! for a resource that must name a user, such as SMART App State's
//! `Basic.subject`. Tokens carry no user (`sub` is the client), so every
//! client names the Owner by this fixed reference.

use anyhow::Context;
use helios_fhir::FhirVersion;
use helios_persistence::backends::sqlite::SqliteBackend;
use helios_persistence::core::ResourceStorage;
use helios_persistence::tenant::TenantContext;
use serde_json::json;

/// The Owner `Person`'s logical id: it is `Person/owner` on every server.
pub const OWNER_PERSON_ID: &str = "owner";

/// Store the Owner `Person` unless `tenant`'s store holds one. One that is
/// stored is left as it is, whatever a client has written into it; a deleted
/// one is stored again.
pub(crate) async fn ensure_stored(
    sqlite_backend: &SqliteBackend,
    tenant: &TenantContext,
) -> anyhow::Result<()> {
    let already_stored = sqlite_backend
        .exists(tenant, "Person", OWNER_PERSON_ID)
        .await
        .context("failed to look for the Owner Person")?;
    if already_stored {
        return Ok(());
    }
    sqlite_backend
        .create_or_update(
            tenant,
            "Person",
            OWNER_PERSON_ID,
            json!({ "resourceType": "Person", "id": OWNER_PERSON_ID }),
            FhirVersion::R4,
        )
        .await
        .context("failed to store the Owner Person")?;
    Ok(())
}
