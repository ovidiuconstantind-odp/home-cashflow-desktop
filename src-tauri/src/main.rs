// Fereastra aplicației; la pornire instalează singură versiunea nouă, dacă există.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;

// Pagina nu poate descărca fișiere în fereastra aplicației: copia se salvează aici, după ce utilizatorul alege locul.
#[tauri::command]
async fn save_backup(app: tauri::AppHandle, name: String, text: String) -> Result<bool, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("Copie de siguranță", &["json", "txt"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())?;
    Ok(true)
}

async fn update(app: tauri::AppHandle) -> tauri_plugin_updater::Result<()> {
    if let Some(update) = app.updater()?.check().await? {
        // Semnătura este verificată înainte de instalare.
        update.download_and_install(|_, _| {}, || {}).await?;
        app.restart();
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_backup])
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                // Fără internet sau fără versiune publicată: aplicația merge mai departe.
                let _ = update(handle).await;
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("aplicația nu a putut porni");
}
