use tauri::{AppHandle, Emitter};
use tauri_plugin_log::log;
use wildflowerhealthio_shared_structures::bridge::BRIDGE_EVENT;

use crate::events::{OPEN, OPEN_FAILED};
use crate::model::open::OpenPayload;
use crate::model::web_view_source::resolve_source;
use crate::sniffer_window::open_or_navigate;

/// Decode the payload, resolve its `WebViewSource`, and navigate the
/// sniffer webview to the new source. If the webview is missing — which is the
/// normal case for a recording's first `Open`, the only thing that builds it —
/// fall through to opening a fresh one rather than dropping the event. When the
/// webview doesn't open, answer `OpenFailed`, so the Recorder doesn't go on
/// recording a window that isn't there.
pub(crate) fn handle(app: &AppHandle, payload: &str) {
    let decoded = match serde_json::from_str::<OpenPayload>(payload) {
        Ok(decoded) => decoded,
        Err(error) => {
            log::warn!("[browser-sniffer] undecodable {OPEN} payload dropped: {error}");
            return;
        }
    };
    let url = match resolve_source(decoded.source) {
        Ok(url) => url,
        Err(error) => {
            log::warn!("[browser-sniffer] cannot resolve Open source: {error}");
            return;
        }
    };
    if let Err(error) = open_or_navigate(app, url) {
        log::error!("[browser-sniffer] failed to (re)navigate sniffer webview: {error}");
        if let Err(error) = app.emit(BRIDGE_EVENT, open_failed_envelope(&error.to_string())) {
            log::warn!("[browser-sniffer] failed to emit `{OPEN_FAILED}`: {error}");
        }
    }
}

/// The host-origin envelope that says why the sniffer webview didn't open.
fn open_failed_envelope(message: &str) -> serde_json::Value {
    serde_json::json!({ "_tag": OPEN_FAILED, "message": message })
}

#[cfg(test)]
mod tests {
    use super::open_failed_envelope;
    use crate::{events::OPEN_FAILED, recorder_wire_golden};

    /// What the host emits when the webview doesn't open is exactly what
    /// `RecorderBridge` decodes for `OpenFailed`.
    #[test]
    fn open_failed_envelope_matches_the_golden_file() {
        assert_eq!(
            open_failed_envelope("the window could not be shown"),
            recorder_wire_golden()["hostToWeb"][OPEN_FAILED]
        );
    }
}
