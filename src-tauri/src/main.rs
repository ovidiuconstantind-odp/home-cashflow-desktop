// Fereastra aplicației; la pornire instalează singură versiunea nouă, dacă există.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri_plugin_updater::UpdaterExt;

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
