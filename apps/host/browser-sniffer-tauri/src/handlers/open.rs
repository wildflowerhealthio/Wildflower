use tauri::{AppHandle, Emitter, WebviewUrl};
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
/// webview doesn't open (the payload can't be read, its URL can't be parsed, or
/// the window fails), answer `OpenFailed`, so the Recorder doesn't go on
/// recording a window that isn't there.
pub(crate) fn handle(app: &AppHandle, payload: &str) {
    let opened = url_to_open(payload).and_then(|url| {
        open_or_navigate(app, url).map_err(|error| {
            log::error!("[browser-sniffer] failed to (re)navigate sniffer webview: {error}");
            error.to_string()
        })
    });
    if let Err(message) = opened {
        if let Err(error) = app.emit(BRIDGE_EVENT, open_failed_envelope(&message)) {
            log::warn!("[browser-sniffer] failed to emit `{OPEN_FAILED}`: {error}");
        }
    }
}

/// The URL an `Open` payload asks the webview to open, or why it names none
/// the webview can.
fn url_to_open(payload: &str) -> Result<WebviewUrl, String> {
    let decoded = serde_json::from_str::<OpenPayload>(payload).map_err(|error| {
        log::warn!("[browser-sniffer] undecodable {OPEN} payload: {error}");
        format!("the {OPEN} request could not be read: {error}")
    })?;
    resolve_source(decoded.source).map_err(|error| {
        log::warn!("[browser-sniffer] cannot resolve Open source: {error}");
        error.to_string()
    })
}

/// The host-origin envelope that says why the sniffer webview didn't open.
fn open_failed_envelope(message: &str) -> serde_json::Value {
    serde_json::json!({ "_tag": OPEN_FAILED, "message": message })
}

#[cfg(test)]
mod tests {
    use super::{open_failed_envelope, url_to_open};
    use crate::{events::OPEN_FAILED, recorder_wire_golden};

    /// An `Open` whose URL the host cannot parse is a window that won't open,
    /// so it has a reason to answer with rather than nothing.
    #[test]
    fn an_unparseable_url_is_a_reason_the_window_did_not_open() {
        let payload = r#"{"_tag":"Open","source":{"_tag":"Uri","uri":"https://my clinic.ca/"}}"#;

        let message = url_to_open(payload).expect_err("an unparseable URL opens nothing");

        assert!(message.contains("https://my clinic.ca/"), "{message}");
    }

    /// An `Open` the host cannot decode is answered too.
    #[test]
    fn an_undecodable_open_is_a_reason_the_window_did_not_open() {
        url_to_open(r#"{"_tag":"Open"}"#).expect_err("a payload without a source opens nothing");
    }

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
