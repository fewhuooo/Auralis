mod crypto;
mod document_cache;
mod document_packager;
mod document_upload;
mod http_client;
mod local_asset_store;
mod local_database;
mod ocr_sidecar;
mod single_instance;
mod window_theme;
use tauri::Manager;
use tauri_plugin_log::{Target, TargetKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let instance_guard = match single_instance::try_acquire(&app_data_dir) {
                Ok(guard) => guard,
                Err(single_instance::SingleInstanceAcquireError::AlreadyRunning(existing)) => {
                    let focused = single_instance::focus_existing_window(existing.as_ref());
                    eprintln!(
                        "[Single Instance] another Auralis instance is already running for this data directory (focused_existing={focused}); exiting"
                    );
                    std::process::exit(0);
                }
                Err(single_instance::SingleInstanceAcquireError::Io(error)) => {
                    return Err(Box::new(error));
                }
            };
            let resource_dir = app.path().resource_dir()?;
            let image_root = app_data_dir.join("ocr-images");
            let runtime_temp = ocr_sidecar::runtime_temp_dir(&app.path().app_cache_dir()?);
            match ocr_sidecar::prepare_runtime_temp(&runtime_temp, false) {
                Ok(removed) if removed > 0 => {
                    eprintln!(
                        "[OCR Sidecar] removed {removed} stale private _MEI directories during startup"
                    );
                }
                Ok(_) => {}
                Err(error) => {
                    eprintln!(
                        "[OCR Sidecar] warning: startup runtime temp cleanup failed under {}: {error}",
                        runtime_temp.display()
                    );
                }
            }
            app.manage(ocr_sidecar::OcrSupervisorState::new(
                resource_dir,
                image_root,
                runtime_temp,
            ));
            let cache_root = app_data_dir.join("document-cache");
            let removed_cache_staging = document_cache::cleanup_staging_files_best_effort(
                &cache_root,
                std::time::Duration::from_secs(60 * 60),
            );
            if removed_cache_staging > 0 {
                eprintln!(
                    "[Document Cache] removed {removed_cache_staging} stale staging temp files during startup"
                );
            }
            app.manage(document_packager::DocumentPackagerState::new(cache_root));
            app.manage(document_upload::DocumentUploadState::default());
            app.manage(local_asset_store::LocalAssetUploadState::default());
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .clear_targets()
                        .target(Target::new(TargetKind::Stdout))
                        .build(),
                )?;
            }

            #[cfg(target_os = "windows")]
            {
                let mut main_hwnd = None;
                for window in app.webview_windows().values() {
                    window_theme::apply_theme(window, false);
                    if main_hwnd.is_none() {
                        main_hwnd = window.hwnd().ok().map(|hwnd| hwnd.0 as isize);
                    }
                }
                instance_guard.record_main_window(main_hwnd);
            }
            app.manage(instance_guard);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_theme::update_window_theme,
            window_theme::window_minimize,
            window_theme::window_toggle_maximize,
            window_theme::window_close,
            window_theme::window_is_maximized,
            crypto::crypto_generate_master_key,
            crypto::crypto_has_master_key,
            ocr_sidecar::ocr_warmup,
            ocr_sidecar::ocr_recognize_page,
            document_packager::document_package_begin,
            document_packager::document_package_append,
            document_packager::document_package_finish,
            document_packager::document_package_abort,
            document_packager::document_local_package_begin,
            document_packager::document_local_package_append,
            document_packager::document_local_package_finish,
            document_packager::document_local_package_abort,
            document_packager::document_local_cache_bind,
            document_packager::document_cache_delete,
            document_packager::document_local_cache_delete,
            document_upload::document_upload_put,
            document_upload::document_upload_cancel,
            local_database::initialize_local_database_pool,
            local_asset_store::import_local_asset,
            local_asset_store::import_local_asset_bytes,
            local_asset_store::resolve_local_asset,
            local_asset_store::read_local_asset_bytes,
            local_asset_store::local_asset_upload_put,
            local_asset_store::local_asset_upload_cancel,
            local_asset_store::download_local_asset,
            local_asset_store::delete_local_asset,
            local_asset_store::reconcile_local_assets,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                app_handle
                    .state::<document_upload::DocumentUploadState>()
                    .cancel_all();
                app_handle
                    .state::<local_asset_store::LocalAssetUploadState>()
                    .cancel_all();
                app_handle
                    .state::<document_packager::DocumentPackagerState>()
                    .abort_all();
                app_handle
                    .state::<ocr_sidecar::OcrSupervisorState>()
                    .shutdown();
            }
        });
}
