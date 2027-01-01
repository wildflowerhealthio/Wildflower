//! Sniffer-specific tag literals dispatched on the multiplexed bridge
//! channel. The channel name (`BRIDGE_EVENT`), envelope shape, and the
//! single-channel/FIFO rationale live in [`wildflowerhealthio_shared_structures::bridge`];
//! this module only owns the per-crate tag literals and window labels.

/// Web→host tag literals this crate dispatches on. `Open` both builds the
/// sniffer webview (when absent) and navigates it thereafter — there is no
/// separate mount tag. Both tags are pinned to `RecorderBridge` by
/// `recorder-wire-golden.json` (see `crate::tests`).
pub const OPEN: &str = "Open";
pub const SNIFFING_COMPLETE: &str = "SniffingComplete";

/// Web→host *data-plane* tag literals the sniffer's native-webview page
/// legitimately posts (the page-observation stream the Recorder consumes).
/// These are the ONLY inner `_tag`s `native_webview_bridge` re-emits from an
/// untrusted native-webview `Message` — control tags are deliberately excluded
/// so a hostile page can't spoof them (see `native_webview_bridge`). Mirrors
/// `browser-sniffer-core`'s `messages.ts` page→host set; drift-guarded in
/// `native_webview_bridge::tests`, which also checks each against its
/// `recorder-wire-golden.json` payload.
pub const PAGE_LOADED: &str = "PageLoaded";
/// Early page-arrival notification: emitted once per document at
/// `DOMContentLoaded`, before (and even without) the settled `PAGE_LOADED`.
pub const PAGE_REQUESTED: &str = "PageRequested";
pub const RESPONSE_START: &str = "ResponseStart";
pub const RESPONSE_DATA: &str = "ResponseData";
pub const RESPONSE_FINISHED: &str = "ResponseFinished";
pub const REQUEST_ERROR: &str = "RequestError";
pub const CANCELLED: &str = "Cancelled";

/// Host→web tag literals this crate forwards into the native webview on
/// mobile. On desktop these are picked up by the content webview's own Tauri
/// event-bus listener (it holds an `allow-listen` grant) — no Rust forwarding
/// needed — so the cfg(mobile) handlers in `lib.rs` are the only callers.
///
/// `PageAction` is the single scripted-interaction tag (the sniffer demuxes
/// its inner `action.kind` into a `Click` / `Fill`); the host never decodes
/// the payload, only forwards it verbatim by `_tag`.
pub const PAGE_ACTION: &str = "PageAction";
pub const CANCEL_SNIFFER_REQUEST: &str = "CancelSnifferRequest";

/// Host→web control tag the crate *synthesizes* from a plugin `Hidden` lifecycle
/// event (the user dismissed / closed the sniffer webview) and emits on
/// `BRIDGE_EVENT` for the Recorder. It is host-originated, not a page
/// observation, so it is deliberately **excluded** from
/// [`crate::native_webview_bridge`]'s page→host data-plane allowlist — an
/// untrusted page must not be able to forge it. Drift-guarded in
/// [`crate::tests::bridge_tags_match_the_ts_convention`]; mirrors
/// `recorder-core-js`'s `RecorderBridge` `UserDismissed` message, and the
/// emitted envelope is pinned by `recorder-wire-golden.json`.
pub const USER_DISMISSED: &str = "UserDismissed";

/// Host→web control tag the crate *synthesizes* from a plugin `Disposed`
/// lifecycle event (the sniffer webview was torn down). Kept distinct from
/// [`USER_DISMISSED`] on purpose: a dispose is also what this run's own
/// `SniffingComplete` teardown produces, so one arrives on every run and folding
/// it into the dismissal signal would race ordinary shutdown. Host-originated
/// like `UserDismissed`, so it is likewise **excluded** from
/// [`crate::native_webview_bridge`]'s page→host data-plane allowlist.
/// Drift-guarded in [`crate::tests::bridge_tags_match_the_ts_convention`];
/// mirrors `recorder-core-js`'s `RecorderBridge` `SnifferDisposed` message, and
/// the emitted envelope is pinned by `recorder-wire-golden.json`.
pub const SNIFFER_DISPOSED: &str = "SnifferDisposed";

/// Host→web control tag this crate emits on `BRIDGE_EVENT` when the sniffer
/// webview didn't open for an [`OPEN`], with the reason as its `message`.
/// Host-originated like [`USER_DISMISSED`], so it is likewise **excluded** from
/// [`crate::native_webview_bridge`]'s page→host data-plane allowlist. Mirrors
/// `recorder-core-js`'s `RecorderBridge` `OpenFailed` message, and the emitted
/// envelope is pinned by `recorder-wire-golden.json`.
pub const OPEN_FAILED: &str = "OpenFailed";

/// Window label assigned to the main React SPA webview by
/// `apps/host/host-app/src-tauri/tauri.conf.json`. The host app finds its
/// window by it when it is started a second time, and holds it to the config
/// in a test; not referenced at runtime in this crate (the sniffer opens as a peer
/// top-level window — the plugin's `native-webview` window — not a child of the
/// main window).
pub const MAIN_WINDOW_LABEL: &str = "main";
