#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod backup_schedule;
mod store;
mod task_alarms;

use rusqlite::params;
use serde_json::Value;
use std::{collections::HashMap, fs, io::Write, path::Path, time::Duration};
use store::{attachment_location, Result, Store};
use tauri::{
    menu::{MenuBuilder, SubmenuBuilder},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tempfile::NamedTempFile;
use uuid::Uuid;

fn message<T>(result: Result<T>) -> std::result::Result<T, String> {
    result.map_err(|error| error.to_string())
}

#[tauri::command]
fn load_workspace(store: State<'_, Store>) -> std::result::Result<Option<Value>, String> {
    message(store.load())
}

#[tauri::command]
fn save_workspace(
    store: State<'_, Store>,
    workspace: Value,
    index: HashMap<String, String>,
) -> std::result::Result<(), String> {
    message(store.save(&workspace, &index))
}

#[tauri::command]
fn search_pages(
    store: State<'_, Store>,
    query: String,
) -> std::result::Result<Vec<String>, String> {
    message(store.search(&query))
}

#[tauri::command]
fn page_history(store: State<'_, Store>, id: String) -> std::result::Result<Vec<Value>, String> {
    message(store.history(&id))
}

fn import_file(store: &Store, source: &Path, image_only: bool) -> Result<String> {
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("Attachment");
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| {
            !value.is_empty()
                && value.len() <= 8
                && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
        })
        .unwrap_or("bin")
        .to_ascii_lowercase();
    let category = match extension.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "avif" | "bmp" | "webp" | "svg" => "images",
        "pdf" => "pdfs",
        _ => "documents",
    };
    if image_only && category != "images" {
        return Err("Choose a supported image file.".into());
    }
    let input = fs::File::open(source)?;
    if !input.metadata()?.is_file() {
        return Err("Choose a regular file.".into());
    }
    let mut input = std::io::Read::take(input, 100_000_001);
    let id = Uuid::new_v4().to_string();
    let relative = format!("attachments/{category}/{id}.{extension}");
    let destination = attachment_location(&store.root, &relative, &id)?;
    let folder = destination.parent().ok_or("Missing attachment directory")?;
    fs::create_dir_all(folder)?;
    let mut output = NamedTempFile::new_in(folder)?;
    let size = std::io::copy(&mut input, &mut output)?;
    if size > 100_000_000 {
        return Err("Attachments are limited to 100 MB.".into());
    }
    output.as_file().sync_all()?;
    let connection = store.lock()?;
    output.persist_noclobber(&destination)?;
    if let Err(error) = connection.execute(
        "INSERT INTO attachments VALUES(?1,?2,?3,?4)",
        params![id, name, relative, size as i64],
    ) {
        let _ = fs::remove_file(destination);
        return Err(error.into());
    }
    Ok(format!("attachment:{id}"))
}

#[tauri::command]
async fn pick_attachment(
    app: AppHandle,
    image_only: bool,
) -> std::result::Result<Option<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picker = app.dialog().file().set_title(if image_only {
            "Choose an image"
        } else {
            "Import an attachment"
        });
        let picker = if image_only {
            picker.add_filter(
                "Images",
                &["png", "jpg", "jpeg", "gif", "avif", "bmp", "webp", "svg"],
            )
        } else {
            picker
        };
        message((|| {
            let Some(selected) = picker.blocking_pick_file() else {
                return Ok(None);
            };
            let path = selected.into_path()?;
            let source = import_file(&app.state::<Store>(), &path, image_only)?;
            let label = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Attachment");
            Ok(Some(
                serde_json::json!({ "source": source, "label": label }),
            ))
        })())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn attachment_path(
    store: State<'_, Store>,
    attachment: String,
) -> std::result::Result<String, String> {
    message((|| {
        let connection = store.lock()?;
        let relative: String = connection.query_row(
            "SELECT relative_path FROM attachments WHERE id=?1",
            [&attachment],
            |row| row.get(0),
        )?;
        Ok(attachment_location(&store.root, &relative, &attachment)?
            .to_string_lossy()
            .into_owned())
    })())
}

#[tauri::command]
fn open_attachment(
    app: AppHandle,
    store: State<'_, Store>,
    attachment: String,
) -> std::result::Result<(), String> {
    let path = attachment_path(store, attachment)?;
    let extension = Path::new(&path)
        .extension()
        .and_then(|item| item.to_str())
        .unwrap_or_default();
    if !matches!(
        extension,
        "pdf"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "avif"
            | "bmp"
            | "webp"
            | "svg"
            | "txt"
            | "md"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "odt"
            | "ods"
            | "odp"
            | "csv"
            | "mp3"
            | "mp4"
            | "wav"
            | "webm"
    ) {
        return app
            .opener()
            .reveal_item_in_dir(path)
            .map_err(|error| error.to_string());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> std::result::Result<(), String> {
    let parsed = url
        .parse::<tauri::Url>()
        .map_err(|error| error.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host().is_none() {
        return Err("Only HTTP and HTTPS links can open in the browser.".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn backup_workspace(app: AppHandle) -> std::result::Result<Option<String>, String> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = worker
            .dialog()
            .file()
            .set_title("Back up RedSpace")
            .set_file_name("RedSpace.edubak")
            .add_filter("RedSpace backup", &["edubak"])
            .blocking_save_file();
        message((|| {
            let Some(selected) = selected else {
                return Ok(None);
            };
            let mut path = selected.into_path()?;
            if path.extension().is_none() {
                path.set_extension("edubak");
            }
            worker.state::<Store>().backup(&path)?;
            Ok(Some(path.to_string_lossy().into_owned()))
        })())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn restore_workspace(app: AppHandle) -> std::result::Result<Option<Value>, String> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = worker
            .dialog()
            .file()
            .set_title("Restore a RedSpace backup")
            .add_filter("RedSpace backup", &["edubak"])
            .blocking_pick_file();
        message((|| {
            let Some(selected) = selected else {
                return Ok(None);
            };
            Ok(Some(
                worker.state::<Store>().restore(&selected.into_path()?)?,
            ))
        })())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn export_markdown(
    app: AppHandle,
    name: String,
    text: String,
) -> std::result::Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .set_title("Export Markdown")
            .set_file_name(name)
            .add_filter("Markdown", &["md"])
            .blocking_save_file();
        message((|| {
            let Some(selected) = selected else {
                return Ok(false);
            };
            let mut path = selected.into_path()?;
            if path.extension().is_none() {
                path.set_extension("md");
            }
            let folder = path
                .parent()
                .ok_or("The export needs a destination folder.")?;
            let mut output = NamedTempFile::new_in(folder)?;
            output.write_all(text.as_bytes())?;
            output.as_file().sync_all()?;
            output.persist(path)?;
            Ok(true)
        })())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn finish_close(app: AppHandle) {
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            load_workspace,
            save_workspace,
            search_pages,
            page_history,
            pick_attachment,
            attachment_path,
            open_attachment,
            open_external,
            backup_workspace,
            restore_workspace,
            finish_close,
            export_markdown,
        ])
        .setup(|app| {
            let store = Store::open(app.path().app_data_dir()?)
                .map_err(|error| -> Box<dyn std::error::Error> { error })?;
            app.manage(store);
            task_alarms::start(app.handle().clone());
            let file = SubmenuBuilder::new(app, "File")
                .text("new-page", "New page")
                .text("new-folder", "New folder")
                .separator()
                .text("save", "Save now")
                .text("export", "Export Markdown")
                .text("backup", "Back up workspace")
                .separator()
                .text("quit", "Exit RedSpace")
                .build()?;
            let view = SubmenuBuilder::new(app, "View")
                .text("search", "Search workspace")
                .text("commands", "Workspace commands")
                .text("toggle-sidebar", "Toggle sidebar")
                .text("settings", "Settings")
                .build()?;
            app.set_menu(MenuBuilder::new(app).items(&[&file, &view]).build()?)?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(5));
                loop {
                    if let Err(error) = handle.state::<Store>().automatic_backup() {
                        eprintln!("RedSpace automatic backup: {error}");
                    }
                    std::thread::sleep(Duration::from_secs(60));
                }
            });
            Ok(())
        })
        .on_menu_event(|app, event| {
            if let Some(window) = app.get_webview_window("main") {
                if event.id().as_ref() == "quit" {
                    let _ = window.close();
                } else {
                    let _ = app.emit_to("main", "workspace-action", event.id().as_ref());
                }
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.emit("workspace-action", "close").is_ok() {
                    api.prevent_close();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to initialize RedSpace")
        .run(|_, _| {});
}
