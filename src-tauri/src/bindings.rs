//! Wire declarations are checked on every Rust test run; regeneration is explicit.
use ts_rs::TS;

#[test]
fn desktop_wire_types_match_rust() {
    let config = ts_rs::Config::default();
    let declarations = [
        crate::commands::documents::OpenedDoc::decl(&config),
        crate::commands::documents::SavedAs::decl(&config),
        crate::commands::documents::SaveResult::decl(&config),
        crate::commands::docs::DocsImage::decl(&config),
        crate::commands::docs::DocsStatus::decl(&config),
        crate::commands::docs::DocsPublished::decl(&config),
        crate::commands::docs::MarkdownFile::decl(&config),
        crate::commands::docs::MarkdownSaveResult::decl(&config),
        crate::commands::projects::ProjectInfo::decl(&config),
        crate::commands::projects::MovedFile::decl(&config),
        crate::project::ProjectFile::decl(&config),
        crate::project::SourceLiving::decl(&config),
        crate::project::Scan::decl(&config),
        crate::explorer::ExplorerKind::decl(&config),
        crate::explorer::ExplorerLocation::decl(&config),
        crate::explorer::ExplorerPlace::decl(&config),
        crate::explorer::ExplorerEntry::decl(&config),
        crate::explorer::ExplorerDirectory::decl(&config),
        crate::explorer::ExplorerStart::decl(&config),
        crate::commands::explorer::ExplorerSaveResult::decl(&config),
        crate::updater::UpdateInfo::decl(&config),
        crate::updater::Phase::decl(&config),
        crate::updater::Stage::decl(&config),
        crate::updater::FailureKind::decl(&config),
        crate::updater::Failure::decl(&config),
        crate::updater::Snapshot::decl(&config),
        crate::state::MenuCommand::decl(&config),
        crate::state::HostEvent::decl(&config),
        crate::collab::Started::decl(&config),
        crate::relay::PolicyRead::decl(&config),
        crate::commands::relay::RelayState::decl(&config),
        crate::library::Policy::decl(&config),
        crate::library::CoverageState::decl(&config),
        crate::library::Coverage::decl(&config),
        crate::library::RootState::decl(&config),
        crate::library::Location::decl(&config),
        crate::library::Stamp::decl(&config),
        crate::library::ManualTitle::decl(&config),
        crate::library::UserMeta::decl(&config),
        crate::library::Derived::decl(&config),
        crate::library::DeskEntry::decl(&config),
        crate::library::store::SavedSearch::decl(&config),
        crate::library::CollectionInfo::decl(&config),
        crate::library::FolioInfo::decl(&config),
        crate::library::LibraryListing::decl(&config),
        crate::library::ScanDelta::decl(&config),
        crate::library::ReadOutcome::decl(&config),
        crate::library::Rebound::decl(&config),
        crate::library::Replaced::decl(&config),
        crate::library::ReadItem::decl(&config),
        crate::library::CacheRecordIn::decl(&config),
        crate::library::CachePut::decl(&config),
        crate::library::Patch::decl(&config),
        crate::library::MetaUpdated::decl(&config),
        crate::library::Cleared::decl(&config),
    ];
    let generated = format!(
        "// Generated from Rust by npm run desktop:bindings. Do not edit.\n{}\n",
        declarations
            .iter()
            .map(|s| format!("export {s}")
                .lines()
                .map(str::trim_end)
                .collect::<Vec<_>>()
                .join("\n"))
            .collect::<Vec<_>>()
            .join("\n")
    );
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/desktop/wire.ts");
    if std::env::var_os("DRAFT_CANVAS_WRITE_BINDINGS").is_some() {
        std::fs::write(&path, &generated).unwrap();
    }
    // Git may check out this text file as CRLF on Windows; only declaration drift matters.
    assert_eq!(
        std::fs::read_to_string(path).unwrap().replace("\r\n", "\n"),
        generated,
        "Run npm run desktop:bindings and commit the generated declarations"
    );
}
