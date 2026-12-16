mod ai;
mod db;
mod secrets;

use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_window_state::StateFlags;

const MAIN: &str = "main";
const QUICK_CAPTURE: &str = "quick-capture";

/// A `hecate://node/<id>` link the app was launched with, held until the
/// frontend has finished loading and asks for it.
struct PendingNode(Mutex<Option<String>>);

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_quick_capture(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE) {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            let _ = window.center();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// Extracts the node id from `hecate://node/<id>`.
fn node_id_from_url(url: &str) -> Option<String> {
    let id = url.strip_prefix("hecate://node/")?.trim_end_matches('/');
    let valid = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    valid.then(|| id.to_string())
}

#[tauri::command]
fn quick_capture_submit(app: AppHandle, text: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE) {
        let _ = window.hide();
    }
    let text = text.trim();
    if text.is_empty() {
        return Ok(());
    }
    app.emit_to(MAIN, "quick-capture", text).map_err(|e| e.to_string())
}

#[tauri::command]
fn quick_capture_close(app: AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE) {
        let _ = window.hide();
    }
}

#[tauri::command]
fn take_pending_node(pending: State<'_, PendingNode>) -> Option<String> {
    pending.0.lock().ok()?.take()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    let capture_modifiers = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let capture_modifiers = Modifiers::CONTROL | Modifiers::SHIFT;
    let capture_shortcut = Shortcut::new(Some(capture_modifiers), Code::Space);

    tauri::Builder::default()
        // Must be first: a second launch (e.g. from a deep link) hands over to
        // the running instance instead of opening a second database handle.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[QUICK_CAPTURE])
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_quick_capture(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            db::db_execute,
            db::db_query,
            db::db_backup,
            secrets::store_secret,
            secrets::has_secret,
            secrets::delete_secret,
            ai::ai_complete,
            quick_capture_submit,
            quick_capture_close,
            take_pending_node
        ])
        .on_window_event(|window, event| {
            // Closing a window hides it; the app keeps running in the tray so
            // the quick-capture shortcut stays available. Quit from the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();

            let conn = db::open(&handle)?;
            if let Err(e) = db::auto_backup(&handle, &conn) {
                eprintln!("automatic backup failed: {e}");
            }
            app.manage(db::Db(Mutex::new(conn)));

            // Deep links: remember a launch link, forward later ones.
            let launch_node = app
                .deep_link()
                .get_current()
                .ok()
                .flatten()
                .and_then(|urls| urls.iter().find_map(|u| node_id_from_url(u.as_str())));
            app.manage(PendingNode(Mutex::new(launch_node)));
            #[cfg(any(windows, target_os = "linux"))]
            if let Err(e) = app.deep_link().register_all() {
                eprintln!("deep link registration failed: {e}");
            }
            let link_handle = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if let Some(id) = node_id_from_url(url.as_str()) {
                        show_main(&link_handle);
                        let _ = link_handle.emit_to(MAIN, "open-node", id);
                    }
                }
            });

            if let Err(e) = app.global_shortcut().register(capture_shortcut) {
                eprintln!("quick-capture shortcut unavailable: {e}");
            }

            let show = MenuItem::with_id(app, "show", "Show Hecate", true, None::<&str>)?;
            let capture = MenuItem::with_id(app, "capture", "Quick capture", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Hecate", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &capture, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Hecate")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "capture" => toggle_quick_capture(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running hecate desktop application");
}

#[cfg(test)]
mod tests {
    use super::node_id_from_url;

    #[test]
    fn parses_node_links() {
        assert_eq!(node_id_from_url("hecate://node/01HABC"), Some("01HABC".into()));
        assert_eq!(node_id_from_url("hecate://node/01HABC/"), Some("01HABC".into()));
        assert_eq!(node_id_from_url("hecate://node/"), None);
        assert_eq!(node_id_from_url("hecate://node/a b"), None);
        assert_eq!(node_id_from_url("hecate://other/01HABC"), None);
        assert_eq!(node_id_from_url("https://node/01HABC"), None);
    }
}
