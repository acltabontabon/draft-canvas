mod agent;
#[cfg(test)]
mod bindings;
mod collab;
mod commands;
mod dialogs;
mod docio;
mod docs;
mod errors;
mod evidence;
mod explorer;
mod grants;
mod history;
mod library;
mod lifecycle;
mod menu;
mod originals;
mod paths;
#[cfg(windows)]
mod process_tree;
mod project;
mod quit;
mod recents;
mod recovery;
mod relay;
mod settings;
mod sources;
mod state;
mod terminate;
mod tray;
mod updater;
mod util;
mod watch;
mod window;
#[cfg(test)]
mod wiring;

use state::AppState;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

pub fn run() {
    let mut context = tauri::generate_context!();
    // An organization's policy that names the only relays allowed is the webview's to enforce, not
    // only the page's: its `connect-src` is narrowed to exactly them before the window exists.
    let managed = relay::managed();
    if let Some(tauri::utils::config::Csp::Policy(csp)) =
        context.config_mut().app.security.csp.as_mut()
    {
        *csp = relay::managed_csp(csp, &managed);
    }
    let app = tauri::Builder::default()
        // First, so a second launch is forwarded to the running app before anything else starts.
        .plugin(tauri_plugin_single_instance::init(
            lifecycle::second_instance,
        ))
        .plugin(tauri_plugin_dialog::init())
        // Driven from Rust only (`updater/`): the page is given no updater permission.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Size, position and maximised state only. Restoring visibility would show the window before
        // the page has drawn, and the app decides that moment itself (see `host_ready`).
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .on_menu_event(|app, event| menu::handle_event(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            commands::host::host_ready,
            commands::host::report_state,
            commands::host::quit_ack,
            commands::host::window_fullscreen,
            commands::documents::open_handle,
            commands::documents::save_document,
            commands::documents::save_as,
            commands::documents::rename_file,
            commands::documents::check_stamp,
            commands::documents::reveal,
            commands::documents::export_file,
            commands::documents::open_external,
            commands::docs::docs_status,
            commands::docs::docs_publish,
            commands::docs::docs_pick_markdown,
            commands::docs::docs_add_to_markdown,
            commands::docs::docs_reveal,
            commands::peek::peek_document,
            commands::peek::project_peek,
            commands::explorer::explorer_open,
            commands::explorer::explorer_list,
            commands::explorer::explorer_create_folder,
            commands::explorer::explorer_save_file,
            commands::explorer::explorer_peek,
            commands::explorer::explorer_add_project,
            commands::explorer::explorer_open_file,
            commands::explorer::explorer_close,
            commands::projects::pick_project,
            commands::projects::open_project,
            commands::projects::project_forget,
            commands::projects::project_scan,
            commands::projects::project_open_file,
            commands::projects::project_grant_file,
            commands::projects::project_move_file,
            commands::projects::project_trash_file,
            commands::projects::project_save_new,
            commands::recents::recents_list,
            commands::recents::recents_remove,
            commands::recents::recents_clear,
            commands::recovery::recovery_write,
            commands::recovery::recovery_list,
            commands::recovery::recovery_read,
            commands::recovery::recovery_discard,
            commands::recovery::recovery_trash,
            commands::recovery::recovery_deleted,
            commands::recovery::recovery_restore,
            commands::recovery::recovery_purge,
            commands::originals::install_evidence,
            commands::originals::originals_summary,
            commands::originals::originals_reveal,
            commands::originals::originals_remove,
            commands::history::history_list,
            commands::history::history_create,
            commands::history::history_remove,
            commands::history::history_meta,
            commands::history::history_write_meta,
            commands::history::history_write_snapshot,
            commands::history::history_update_ref,
            commands::history::history_read_ref,
            commands::history::history_list_refs,
            commands::history::history_read_commits,
            commands::history::history_read_snapshot,
            commands::history::history_log,
            commands::history::history_merge_bases,
            commands::history::history_is_ancestor,
            commands::history::history_write_tag,
            commands::history::history_list_tags,
            commands::history::history_journal_put,
            commands::history::history_journal_list,
            commands::history::history_journal_delete,
            commands::history::history_usage,
            commands::history::history_maintain,
            commands::history::history_pack_reachable,
            commands::history::history_import_begin,
            commands::history::history_import_commit,
            commands::history::history_import_abort,
            commands::history::history_binding_get,
            commands::history::history_binding_put,
            commands::history::history_binding_delete,
            commands::history::history_binding_list,
            commands::history::history_git_status,
            commands::history::history_remote_set,
            commands::history::history_remote_remove,
            commands::history::history_fetch,
            commands::history::history_push_preview,
            commands::history::history_push,
            commands::history::history_project_repo,
            commands::history::history_project_publish_branch,
            commands::history::history_project_commit_current,
            commands::history::history_project_push_preview,
            commands::history::history_project_push,
            commands::host::settings_set,
            commands::host::ask,
            commands::host::show_error,
            commands::updates::update_status,
            commands::updates::update_check,
            commands::updates::update_download,
            commands::updates::update_install,
            commands::updates::update_dismiss,
            commands::agent::agent_ack,
            commands::agent::agent_gate,
            commands::agent::agent_cancel,
            commands::agent::agent_progress,
            commands::agent::agent_respond,
            commands::agent::agent_status,
            commands::agent::agent_configure,
            commands::agent::agent_clients,
            commands::agent::agent_connect_client,
            commands::agent::agent_skills,
            commands::agent::agent_install_skill,
            commands::agent::agent_remove_skill,
            commands::agent::agent_proposal_list,
            commands::agent::agent_proposal_get,
            commands::agent::agent_proposal_begin_accept,
            commands::agent::agent_proposal_resolve,
            commands::collab::collab_lan_start,
            commands::collab::collab_lan_stop,
            commands::collab::collab_lan_send,
            commands::collab::collab_lan_close,
            commands::relay::relay_secret_get,
            commands::relay::relay_secret_set,
            commands::relay::relay_secret_delete,
            commands::relay::relay_policy_read,
            commands::sources::source_connect,
            commands::sources::source_reconnect,
            commands::sources::source_resolve,
            commands::sources::source_set_scope,
            commands::sources::source_list,
            commands::sources::source_read,
            commands::sources::source_revision,
            commands::sources::source_forget,
            commands::sources::source_open_in_editor,
            commands::sources::source_watch,
            commands::sources::source_observe,
            commands::sources::source_note,
            commands::sources::source_pending,
            commands::library::library_list,
            commands::library::library_scan,
            commands::library::library_read_batch,
            commands::library::library_cache_put,
            commands::library::library_meta_update,
            commands::library::library_set_policy,
            commands::library::library_clear_cache,
        ])
        .setup(lifecycle::setup)
        .build(context)
        .expect("Draft Canvas couldn't start");

    // Managed before the event loop runs, not in `setup`: a file double-clicked while the app is
    // starting arrives as an event that needs this state, possibly before `setup` has run.
    let resolver = app.path();
    let (Ok(config_dir), Ok(data_dir)) = (resolver.app_config_dir(), resolver.app_local_data_dir())
    else {
        eprintln!("Draft Canvas couldn't find its settings folder");
        std::process::exit(1);
    };
    // Before anything can write a document: a 1.x file is never replaced without its copy.
    let version = app.package_info().version.to_string();
    originals::configure(&data_dir, &version);
    let state = AppState::new(&config_dir, &data_dir);
    state.settings.set_app_version(&version);
    // Connections of documents that are gone do not wait to be found by a document that takes
    // their place.
    sources::drop_orphans(&state);
    app.manage(state);
    app.manage(std::sync::Arc::new(agent::Agent::new(&data_dir)));
    app.manage(collab::Relay::for_app(app.handle()));

    app.run(lifecycle::on_run_event);
}
