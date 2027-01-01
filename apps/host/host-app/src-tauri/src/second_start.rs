//! What a second start of the host does on Windows and Linux: it brings the
//! running host's window forward and ends.
//!
//! The single-instance plugin finds the running host by the app's identifier.
//! It is a convenience: the claim on the data root (`data_root_claim`) is what
//! keeps a second process out, on every desktop. On macOS the system already
//! brings a running app forward when it is opened again, and the plugin's
//! socket there is at a path in `/tmp` that another account could take first,
//! which would keep the host from starting, so the plugin isn't used.

use tauri::{AppHandle, Builder, Manager, Wry};
use tauri_plugin_log::log;
use wildflowerhealthio_browser_sniffer_tauri::events::MAIN_WINDOW_LABEL;

/// Registers the single-instance plugin on `builder`. Called before the host's
/// other plugins are registered, so a second start that finds the running host
/// ends in this plugin's setup: it opens no window and touches nothing in the
/// data root. The host reads no command-line arguments, so the second start's
/// arguments and working directory are not looked at.
///
/// Where the plugin can't start, the host starts without it.
pub fn bring_the_running_host_forward(builder: Builder<Wry>) -> Builder<Wry> {
    // The plugin panics on a session bus address it can't read, so the address
    // is read here first, as the plugin reads it. The logger isn't up yet.
    #[cfg(target_os = "linux")]
    if let Err(error) = zbus::Address::session() {
        eprintln!(
            "Wildflower Host: a second start can't bring this window forward: \
             the D-Bus session bus address can't be read: {error}"
        );
        return builder;
    }
    builder.plugin(tauri_plugin_single_instance::init(
        |app, _arguments, _working_directory| bring_main_window_forward(app),
    ))
}

/// Put the running host's `main` window in front of the person who has just
/// started the host again: shown, out of the taskbar, and focused. Each step
/// is asked for whatever the others answer. One that answers `Ok` may still do
/// nothing: tao drops the focus request of a window it holds to be minimized,
/// and GNOME on Wayland keeps focus where it is.
///
/// With no `main` window there is nothing to bring forward. That is a host
/// still starting, whose window is about to open, or one on its way out:
/// closing `main` disposes the Recorder's window, and the app exits with its
/// last window. The start that asked ends either way.
fn bring_main_window_forward(app: &AppHandle) {
    let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        log::warn!(
            "[host] the host was started again, and there is no `{MAIN_WINDOW_LABEL}` window \
             to bring forward"
        );
        return;
    };
    for step in [
        main_window.show(),
        main_window.unminimize(),
        main_window.set_focus(),
    ] {
        if let Err(error) = step {
            log::warn!("[host] could not bring the `{MAIN_WINDOW_LABEL}` window forward: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::MAIN_WINDOW_LABEL;

    /// A label the config doesn't declare would leave every second start
    /// bringing nothing forward, with only a warning in the log.
    #[test]
    fn the_configured_window_has_the_main_label() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
        let config: tauri::Config = serde_json::from_str(
            &std::fs::read_to_string(&path)
                .unwrap_or_else(|error| panic!("failed to read {}: {error}", path.display())),
        )
        .expect("tauri.conf.json decodes");
        let labels: Vec<&str> = config
            .app
            .windows
            .iter()
            .map(|window| window.label.as_str())
            .collect();
        assert_eq!(labels, [MAIN_WINDOW_LABEL]);
    }
}
