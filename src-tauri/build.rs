// Every command is listed here so Tauri generates an `allow-<command>` permission for each one and the
// webview can call nothing that isn't named in capabilities/default.json. Adding a command to the
// handler without adding it here (and there) makes the call fail at runtime, not silently succeed.
const COMMANDS: &[&str] = &[
    "host_ready",
    "report_state",
    "quit_ack",
    "open_handle",
    "save_document",
    "save_as",
    "rename_file",
    "check_stamp",
    "reveal",
    "export_file",
    "open_external",
    "docs_status",
    "docs_publish",
    "docs_pick_markdown",
    "docs_add_to_markdown",
    "docs_reveal",
    "peek_document",
    "project_peek",
    "explorer_open",
    "explorer_list",
    "explorer_create_folder",
    "explorer_save_file",
    "explorer_peek",
    "explorer_add_project",
    "explorer_open_file",
    "explorer_close",
    "pick_project",
    "open_project",
    "project_forget",
    "project_scan",
    "project_open_file",
    "project_grant_file",
    "project_move_file",
    "project_save_new",
    "recents_list",
    "recents_remove",
    "recents_clear",
    "recovery_write",
    "recovery_list",
    "recovery_read",
    "recovery_discard",
    "install_evidence",
    "originals_summary",
    "originals_reveal",
    "originals_remove",
    "history_list",
    "history_create",
    "history_remove",
    "history_meta",
    "history_write_meta",
    "history_write_snapshot",
    "history_update_ref",
    "history_read_ref",
    "history_list_refs",
    "history_read_commits",
    "history_read_snapshot",
    "history_log",
    "history_merge_bases",
    "history_is_ancestor",
    "history_write_tag",
    "history_list_tags",
    "history_journal_put",
    "history_journal_list",
    "history_journal_delete",
    "history_usage",
    "history_maintain",
    "history_pack_reachable",
    "history_import_begin",
    "history_import_commit",
    "history_import_abort",
    "history_binding_get",
    "history_binding_put",
    "history_binding_delete",
    "history_binding_list",
    "history_git_status",
    "history_remote_set",
    "history_remote_remove",
    "history_fetch",
    "history_push_preview",
    "history_push",
    "history_project_repo",
    "history_project_publish_branch",
    "history_project_commit_current",
    "history_project_push_preview",
    "history_project_push",
    "settings_set",
    "ask",
    "show_error",
    "update_status",
    "update_check",
    "update_download",
    "update_install",
    "update_dismiss",
    "agent_ack",
    "agent_gate",
    "agent_cancel",
    "agent_progress",
    "agent_respond",
    "agent_status",
    "agent_configure",
    "agent_clients",
    "agent_connect_client",
    "agent_skills",
    "agent_install_skill",
    "agent_remove_skill",
    "agent_proposal_list",
    "agent_proposal_get",
    "agent_proposal_begin_accept",
    "agent_proposal_resolve",
    "collab_lan_start",
    "collab_lan_stop",
    "collab_lan_send",
    "collab_lan_close",
    "relay_secret_get",
    "relay_secret_set",
    "relay_secret_delete",
    "relay_policy_read",
    "source_connect",
    "source_reconnect",
    "source_resolve",
    "source_set_scope",
    "source_list",
    "source_read",
    "source_revision",
    "source_forget",
    "source_open_in_editor",
    "source_watch",
    "source_observe",
    "source_note",
    "source_pending",
];

fn main() {
    let mut attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    if embed_windows_manifest() {
        attributes = attributes
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    }
    tauri_build::try_build(attributes).expect("failed to run the Tauri build script");
}

// Tauri embeds its Windows manifest (Common Controls v6) as a resource of the app binary only, so the
// unit-test binary linked without it and died on start with STATUS_ENTRYPOINT_NOT_FOUND once the lib
// grew a reference into comctl32 v6. Handing the same manifest to the linker reaches every binary this
// crate links, tests included.
fn embed_windows_manifest() -> bool {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os != "windows" || target_env != "msvc" {
        return false;
    }
    let manifest =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    true
}
