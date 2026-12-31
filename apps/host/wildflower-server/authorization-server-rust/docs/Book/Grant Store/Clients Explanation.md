# Clients

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/grant_store/clients.rs}}

The `clients` table holds every app the server knows, as a [`Client`](<../Domain/Client Explanation.md#item-Client>): its registration, and whether it is disabled. Rows arrive four ways: a migration sets up the App Catalog, Server Docs and WatchLifts once, boot-time [seeding](<../Assembly/Seeding Explanation.md>) writes the server's own clients, the Owner's approval of an app trusted on first use writes or widens that app's registration, and the registration endpoint inserts one, or fills the blanks of one whose registration covers the presented one: an empty `software_id`, launch address or logo and a placeholder name. The Owner can disable an app and enable it again, and the registration endpoint deletes one.

**A missing row is a fact the domain uses, not an error.** An app trusted on first use has no row until the Owner first approves it, so its request goes to the Owner rather than being turned away, and it reads as enabled. **Rewriting a registration never re-enables a disabled app**, changes when the app first arrived, or touches its `software_id`, launch address, logo or refresh policy: seeding relies on that to make each server-defined client match the code on every boot without undoing the Owner's limits, and the [grant recorder](<../Writers/Grant Recorder Explanation.md>) relies on it when an approval widens a registration. Only the Owner's edit replaces a policy.

## `domain::grant_store::clients`

### `ClientsTx`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/grant_store/clients.rs ClientsTx}}
