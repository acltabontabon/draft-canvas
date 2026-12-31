//! One tool call, from an authenticated connection to an answer: scope, the ledger, the trip to the
//! page, and — for a new diagram — the file write itself, which only Rust may make.
//!
//! The order is the contract: access and scope are checked on every call (a replay included); the
//! ledger is consulted before anything else, so a retry of a request that succeeded gets its first
//! answer instead of a revision conflict; and every step that changes something is written to the
//! ledger before it happens.

use super::ledger::{Begin, Entry, Stage};
use super::page::{Budgets, Failure};
use super::proposals::{Proposal, ProposalStatus};
use super::scope::{self, enabled_projects, in_scope, Diagram, Lookup, Project};
use super::{Agent, ClaimError, InflightGuard};
use crate::docio::{
    create_new_atomic, ensure_document_size, read_document, unique_name, write_atomic, WriteOutcome,
};
use crate::paths::{display_path, sanitize_stem, DOC_EXT};
use crate::state::{AppState, HostEvent};
use crate::util::{now_ms, sha256_hex};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// A tool's failure, as the agent sees it: a stable code to branch on, a sentence to show, and
/// where relevant what to do next. Never a stack trace, a path outside scope, or document content.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolError {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retryable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl ToolError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            hint: None,
            retryable: None,
            details: None,
        }
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn retryable(mut self) -> Self {
        self.retryable = Some(true);
        self
    }

    pub fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

pub type ToolResult = Result<Value, ToolError>;

const TOOLS: &[&str] = &[
    "get_capabilities",
    "list_diagrams",
    "read_diagram",
    "read_attachment",
    "read_selection",
    "get_implementation_context",
    "render_diagram",
    "create_diagram",
    "update_diagram",
    "preview_diagram",
    "submit_proposal",
    "get_proposal",
    "list_proposals",
    "diagram_history",
];

/// The whole request, as stored for comparison: keys sorted at every level, `requestId` left out
/// (it is the key, not the content). Two requests with the same content hash the same however their
/// fields were ordered.
pub fn fingerprint(tool: &str, args: &Value) -> String {
    fn canonical(value: &Value, out: &mut String) {
        match value {
            Value::Object(map) => {
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                out.push('{');
                for (i, key) in keys.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&serde_json::to_string(key).unwrap_or_default());
                    out.push(':');
                    canonical(&map[*key], out);
                }
                out.push('}');
            }
            Value::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    canonical(item, out);
                }
                out.push(']');
            }
            other => out.push_str(&other.to_string()),
        }
    }
    let mut stripped = args.clone();
    if let Value::Object(map) = &mut stripped {
        map.remove("requestId");
    }
    let mut text = String::from(tool);
    text.push('\n');
    canonical(&stripped, &mut text);
    sha256_hex(text.as_bytes())
}

/// Runs one tool call. `calls` is how the connection finds this call's page request to cancel it.
pub async fn call(agent: &Agent, tool: &str, args: Value, calls: &CallRegistry) -> ToolResult {
    if calls.is_cancelled() {
        return Err(failure_error(Failure::Cancelled));
    }
    let Some(app) = agent.app().cloned() else {
        return Err(unavailable());
    };
    if !TOOLS.contains(&tool) {
        return Err(ToolError::new(
            "UNKNOWN_TOOL",
            format!("There is no tool named {tool}."),
        ));
    }
    if !app.state::<AppState>().settings.get().agent_access {
        return Err(not_enabled());
    }
    let args = match args {
        Value::Object(map) => Value::Object(map),
        Value::Null => Value::Object(Map::new()),
        _ => {
            return Err(ToolError::new(
                "INVALID_INPUT",
                "Arguments must be an object.",
            ))
        }
    };
    let projects = enabled_projects(&app.state::<AppState>());
    match tool {
        "get_capabilities" => to_page(agent, &app, tool, &args, json!({}), calls).await,
        "list_diagrams" => list(agent, &app, &projects, &args, calls).await,
        "read_attachment" => read_attachment(agent, &app, &projects, &args, calls).await,
        "read_diagram" => read(agent, &app, &projects, &args, calls).await,
        "read_selection" => read_selection(agent, &app, &projects, &args, calls).await,
        "diagram_history" => diagram_history(agent, &app, &projects, &args, calls).await,
        "get_implementation_context" => {
            implementation_context(agent, &app, &projects, &args, calls).await
        }
        "preview_diagram" => preview(agent, &app, &projects, &args, calls).await,
        "render_diagram" => render(agent, &app, &projects, &args, calls).await,
        "create_diagram" => create(agent, &app, &projects, &args, calls).await,
        "update_diagram" => update(agent, &app, &projects, &args, calls).await,
        "submit_proposal" => submit_proposal(agent, &app, &projects, &args, calls).await,
        "get_proposal" => {
            // The proposal's own diagram, if it is the one open: only then can a page revision help.
            let wanted = args
                .get("proposalId")
                .and_then(Value::as_str)
                .and_then(|id| agent.with_proposals(|s| s.get(id).map(|p| p.diagram_id.clone())))
                .flatten();
            let live = open_revisions(agent, &app, &projects, calls, |id| {
                wanted.as_deref() == Some(id)
            })
            .await;
            get_proposal(agent, &projects, &args, live.as_ref())
        }
        "list_proposals" => {
            let filter = args.get("diagramId").and_then(Value::as_str);
            let live = open_revisions(agent, &app, &projects, calls, |id| {
                filter.is_none_or(|f| f == id)
                    && agent
                        .with_proposals(|s| !s.list(Some(id)).is_empty())
                        .unwrap_or(false)
            })
            .await;
            list_proposals(agent, &projects, &args, live.as_ref())
        }
        _ => unreachable!(),
    }
}

fn unavailable() -> ToolError {
    ToolError::new(
        "APP_UNAVAILABLE",
        "Draft Canvas isn't ready to take requests.",
    )
    .hint("Open Draft Canvas, then try again.")
    .retryable()
}

fn not_enabled() -> ToolError {
    ToolError::new("NOT_ENABLED", "Agent access is turned off in Draft Canvas.").hint(
        "In Draft Canvas, open Settings → AI agents and turn on agent access for a project folder.",
    )
}

fn request_id(args: &Value) -> Result<String, ToolError> {
    let id = args
        .get("requestId")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) {
        return Err(ToolError::new(
            "INVALID_INPUT",
            "requestId is required: 1–128 printable characters, unique per intended change.",
        )
        .hint("Nothing was changed. Provide a requestId such as a new UUID and send the request again.")
        .details(json!({"path": "/requestId"})));
    }
    Ok(id.to_string())
}

fn diagram_id(args: &Value) -> Result<String, ToolError> {
    args.get("diagramId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .ok_or_else(|| {
            ToolError::new("INVALID_INPUT", "diagramId must be a nonempty string of at most 128 bytes.")
                .hint("Nothing was changed. Use the diagramId returned by list_diagrams or an earlier receipt.")
                .details(json!({"path": "/diagramId"}))
        })
}

fn locate(agent: &Agent, projects: &[Project], id: &str) -> Result<Diagram, ToolError> {
    if projects.is_empty() {
        return Err(not_enabled());
    }
    let found = agent.index.find(projects, id);
    // The one on screen is found where it is: past the depth a walk reaches, and as the one meant when
    // a copied file carries the same id. A refusal that only said "rename one" had no way out, since a
    // name is not what the id is read from.
    if found.is_err() {
        let open = agent
            .active()
            .and_then(|a| scope::diagram_at(projects, &a.path));
        if let Some(diagram) = open.filter(|d| d.diagram_id == id) {
            return Ok(diagram);
        }
    }
    found.map_err(|lookup| match lookup {
            Lookup::NotFound { incomplete } if !incomplete.is_empty() => ToolError::new(
                "NOT_FOUND",
                format!("No diagram with id {id} was found, but the search of {} stopped before it had looked everywhere (the folder is very large).", incomplete.join(", ")),
            )
            .hint("It may be deeper in that folder than the search reaches. Ask the person to open it in Draft Canvas, or to switch agent access on for the smaller folder it lives in; don't create a replacement unless they ask for one.")
            .details(json!({"incompleteProjects": incomplete})),
            Lookup::NotFound { .. } => ToolError::new(
                "NOT_FOUND",
                format!("No diagram with id {id} in the folders agents may use."),
            )
            .hint("It may have been deleted, or moved out of the folders agents may use. Tell the person and ask which diagram to use (list_diagrams shows what is in scope); don't create a replacement unless they ask for one."),
            Lookup::Ambiguous(paths) => ToolError::new(
                "AMBIGUOUS_DIAGRAM",
                format!("More than one file carries the id {id} (a copied file)."),
            )
            .hint("Ask the person which one they mean and to open it in Draft Canvas, then send this again: the open one is used. Renaming a file doesn't change its id.")
            .details(json!({"paths": paths})),
        })
}

/// The diagram a read names, or the one on screen when it names none: only the open diagram has a
/// selection or a history to give, so its id was one more call for an answer there was no choice in.
fn named_or_open(agent: &Agent, projects: &[Project], args: &Value) -> Result<Diagram, ToolError> {
    if args.get("diagramId").is_some_and(|id| !id.is_null()) {
        return locate(agent, projects, &diagram_id(args)?);
    }
    if projects.is_empty() {
        return Err(not_enabled());
    }
    agent
        .active()
        .and_then(|a| scope::diagram_at(projects, &a.path))
        .ok_or_else(|| {
            ToolError::new(
                "NOT_ACTIVE",
                if agent.draft_open() {
                    "What is open is a draft that isn't saved to a file yet, so no tool can reach it."
                } else {
                    "No diagram from a folder agents may use is open in Draft Canvas."
                },
            )
            .hint("Ask the person to open the diagram, or to save the draft to a folder agents may use.")
        })
}

/// Refuses an argument a list doesn't take, and a cursor it didn't give: ignored, a misspelled filter
/// answered with every diagram, and a stale cursor with the first page again.
fn check_list_args(args: &Value, takes: &[&str]) -> Result<usize, ToolError> {
    let wrong = |path: String, message: String| {
        Err(ToolError::new("INVALID_INPUT", message).details(json!({"path": path})))
    };
    if let Some(key) = args
        .as_object()
        .and_then(|map| map.keys().find(|key| !takes.contains(&key.as_str())))
    {
        let key: String = key.chars().take(64).collect();
        return wrong(
            format!("/{key}"),
            format!(
                "{key} is not an argument here; it takes {}.",
                takes.join(", ")
            ),
        );
    }
    match args.get("cursor") {
        None | Some(Value::Null) => Ok(0),
        Some(cursor) => match cursor
            .as_str()
            .and_then(|c| c.strip_prefix("o:"))
            .and_then(|n| n.parse::<usize>().ok())
        {
            Some(offset) => Ok(offset),
            None => wrong(
                "/cursor".into(),
                "cursor must be the one the page before gave. Leave it out to start again.".into(),
            ),
        },
    }
}

/// Resolve again at the point of use: a page may spend seconds preparing a change, during which a
/// directory or document can be replaced with a symlink leading outside the granted folders.
fn checked_path(projects: &[Project], path: &std::path::Path) -> Result<PathBuf, ToolError> {
    let path = dunce::canonicalize(path).map_err(|_| {
        ToolError::new(
            "NOT_FOUND",
            "That diagram or folder is no longer available.",
        )
    })?;
    if !projects.iter().any(|p| path.starts_with(&p.root)) {
        return Err(ToolError::new(
            "OUT_OF_SCOPE",
            "That path is no longer in a folder agents may use.",
        ));
    }
    Ok(path)
}

// ─── list_diagrams ──────────────────────────────────────────────────────────────────────────────

const LIST_PAGE_MAX: usize = 50;
/// A page nobody gave a size: rows cost about 190 bytes each, and most calls want the open diagram.
const LIST_PAGE: usize = 25;
/// A title lookup answers with at most this many candidates — enough to ask the person which.
const QUERY_MAX: usize = 20;

/// How a title is compared: trimmed, case and inner spacing ignored.
fn title_key(title: &str) -> String {
    title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// The words of a title or a path as someone would say them: no punctuation, no case.
fn words_of(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect()
}

/// How well a diagram answers a query: 0 its title exactly, 1 the query is in its title, 2 every word
/// of the query begins a word of its title or path, in any order. "checkout payments" is how someone
/// asks for "Payments - Checkout", and it used to find nothing.
fn query_rank(d: &Diagram, query: &str, words: &[String]) -> Option<u8> {
    let title = title_key(&d.title);
    if title == query {
        return Some(0);
    }
    if title.contains(query) {
        return Some(1);
    }
    let own = words_of(&format!("{} {}", d.title, d.path));
    (!words.is_empty()
        && words.iter().all(|word| {
            own.iter()
                .any(|candidate| candidate.starts_with(word.as_str()))
        }))
    .then_some(2)
}

async fn list(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    if projects.is_empty() {
        return Err(not_enabled());
    }
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .map(title_key)
        .filter(|q| !q.is_empty());
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|n| (n as usize).clamp(1, LIST_PAGE_MAX))
        .unwrap_or(if query.is_some() {
            QUERY_MAX
        } else {
            LIST_PAGE
        });
    let offset = check_list_args(args, &["query", "project", "limit", "cursor"])?;
    let project_filter = args.get("project").and_then(Value::as_str);
    if let Some(name) = project_filter.filter(|name| !projects.iter().any(|p| p.name == *name)) {
        return Err(no_such_project(projects, name));
    }
    let active = agent.active();
    let listing = agent.index.listing(projects);
    // Resolved once, not per diagram listed; and the open one is found in this same walk; a second
    // walk of every project for it cost up to as long as the listing itself.
    let open_path = active
        .as_ref()
        .and_then(|a| dunce::canonicalize(&a.path).ok());
    let is_open =
        |d: &Diagram| open_path.is_some() && dunce::canonicalize(&d.absolute).ok() == open_path;
    let open_diagram = listing
        .diagrams
        .iter()
        .find(|d| is_open(d))
        .cloned()
        .or_else(|| {
            // Deeper than the walk goes, and on screen all the same.
            active
                .as_ref()
                .and_then(|a| scope::diagram_at(projects, &a.path))
        });
    // "The current diagram": what the person has open right now — which may not be the diagram this
    // conversation has been working on, and is never substituted for it. Asked first: its revision is
    // the page's while it holds unsaved edits, and its row in the list says the same one.
    let active_said = match &active {
        Some(open) => active_context(agent, app, open_diagram, open, calls).await,
        None if agent.draft_open() => json!({
            "savedToFile": false,
            "note": "The person has a draft open that isn't saved to a file yet, so no tool can read or change it. Ask them to save it to a folder agents may use.",
        }),
        None => Value::Null,
    };
    let in_scope: Vec<Diagram> = listing
        .diagrams
        .into_iter()
        .filter(|d| project_filter.is_none_or(|p| d.project == p))
        .collect();
    let in_scope_count = in_scope.len();
    let known: std::collections::HashMap<String, String> = in_scope
        .iter()
        .map(|d| (d.diagram_id.clone(), d.revision.clone()))
        .collect();
    let mut titles: Vec<String> = Vec::new();
    // Exact title matches first: "update the Payments diagram" should find Payments before Payments v2.
    // A match by its words is offered only where the query as given is in no title.
    let all: Vec<Diagram> = match &query {
        None => in_scope,
        Some(q) => {
            let words = words_of(q);
            titles.extend(in_scope.iter().take(10).map(|d| d.title.clone()));
            let mut ranked: Vec<(u8, Diagram)> = in_scope
                .into_iter()
                .filter_map(|d| query_rank(&d, q, &words).map(|rank| (rank, d)))
                .collect();
            ranked.sort_by_key(|(rank, _)| *rank);
            let named = ranked.iter().any(|(rank, _)| *rank < 2);
            ranked
                .into_iter()
                .filter(|(rank, _)| !named || *rank < 2)
                .map(|(_, d)| d)
                .collect()
        }
    };
    let mut counts = std::collections::HashMap::<&str, usize>::new();
    for d in &all {
        *counts.entry(d.diagram_id.as_str()).or_default() += 1;
    }
    let page: Vec<Value> = all
        .iter()
        .skip(offset)
        .take(limit)
        .map(|d| {
            let open = is_open(d);
            let mut item = json!({
                "diagramId": d.diagram_id,
                "title": d.title,
                "project": d.project,
                "path": d.path,
                "revision": d.revision,
            });
            if open {
                item["open"] = json!(true);
                item["dirty"] = json!(active.as_ref().is_some_and(|a| a.dirty));
                if let Some(revision) = active_said.get("revision") {
                    item["revision"] = revision.clone();
                }
            }
            if counts.get(d.diagram_id.as_str()).copied().unwrap_or(0) > 1 {
                item["duplicateId"] = json!(true);
            }
            if query.as_ref().is_some_and(|q| title_key(&d.title) == *q) {
                item["exact"] = json!(true);
            }
            item
        })
        .collect();
    let next = offset + page.len();
    let mut result = json!({
        "diagrams": page,
        "projects": projects.iter().map(|p| p.name.clone()).collect::<Vec<_>>(),
        "total": all.len(),
        "complete": next >= all.len(),
    });
    if all.is_empty() && query.is_some() && in_scope_count > 0 {
        // Nothing found is not nothing there: an agent told only the first drew the diagram again.
        result["note"] = json!(format!("No title matches. {in_scope_count} {} in scope: list them without query before concluding it isn't there.", if in_scope_count == 1 { "diagram is" } else { "diagrams are" }));
        result["titles"] = json!(titles);
    }
    if next < all.len() {
        result["cursor"] = json!(format!("o:{next}"));
    }
    if !listing.incomplete.is_empty() {
        // Not the page's `complete`: this is the walk itself stopping short, in a folder too large to
        // search in full — a diagram can exist there and still be missing from this list.
        result["incompleteProjects"] = json!(listing.incomplete);
        result["note"] = json!("Some folders are too large to search in full, so diagrams deep inside them may be missing from this list.");
    }
    result["active"] = active_said;
    // As they stand now, and only the ones still in scope: a revision from hours ago was a conflict.
    let mut recent = agent.sessions.recent(&calls.session);
    recent.retain_mut(|r| match known.get(&r.diagram_id) {
        Some(revision) => {
            r.revision = if result["active"]["diagramId"] == json!(r.diagram_id) {
                result["active"]["revision"]
                    .as_str()
                    .unwrap_or(revision)
                    .to_string()
            } else {
                revision.clone()
            };
            true
        }
        None => project_filter.is_some() || !listing.incomplete.is_empty(),
    });
    if !recent.is_empty() {
        result["thisSession"] = json!(recent);
    }
    Ok(result)
}

/// The open document, described enough to target it: id, title, the revision to pass, and the view
/// (room) the person is in. Asked of the page, which alone knows an unsaved revision and the room;
/// if it can't say, what the file on disk says is given instead.
async fn active_context(
    agent: &Agent,
    app: &AppHandle,
    diagram: Option<Diagram>,
    open: &super::ActiveDoc,
    calls: &CallRegistry,
) -> Value {
    let Some(diagram) = diagram else {
        // Open, but not in a folder agents may use: say only that much.
        return json!({"inScope": false});
    };
    let mut out = json!({
        "diagramId": diagram.diagram_id,
        "title": diagram.title,
        "path": diagram.path,
        "project": diagram.project,
        "dirty": open.dirty,
    });
    if !open.dirty {
        out["revision"] = json!(diagram.revision);
    }
    if let Ok(page) = to_page(agent, app, "active_context", &json!({}), json!({}), calls).await {
        for key in ["revision", "title", "view"] {
            if let Some(value) = page.get(key) {
                out[key] = value.clone();
            }
        }
    }
    out
}

// ─── the page ───────────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
struct CallState {
    current: Option<u64>,
    cancelled: bool,
}

/// The page request one tool call is waiting on right now. Cancellation is sticky through folder
/// lookup and the gaps between page requests, so stopping before registration cannot be lost.
#[derive(Default)]
pub struct CallRegistry {
    state: std::sync::Mutex<CallState>,
    cancelled: tokio::sync::Notify,
    /// The agent session the call came from (see `session.rs`).
    pub session: String,
    /// Where this call's progress frames go: its connection's writer, and the call's own id there.
    progress: Option<ProgressSink>,
}

pub type ProgressSink = (tokio::sync::mpsc::Sender<Value>, u64);

impl CallRegistry {
    pub fn new(session: String) -> Self {
        Self {
            state: std::sync::Mutex::default(),
            cancelled: tokio::sync::Notify::new(),
            session,
            progress: None,
        }
    }

    /// What every request to the page carries about where the call came from.
    fn stamp(&self, context: &mut Value) {
        context["session"] = json!(self.session);
    }

    pub fn with_progress(mut self, out: tokio::sync::mpsc::Sender<Value>, call: u64) -> Self {
        self.progress = Some((out, call));
        self
    }

    /// The page is working on `page_id` for this call: cancellable, and its progress routed here.
    fn track(&self, agent: &Agent, page_id: u64) -> bool {
        let mut state = crate::util::lock(&self.state);
        if state.cancelled {
            agent.page.cancel(page_id);
            return false;
        }
        state.current = Some(page_id);
        if let Some(sink) = &self.progress {
            crate::util::lock(&agent.progress).insert(page_id, sink.clone());
        }
        true
    }

    fn untrack(&self, agent: &Agent, page_id: u64) {
        let mut state = crate::util::lock(&self.state);
        if state.current == Some(page_id) {
            state.current = None;
        }
        crate::util::lock(&agent.progress).remove(&page_id);
    }

    /// Synchronize cancellation with registration: either the live page is cancelled, or a later
    /// registration is refused. The page owns its gate and preserves work already committing.
    pub fn cancel(&self, agent: &Agent) {
        let mut state = crate::util::lock(&self.state);
        state.cancelled = true;
        if let Some(page_id) = state.current {
            agent.page.cancel(page_id);
        }
        drop(state);
        self.cancelled.notify_waiters();
    }

    async fn wait_cancelled(&self) {
        loop {
            let notified = self.cancelled.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.is_cancelled() {
                return;
            }
            notified.await;
        }
    }

    /// A proposal's disk write has no page commit gate. This synchronized check is its gate:
    /// cancellation either wins first or lets the atomic save finish. Release the lock before I/O,
    /// so a slow disk cannot block Stop or process termination.
    fn persist<T>(&self, save: impl FnOnce() -> Result<T, ToolError>) -> Result<T, ToolError> {
        let state = crate::util::lock(&self.state);
        if state.cancelled {
            return Err(failure_error(Failure::Cancelled));
        }
        drop(state);
        save()
    }

    pub fn is_cancelled(&self) -> bool {
        crate::util::lock(&self.state).cancelled
    }

    pub fn current(&self) -> Option<u64> {
        crate::util::lock(&self.state).current
    }
}

/// Sends a request to the page and waits for its answer. A page answer is either
/// `{"ok": true, "value": …}` or `{"ok": false, "error": {…}}`.
async fn to_page(
    agent: &Agent,
    app: &AppHandle,
    tool: &str,
    args: &Value,
    mut context: Value,
    calls: &CallRegistry,
) -> Result<Value, ToolError> {
    calls.stamp(&mut context);
    let state = app.state::<AppState>();
    let (id, rx) = agent.page.register();
    if !calls.track(agent, id) {
        agent.page.forget(id);
        return Err(failure_error(Failure::Cancelled));
    }
    let sent = state.events.emit(HostEvent::AgentRequest {
        id,
        tool: tool.to_string(),
        args: args.clone(),
        context,
    });
    if !sent {
        agent.page.forget(id);
        calls.untrack(agent, id);
        return Err(ToolError::new(
            "APP_STARTING",
            "Draft Canvas is running but its window hasn't finished loading.",
        )
        .hint("Wait a moment and try again.")
        .retryable());
    }
    let answer = agent.page.wait(id, rx, Budgets::default()).await;
    calls.untrack(agent, id);
    let value = answer.map_err(failure_error)?;
    if value.get("ok").and_then(Value::as_bool) == Some(true) {
        return Ok(value.get("value").cloned().unwrap_or(Value::Null));
    }
    Err(page_error(value.get("error")))
}

fn failure_error(failure: Failure) -> ToolError {
    match failure {
        Failure::Unresponsive => ToolError::new(
            "APP_UNRESPONSIVE",
            "Draft Canvas didn't respond. Nothing was changed.",
        )
        .hint("Its window may be suspended while hidden, or showing a dialog. Bring Draft Canvas forward and retry with the same requestId.")
        .retryable(),
        Failure::TimedOutBeforeCommit => ToolError::new(
            "TIMEOUT",
            "Draft Canvas took too long to prepare the change. Nothing was changed.",
        )
        .hint("Retry with the same requestId, or send a smaller batch.")
        .retryable(),
        Failure::OutcomeUnknown => outcome_unknown(),
        Failure::Cancelled => ToolError::new("CANCELLED", "The request was cancelled before anything was changed."),
    }
}

const CHECK_OUTCOME: &str = "Check with list_diagrams or read_diagram before sending anything again. Keep the same requestId when recovering the original request.";

fn outcome_unknown() -> ToolError {
    ToolError::new(
        "OUTCOME_UNKNOWN",
        "The change reached the commit gate and Draft Canvas couldn't confirm whether it took effect.",
    )
    .hint(CHECK_OUTCOME)
}

fn disk_outcome_unknown(error: crate::errors::AppError) -> ToolError {
    // A write can return an error after installing the file, for example while reading its stamp.
    // Keep the journal at Committing so another payload cannot claim this id.
    ToolError::new(
        "OUTCOME_UNKNOWN",
        format!("{} The write could not be confirmed.", error.message),
    )
    .hint(CHECK_OUTCOME)
}

fn request_id_mismatch() -> ToolError {
    ToolError::new(
        "REQUEST_ID_MISMATCH",
        "This requestId belongs to a different request.",
    )
    .hint("Use a fresh UUID for a separate change. Keep the original payload when checking its outcome.")
}

/// A page-reported failure. Its code is kept only when it is one this bridge knows; anything else
/// becomes a generic failure, so the page can't mint codes the documentation doesn't list.
fn page_error(error: Option<&Value>) -> ToolError {
    const KNOWN: &[&str] = &[
        "INVALID_INPUT",
        "UNSUPPORTED_TYPE",
        "INVALID_REFERENCE",
        "DUPLICATE_ID",
        "CONTAINMENT_CYCLE",
        "REVISION_CONFLICT",
        "CURSOR_STALE",
        "LIMIT_EXCEEDED",
        "LAYOUT_FAILED",
        "LAYOUT_CONSTRAINED",
        "DUPLICATE_FLOW",
        "OUT_OF_SCOPE",
        "SCOPE_TARGET_MISSING",
        "CANCELLED",
        "NOT_ACTIVE",
        "DOCUMENT_BUSY",
        "BUSY",
        "READ_ONLY",
        "NOT_FOUND",
        "UNSUPPORTED",
        "INTERNAL",
    ];
    let error = error.cloned().unwrap_or(Value::Null);
    let code = error
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("INTERNAL");
    let code = KNOWN
        .iter()
        .find(|k| **k == code)
        .copied()
        .unwrap_or("INTERNAL");
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("Draft Canvas couldn't complete the request.")
        .chars()
        .take(500)
        .collect::<String>();
    let mut out = ToolError::new(code, message);
    if let Some(hint) = error.get("hint").and_then(Value::as_str) {
        out = out.hint(hint.chars().take(500).collect::<String>());
    }
    if error.get("retryable").and_then(Value::as_bool) == Some(true) {
        out = out.retryable();
    }
    if let Some(details) = error.get("details") {
        out = out.details(details.clone());
    }
    out
}

/// What the page is told about a diagram a request names.
fn diagram_context(agent: &Agent, diagram: &Diagram, with_text: bool) -> Result<Value, ToolError> {
    let app = agent.app().ok_or_else(unavailable)?;
    let absolute = checked_path(
        &enabled_projects(&app.state::<AppState>()),
        &diagram.absolute,
    )?;
    let active = agent
        .active()
        .filter(|a| dunce::canonicalize(&a.path).ok() == Some(absolute.clone()));
    let mut context = json!({
        "diagramId": diagram.diagram_id,
        "project": diagram.project,
        "path": diagram.path,
        "displayPath": display_path(&diagram.absolute),
        "open": active.is_some(),
    });
    let handle = app
        .state::<AppState>()
        .grant_file_unwatched(&absolute)
        .map_err(|e| ToolError::new("NOT_FOUND", e.message))?;
    context["handle"] = json!(handle);
    if with_text && active.is_none() {
        let read = read_document(&absolute).map_err(|e| ToolError::new("NOT_FOUND", e.message))?;
        context["text"] = json!(read.text);
        context["stamp"] = json!(read.stamp);
    }
    Ok(context)
}

// ─── read_diagram ───────────────────────────────────────────────────────────────────────────────

async fn read(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let context = diagram_context(agent, &diagram, true)?;
    to_page(agent, app, "read_diagram", args, context, calls).await
}

async fn read_attachment(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let context = diagram_context(agent, &diagram, true)?;
    to_page(agent, app, "read_attachment", args, context, calls).await
}

// ─── read_selection ─────────────────────────────────────────────────────────────────────────────

/// Only the diagram open in Draft Canvas right now has a selection at all; the page refuses
/// (`NOT_ACTIVE`) when `context.open` says otherwise, so this doesn't need `diagram_context`'s
/// on-disk text — nothing here is read from a closed file.
async fn read_selection(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let diagram = named_or_open(agent, projects, args)?;
    let context = diagram_context(agent, &diagram, false)?;
    to_page(agent, app, "read_selection", args, context, calls).await
}

// ─── diagram_history ───────────────────────────────────────────────────────────────────────────

/// History is kept by the page that has the diagram open (its history service): like
/// `read_selection`, only the open diagram answers, and the page refuses (`NOT_ACTIVE`) otherwise.
/// Read-only by construction: every action is a read or a preview; naming a milestone only asks.
async fn diagram_history(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let diagram = named_or_open(agent, projects, args)?;
    let context = diagram_context(agent, &diagram, false)?;
    to_page(agent, app, "diagram_history", args, context, calls).await
}

// ─── get_implementation_context ────────────────────────────────────────────────────────────────

/// Read-only, and works on a closed diagram too (unlike `read_selection`) — reuses `diagram_context`'s
/// on-disk text the same way `read_diagram` does.
async fn implementation_context(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let context = diagram_context(agent, &diagram, true)?;
    to_page(
        agent,
        app,
        "get_implementation_context",
        args,
        context,
        calls,
    )
    .await
}

// ─── render_diagram ─────────────────────────────────────────────────────────────────────────────

/// Read-only, open or not, dispatched exactly as `read_diagram` is: the page draws the view (its
/// renderer needs the page's text measurer and, for a PNG, a canvas) and answers with the image as
/// base64 under `data` with its `mimeType`, or the SVG text under `svg`. The sidecar turns that
/// into MCP image or text content; nothing here looks inside the picture.
async fn render(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let context = diagram_context(agent, &diagram, true)?;
    to_page(agent, app, "render_diagram", args, context, calls).await
}

async fn preview(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let context = diagram_context(agent, &diagram, true)?;
    to_page(agent, app, "preview_diagram", args, context, calls).await
}

// ─── create_diagram ─────────────────────────────────────────────────────────────────────────────

/// The most base64 a create's picture may be, well inside the bridge's 4 MiB frame with the receipt.
const CREATE_PICTURE_MAX_BASE64: usize = 1_500_000;

/// Puts the page's picture of a new diagram on its receipt, as the sidecar reads one (`mimeType` and
/// `data` at the top, which it sends as MCP image content): the picture's size stays under `picture`.
/// A page that sent none, or one too big or not an image, leaves the receipt as it was.
fn attach_picture(receipt: &mut Value, composed: &Value) {
    let Some(picture) = composed.get("picture") else {
        return;
    };
    let (Some(mime), Some(data)) = (
        picture.get("mimeType").and_then(Value::as_str),
        picture.get("data").and_then(Value::as_str),
    ) else {
        return;
    };
    if !mime.starts_with("image/") || data.is_empty() || data.len() > CREATE_PICTURE_MAX_BASE64 {
        return;
    }
    receipt["mimeType"] = json!(mime);
    receipt["data"] = json!(data);
    receipt["picture"] = json!({
        "width": picture.get("width").cloned().unwrap_or(Value::Null),
        "height": picture.get("height").cloned().unwrap_or(Value::Null),
    });
}

/// Resolves a request's ledger entry before any work: a replay, a wait for an identical request
/// already running, or a go-ahead holding the key.
async fn admit<'a>(
    agent: &'a Agent,
    tool: &str,
    args: &Value,
    projects: &[Project],
    calls: &CallRegistry,
    recover: impl Fn(&Entry) -> Option<Value>,
) -> Result<Admission<'a>, ToolError> {
    let key = format!("{tool}:{}", request_id(args)?);
    let fp = fingerprint(tool, args);
    loop {
        if calls.is_cancelled() {
            return Err(failure_error(Failure::Cancelled));
        }
        let guard = match agent.claim(&key, &fp) {
            Ok(guard) => guard,
            Err(ClaimError::Mismatch) => return Err(request_id_mismatch()),
            Err(ClaimError::Busy(mut done)) => {
                // An identical request is running: its outcome is this one's.
                tokio::select! {
                    _ = done.wait_for(|finished| *finished) => {}
                    _ = calls.wait_cancelled() => return Err(failure_error(Failure::Cancelled)),
                }
                continue;
            }
        };
        let begun = agent
            .with_ledger(|l| l.begin(&key, &fp))
            .ok_or_else(ledger_unavailable)?;
        return match begun {
            Begin::Fresh => Ok(Admission::Go { key, fp, guard }),
            Begin::Mismatch => Err(request_id_mismatch()),
            Begin::Replay(entry) => {
                let now_at = current_path(agent, projects, &entry);
                Ok(Admission::Replay(replay_receipt(
                    &entry,
                    projects,
                    now_at.as_deref(),
                )?))
            }
            Begin::Unresolved(entry) => match recover(&entry) {
                Some(receipt) => {
                    let now = now_ms();
                    let _ = agent.with_ledger(|l| {
                        l.advance(&key, Stage::Committed, now, |e| {
                            e.receipt = Some(receipt.clone())
                        })
                    });
                    let now_at = current_path(agent, projects, &entry);
                    Ok(Admission::Replay(replay_receipt(
                        &Entry {
                            receipt: Some(receipt),
                            ..entry
                        },
                        projects,
                        now_at.as_deref(),
                    )?))
                }
                None if legacy_proposal_outcome_uncertain(agent, &entry) => Err(outcome_unknown()),
                None if safe_to_resume(&entry) => Ok(Admission::Go { key, fp, guard }),
                None => Err(outcome_unknown()),
            },
        };
    }
}

/// Older app versions left proposal writes Pending and had no exact submission marker. If such a
/// record could have written the stored version, preserve uncertainty rather than duplicate it.
fn legacy_proposal_outcome_uncertain(agent: &Agent, entry: &Entry) -> bool {
    entry.tool == "submit_proposal"
        && entry.diagram_id.as_deref().is_some_and(|id| {
            agent
                .with_proposals(|store| {
                    store
                        .get(id)
                        .is_some_and(|p| p.submission.is_none() && p.updated_at >= entry.at)
                })
                .unwrap_or(true)
        })
}

/// A create has no editor mutation: a missing target proves its recorded disk gate never wrote a
/// file. An update past the gate has no equivalent proof and must keep its unknown outcome.
fn safe_to_resume(entry: &Entry) -> bool {
    entry.stage == Stage::Pending
        || entry.tool == "create_diagram"
            && entry.path.as_ref().is_some_and(|path| {
                std::fs::symlink_metadata(path)
                    .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            })
}

enum Admission<'a> {
    Go {
        key: String,
        fp: String,
        guard: InflightGuard<'a>,
    },
    Replay(Value),
}

fn ledger_unavailable() -> ToolError {
    ToolError::new(
        "INTERNAL",
        "Draft Canvas couldn't open its request log, so it can't make changes safely right now.",
    )
    .hint("Turn agent access off and on again in Settings.")
}

/// Where a request's diagram is now: the path recorded with it while that is still there, and once it
/// isn't — the file was renamed or moved since — wherever its id is found today. Checking the old path
/// alone answered a retry for a renamed diagram with OUT_OF_SCOPE instead of its receipt.
fn current_path(agent: &Agent, projects: &[Project], entry: &Entry) -> Option<PathBuf> {
    let recorded = PathBuf::from(entry.path.as_ref()?);
    if std::fs::symlink_metadata(&recorded).is_ok() {
        return Some(recorded);
    }
    entry
        .diagram_id
        .as_deref()
        .and_then(|id| agent.index.find(projects, id).ok())
        .map(|diagram| diagram.absolute)
        .or(Some(recorded))
}

/// A stored receipt, checked against today's scope at `path` (where the diagram is now), marked as a
/// replay. Side effects the first answer described (opening the document) are not repeated.
fn replay_receipt(
    entry: &Entry,
    projects: &[Project],
    path: Option<&Path>,
) -> Result<Value, ToolError> {
    if let Some(path) = path {
        if in_scope(projects, path).is_none() {
            return Err(ToolError::new(
                "OUT_OF_SCOPE",
                "That request's diagram is no longer in a folder agents may use.",
            ));
        }
    }
    let mut receipt = entry.receipt.clone().unwrap_or_else(|| json!({}));
    // A page can report failure after an editor mutation (for example a save throws). Its replay
    // must remain an isError result, rather than a success receipt with code/message fields.
    if receipt.get("code").and_then(Value::as_str).is_some()
        && receipt.get("message").and_then(Value::as_str).is_some()
    {
        let mut error = page_error(Some(&receipt));
        let details = error.details.get_or_insert_with(|| json!({}));
        details["replayed"] = json!(true);
        return Err(error);
    }
    receipt["replayed"] = json!(true);
    if receipt.get("persisted").and_then(Value::as_bool) == Some(false) {
        // The first answer said the change was only in the editor. Whether it outlived an app
        // restart (its recovery copy restored, or not) is something the ledger can't know.
        receipt["durability"] = json!("unverified");
    }
    Ok(receipt)
}

async fn create(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    if projects.is_empty() {
        return Err(not_enabled());
    }
    let placed = agent.sessions.amending(&calls.session, args);
    let named = placed.get("project").and_then(Value::as_str);
    let project = match named {
        Some(name) => projects
            .iter()
            .find(|p| p.name == name)
            .cloned()
            .ok_or_else(|| no_such_project(projects, name))?,
        None => usual_project(agent, projects, &calls.session).ok_or_else(|| {
            ToolError::new(
                "INVALID_INPUT",
                "More than one folder is open to agents; say which with `project`.",
            )
            .details(json!({"path": "/project", "projects": projects.iter().map(|p| &p.name).collect::<Vec<_>>()}))
        })?,
    };
    let admission = admit(agent, "create_diagram", args, projects, calls, |entry| {
        recover_create(&agent.index, projects, entry)
    })
    .await?;
    let (key, fp, _guard) = match admission {
        Admission::Replay(receipt) => return Ok(receipt),
        Admission::Go { key, fp, guard } => (key, fp, guard),
    };

    // A second diagram with a title that is already there is nearly always a follow-up mistaken for a
    // new request. Refused, naming the one that exists, unless a separate diagram is asked for — checked
    // after the ledger, so the retry of a create that succeeded is answered from it, not refused here.
    let title_asked = args
        .get("title")
        .and_then(Value::as_str)
        .map(title_key)
        .unwrap_or_default();
    if !title_asked.is_empty()
        && placed.get("allowDuplicateTitle").and_then(Value::as_bool) != Some(true)
    {
        let same: Vec<Value> = agent
            .index
            .list(std::slice::from_ref(&project))
            .into_iter()
            .filter(|d| title_key(&d.title) == title_asked)
            .take(5)
            .map(|d| json!({"diagramId": d.diagram_id, "title": d.title, "revision": d.revision, "path": d.path}))
            .collect();
        if !same.is_empty() {
            let e = ToolError::new(
                "DUPLICATE_TITLE",
                "A diagram with this title already exists in that folder. Nothing was created.",
            )
            .hint("If the person is talking about that diagram, change it with update_diagram using its diagramId. Only if they asked for a separate diagram, send this again with a new requestId and allowDuplicateTitle: true, or with a distinct title.")
            .details(json!({"candidates": same}));
            fail(agent, &key, &e);
            return Err(e);
        }
    }

    let diagram_id = format!("d_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    record(
        agent,
        Entry {
            key: key.clone(),
            tool: "create_diagram".into(),
            fingerprint: fp,
            stage: Stage::Pending,
            at: now_ms(),
            diagram_id: Some(diagram_id.clone()),
            path: None,
            receipt: None,
        },
    )?;

    let context = json!({"diagramId": diagram_id, "project": project.name});
    let composed = match to_page(agent, app, "create_diagram", args, context, calls).await {
        Ok(v) => v,
        Err(e) => {
            agent.sessions.note_refused(&calls.session, &placed);
            fail(agent, &key, &e);
            return Err(e);
        }
    };
    let text = composed
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let title = composed
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Diagram")
        .to_string();
    if scope::identity_of(&text).map(|(id, _)| id) != Some(diagram_id.clone()) {
        let e = ToolError::new(
            "INTERNAL",
            "The composed diagram didn't carry its assigned id.",
        );
        fail(agent, &key, &e);
        return Err(e);
    }
    ensure_document_size(text.len()).map_err(|e| {
        let e = ToolError::new("LIMIT_EXCEEDED", e.message);
        fail(agent, &key, &e);
        e
    })?;

    // The write, recorded first so a crash during it is recoverable by looking for the id.
    let folder = checked_path(&enabled_projects(&app.state::<AppState>()), &project.root)?;
    let pick = || {
        folder.join(unique_name(
            &folder,
            &sanitize_stem(&title),
            &format!(".{DOC_EXT}"),
        ))
    };
    let (target, stamp) = claim_new_file(agent, &key, pick, text.as_bytes())?;
    let rel = target
        .strip_prefix(&project.root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let mut receipt = composed
        .get("receipt")
        .cloned()
        .unwrap_or_else(|| json!({}));
    receipt["diagramId"] = json!(diagram_id);
    receipt["title"] = json!(title);
    receipt["revision"] = json!(scope::file_revision_of_stamp(&stamp).unwrap_or_default());
    receipt["persisted"] = json!(true);
    receipt["state"] = json!("saved");
    receipt["path"] = json!(rel);
    if named.is_none() && projects.len() > 1 {
        receipt["project"] = json!(project.name);
    }
    receipt["opened"] = json!(false);
    agent.sessions.note(
        &calls.session,
        super::session::Recent {
            diagram_id: diagram_id.clone(),
            title: title.clone(),
            revision: receipt["revision"].as_str().unwrap_or_default().to_string(),
        },
    );
    let now = now_ms();
    let stored = receipt.clone();
    agent
        .with_ledger(|l| l.advance(&key, Stage::Committed, now, |e| e.receipt = Some(stored)))
        .ok_or_else(ledger_unavailable)?
        .map_err(|_| ledger_unavailable())?;

    // The picture of what was drawn goes out with this answer and nowhere else: not into the ledger
    // above, where a replayed receipt is read from, and a megabyte of PNG would be kept for nothing.
    attach_picture(&mut receipt, &composed);

    // Opening is a side effect of *this* answer only; a replay never repeats it. Asked for by the agent
    // (`open`), or by the page when the person watched it being made where it replaces nothing.
    let open_asked = placed.get("open").and_then(Value::as_bool) == Some(true)
        || composed.get("openAfter").and_then(Value::as_bool) == Some(true);
    if open_asked {
        let state = app.state::<AppState>();
        if let Ok(handle) = state.grant_file(&target) {
            let context = json!({
                "handle": handle,
                "name": crate::paths::doc_stem(&target),
                "displayPath": display_path(&target),
                "revision": receipt["revision"],
            });
            match to_page(agent, app, "open_created", &json!({}), context, calls).await {
                Ok(opened) => {
                    receipt["opened"] = opened.get("opened").cloned().unwrap_or(json!(false));
                    if let Some(reason) = opened.get("reason") {
                        receipt["openReason"] = reason.clone();
                    }
                    // The file revision stays: it is valid while the opened document is unchanged,
                    // and after it is closed or the app restarts, which an editor revision isn't.
                }
                Err(e) => receipt["openReason"] = json!(e.message),
            }
        }
    }
    if receipt["opened"] != json!(true) {
        // Not on screen: the page offers to open it.
        let state = app.state::<AppState>();
        state.events.emit(HostEvent::AgentFileWritten {
            id: calls.current().unwrap_or(0),
            handle: state.grant_file(&target).ok(),
            display_path: display_path(&target),
            stamp: stamp.clone(),
            created: true,
        });
    }
    Ok(receipt)
}

fn no_such_project(projects: &[Project], name: &str) -> ToolError {
    let name: String = name.chars().take(100).collect();
    ToolError::new(
        "OUT_OF_SCOPE",
        format!("{name} isn't a folder agents may use."),
    )
    .details(json!({"projects": projects.iter().map(|p| &p.name).collect::<Vec<_>>()}))
}

/// Where a new diagram goes when the request doesn't say and there is a choice: beside the last one this
/// session made or changed, else beside the one on screen. With neither, it is asked. The receipt names
/// the folder. Refused outright, a whole diagram was sent twice to add one word.
fn usual_project(agent: &Agent, projects: &[Project], session: &str) -> Option<Project> {
    if let [only] = projects {
        return Some(only.clone());
    }
    let named = |diagram: Diagram| {
        projects
            .iter()
            .find(|p| p.name == diagram.project && diagram.absolute.starts_with(&p.root))
            .cloned()
    };
    agent
        .sessions
        .recent(session)
        .first()
        .and_then(|r| agent.index.find(projects, &r.diagram_id).ok())
        .and_then(named)
        .or_else(|| {
            agent
                .active()
                .and_then(|a| scope::diagram_at(projects, &a.path))
                .and_then(named)
        })
}

/// What an unfinished create left behind, after a crash. The proof it reached the disk is the id minted
/// for this request (and recorded before anything was written) inside a file in scope — nothing else
/// could have put it there. No such file: nothing was written, and the request may run again.
pub(crate) fn recover_create(
    index: &scope::DiagramIndex,
    projects: &[Project],
    entry: &Entry,
) -> Option<Value> {
    let id = entry.diagram_id.as_deref()?;
    let diagram = index.find(projects, id).ok()?;
    // From the stamp, which hashes the bytes on disk: the text has had any BOM taken off.
    let stamp = read_document(&diagram.absolute).ok()?.stamp;
    Some(json!({
        "diagramId": id,
        "revision": scope::file_revision_of_stamp(&stamp)?,
        "persisted": true,
        "state": "saved",
        "opened": false,
        "path": diagram.path,
        "recovered": true,
    }))
}

fn record(agent: &Agent, entry: Entry) -> Result<(), ToolError> {
    agent
        .with_ledger(|l| l.record(entry))
        .ok_or_else(ledger_unavailable)?
        .map_err(|_| ledger_unavailable())
}

/// Writes a new diagram under the free name `pick` gives, recording the path in the ledger before
/// each try so a crash mid-write is recoverable. Picking (`unique_name`) only checks; the create-new
/// write is what claims a name, and it fails having written nothing when another create took the name
/// in between — so a fresh name is picked and tried. Answered OUTCOME_UNKNOWN, that losing create
/// stayed unknown on every retry for 30 days, though nothing had landed.
fn claim_new_file(
    agent: &Agent,
    key: &str,
    mut pick: impl FnMut() -> PathBuf,
    bytes: &[u8],
) -> Result<(PathBuf, String), ToolError> {
    const TRIES: u32 = 4;
    for attempt in 1..=TRIES {
        let target = pick();
        let now = now_ms();
        agent
            .with_ledger(|l| {
                l.advance(key, Stage::Committing, now, |e| {
                    e.path = Some(target.to_string_lossy().into())
                })
            })
            .ok_or_else(ledger_unavailable)?
            .map_err(|_| ledger_unavailable())?;
        match create_new_atomic(&target, bytes) {
            Ok(stamp) => return Ok((target, stamp)),
            Err(e) if e.kind == crate::errors::ErrorKind::AlreadyExists && attempt < TRIES => {}
            Err(e) if e.kind == crate::errors::ErrorKind::AlreadyExists => break,
            Err(e) => return Err(disk_outcome_unknown(e)),
        }
    }
    let error = ToolError::new(
        "BUSY",
        "Other diagrams kept taking this name while it was being saved. Nothing was written.",
    )
    .retryable();
    fail(agent, key, &error);
    Err(error)
}

/// A request refused before anything changed: it may run again under the same id.
fn fail(agent: &Agent, key: &str, error: &ToolError) {
    let now = now_ms();
    let code = error.code;
    let _ = agent.with_ledger(|l| {
        l.advance(key, Stage::Failed, now, |e| {
            e.receipt = Some(json!({"error": code}))
        })
    });
}

// ─── update_diagram ─────────────────────────────────────────────────────────────────────────────

/// Everything the page may need must exist before delivery: a fast page can ask for its gate as
/// soon as the event is emitted, on a different runtime thread.
fn register_update(
    agent: &Agent,
    key: &str,
    calls: &CallRegistry,
) -> Result<(u64, tokio::sync::oneshot::Receiver<super::page::Reply>), ToolError> {
    let (id, rx) = agent.page.register();
    if !calls.track(agent, id) {
        agent.page.forget(id);
        return Err(failure_error(Failure::Cancelled));
    }
    crate::util::lock(&agent.gates).insert(id, key.to_string());
    Ok((id, rx))
}

async fn update(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;
    let admission = admit(agent, "update_diagram", args, projects, calls, |_| None).await?;
    let (key, fp, _guard) = match admission {
        Admission::Replay(receipt) => return Ok(receipt),
        Admission::Go { key, fp, guard } => (key, fp, guard),
    };
    record(
        agent,
        Entry {
            key: key.clone(),
            tool: "update_diagram".into(),
            fingerprint: fp,
            stage: Stage::Pending,
            at: now_ms(),
            diagram_id: Some(id),
            path: Some(diagram.absolute.to_string_lossy().into()),
            receipt: None,
        },
    )?;
    // A diagram that isn't open is changed on disk (the page works the change out from this text, and
    // this module writes it under the stamp read here); an open one through the editor.
    let mut context =
        diagram_context(agent, &diagram, true).inspect_err(|error| fail(agent, &key, error))?;
    calls.stamp(&mut context);
    let stamp_read = context
        .get("stamp")
        .and_then(Value::as_str)
        .map(str::to_string);
    let (page_id, rx) = register_update(agent, &key, calls).inspect_err(|error| {
        fail(agent, &key, error);
    })?;
    let sent = app
        .state::<AppState>()
        .events
        .emit(HostEvent::AgentRequest {
            id: page_id,
            tool: "update_diagram".into(),
            args: args.clone(),
            context,
        });
    if !sent {
        agent.page.forget(page_id);
        calls.untrack(agent, page_id);
        crate::util::lock(&agent.gates).remove(&page_id);
        let e = ToolError::new(
            "APP_STARTING",
            "Draft Canvas's window hasn't finished loading.",
        )
        .retryable();
        fail(agent, &key, &e);
        return Err(e);
    }
    let answer = agent.page.wait(page_id, rx, Budgets::default()).await;
    calls.untrack(agent, page_id);
    crate::util::lock(&agent.gates).remove(&page_id);
    let passed_gate = agent
        .with_ledger(|l| l.get(&key).map(|e| e.stage == Stage::Committing))
        .flatten()
        .unwrap_or(false);
    match answer {
        Err(Failure::OutcomeUnknown) => Err(outcome_unknown()),
        Err(failure) => {
            let e = failure_error(failure);
            if !passed_gate {
                fail(agent, &key, &e);
            }
            Err(e)
        }
        Ok(value) if value.get("ok").and_then(Value::as_bool) == Some(true) => {
            let mut receipt = value.get("value").cloned().unwrap_or(Value::Null);
            if let Some(write) = receipt.as_object_mut().and_then(|map| map.remove("write")) {
                receipt = write_in_background(
                    agent,
                    app,
                    &diagram,
                    &key,
                    passed_gate,
                    stamp_read.as_deref(),
                    page_id,
                    &write,
                    receipt,
                )?;
            }
            let now = now_ms();
            let stored = receipt.clone();
            let _ = agent.with_ledger(|l| {
                l.advance(&key, Stage::Committed, now, |e| e.receipt = Some(stored))
            });
            if let (Some(revision), Some(title)) = (
                receipt.get("revision").and_then(Value::as_str),
                receipt.get("title").and_then(Value::as_str),
            ) {
                agent.sessions.note(
                    &calls.session,
                    super::session::Recent {
                        diagram_id: diagram.diagram_id.clone(),
                        title: title.to_string(),
                        revision: revision.to_string(),
                    },
                );
            }
            Ok(receipt)
        }
        Ok(value) => {
            // A refusal. The page says whether anything was applied; nothing was unless it says so.
            let e = page_error(value.get("error"));
            if value.get("applied").and_then(Value::as_bool) == Some(true) {
                let now = now_ms();
                let _ = agent.with_ledger(|l| {
                    l.advance(&key, Stage::Committed, now, |entry| {
                        entry.receipt = Some(e.to_value())
                    })
                });
            } else {
                fail(agent, &key, &e);
            }
            Err(e)
        }
    }
}

/// The second half of an update to a diagram that isn't open. The page worked the change out from the
/// text `diagram_context` read, passed its gate, and handed back the new text; it is written only if
/// the file is still exactly what was read — so an edit made meanwhile in another app, or by a sync,
/// is never overwritten. The page is told afterwards, so it can offer to show the change (and undo
/// it) the next time that file is opened.
#[allow(clippy::too_many_arguments)]
fn write_in_background(
    agent: &Agent,
    app: &AppHandle,
    diagram: &Diagram,
    key: &str,
    passed_gate: bool,
    stamp: Option<&str>,
    page_id: u64,
    write: &Value,
    mut receipt: Value,
) -> Result<Value, ToolError> {
    let refuse = |e: ToolError| {
        fail(agent, key, &e);
        e
    };
    let text = write.get("text").and_then(Value::as_str).unwrap_or("");
    let Some(stamp) = stamp.filter(|_| passed_gate && !text.is_empty()) else {
        return Err(refuse(ToolError::new(
            "INTERNAL",
            "The change couldn't be written safely. Nothing changed.",
        )));
    };
    if scope::identity_of(text).map(|(id, _)| id) != Some(diagram.diagram_id.clone()) {
        return Err(refuse(ToolError::new(
            "INTERNAL",
            "The changed diagram didn't keep its id. Nothing changed.",
        )));
    }
    ensure_document_size(text.len())
        .map_err(|e| refuse(ToolError::new("LIMIT_EXCEEDED", e.message)))?;
    let absolute = checked_path(
        &enabled_projects(&app.state::<AppState>()),
        &diagram.absolute,
    )
    .map_err(refuse)?;
    match write_atomic(&absolute, text.as_bytes(), Some(stamp)) {
        Ok(WriteOutcome::Saved { stamp }) => {
            if let Some(map) = receipt.as_object_mut() {
                map.remove("write");
            }
            receipt["revision"] = json!(scope::file_revision_of_stamp(&stamp).unwrap_or_default());
            receipt["persisted"] = json!(true);
            receipt["state"] = json!("saved");
            receipt["where"] = json!("file");
            let state = app.state::<AppState>();
            state.events.emit(HostEvent::AgentFileWritten {
                id: page_id,
                handle: state.grant_file(&diagram.absolute).ok(),
                display_path: display_path(&diagram.absolute),
                stamp,
                created: false,
            });
            Ok(receipt)
        }
        Ok(WriteOutcome::Conflict) => {
            let current = read_document(&diagram.absolute)
                .ok()
                // From the stamp like every other revision: hashing the BOM-stripped text handed back
                // a revision that never matched a file saved with one, so every retry conflicted again.
                .and_then(|r| scope::file_revision_of_stamp(&r.stamp));
            Err(refuse(
                ToolError::new(
                    "REVISION_CONFLICT",
                    "The file changed on disk while the edit was being prepared. Nothing changed.",
                )
                .hint("Read the diagram again and rebuild the change on the current revision. Don't create a replacement diagram.")
                .details(json!({"currentRevision": current})),
            ))
        }
        Err(e) if e.kind == crate::errors::ErrorKind::ReadOnly => {
            Err(refuse(ToolError::new("READ_ONLY", e.message)))
        }
        Err(e) => Err(disk_outcome_unknown(e)),
    }
}

// ─── submit_proposal, get_proposal, list_proposals ─────────────────────────────────────────────────
//
// A proposal is never committed from this module — the page's `submit_proposal` handler only
// validates and dry-runs (see `src/agent/proposal.ts`), and resolving one (accept/reject/dismiss) is
// a Tauri command the review UI calls directly (Phase 4b's `agent_proposal_resolve`), never a tool in
// `TOOLS` above and never reachable from `call()`'s dispatch — there is no wire path for an MCP
// client to reach it, not merely an unadvertised one.

async fn submit_proposal(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    args: &Value,
    calls: &CallRegistry,
) -> ToolResult {
    let id = diagram_id(args)?;
    let diagram = locate(agent, projects, &id)?;

    let admission = admit(agent, "submit_proposal", args, projects, calls, |entry| {
        recover_submit_proposal(agent, entry)
    })
    .await?;
    let (key, fp, _guard) = match admission {
        Admission::Replay(receipt) => return Ok(receipt),
        Admission::Go { key, fp, guard } => (key, fp, guard),
    };

    // A revise is only ever checked here, on a *fresh* admission — a replay above already returned
    // the original call's own receipt, whatever the proposal's status has become since.
    let revises = args
        .get("revises")
        .and_then(Value::as_str)
        .map(str::to_string);
    let existing = match &revises {
        Some(rid) => match revisable(agent, rid, &id) {
            Ok(p) => Some(p),
            Err(e) => {
                fail(agent, &key, &e);
                return Err(e);
            }
        },
        None => None,
    };

    // Minted (or reused, for a revise) before the page round-trip: the evidence a crash recovery
    // looks for, the same discipline `create_diagram` uses for its own minted id (see `recover_create`).
    let proposal_id = revises
        .clone()
        .unwrap_or_else(|| format!("p_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]));
    record(
        agent,
        Entry {
            key: key.clone(),
            tool: "submit_proposal".into(),
            fingerprint: fp.clone(),
            stage: Stage::Pending,
            at: now_ms(),
            diagram_id: Some(proposal_id.clone()),
            path: Some(diagram.absolute.to_string_lossy().into()),
            receipt: None,
        },
    )?;

    let context = diagram_context(agent, &diagram, true)?;
    let composed = match to_page(agent, app, "submit_proposal", args, context, calls).await {
        Ok(v) => v,
        Err(e) => {
            fail(agent, &key, &e);
            return Err(e);
        }
    };

    let now = now_ms();
    let version = existing.as_ref().map_or(1, |p| p.version + 1);
    let created_at = existing.as_ref().map_or(now, |p| p.created_at);
    let no_impact = composed
        .get("noImpact")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let status = if no_impact {
        ProposalStatus::Informational
    } else {
        ProposalStatus::Pending
    };
    let path: Vec<String> = composed
        .get("path")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let strings = |key: &str| -> Vec<String> {
        composed
            .get(key)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };

    let proposal = Proposal {
        id: proposal_id.clone(),
        submission: Some(format!("{key}:{fp}")),
        version,
        diagram_id: id.clone(),
        path,
        status,
        base_revision: composed
            .get("baseRevision")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        ops: composed.get("ops").cloned().unwrap_or_else(|| json!([])),
        layout: composed.get("layout").cloned().filter(|v| !v.is_null()),
        scope: composed.get("scope").cloned().filter(|v| !v.is_null()),
        counts: composed.get("counts").cloned().unwrap_or_else(|| json!({})),
        preconditions: composed
            .get("preconditions")
            .cloned()
            .unwrap_or_else(|| json!({})),
        summary: composed
            .get("summary")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        rationale: composed
            .get("rationale")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        assumptions: strings("assumptions"),
        open_questions: strings("openQuestions"),
        source_ref: composed.get("sourceRef").cloned().filter(|v| !v.is_null()),
        created_at,
        updated_at: now,
        resolved_at: if no_impact { Some(now) } else { None },
        history: existing
            .as_ref()
            .map(Proposal::history_with_self)
            .unwrap_or_default(),
    };

    match persist_proposal(agent, calls, &key, &proposal, existing.as_ref()) {
        // The review panel lists proposals when told to rather than polling for them all the time.
        Ok(()) => {
            app.state::<AppState>().events.emit(HostEvent::AgentChanged);
        }
        Err(error) => {
            if error.code != "OUTCOME_UNKNOWN" {
                fail(agent, &key, &error);
            }
            return Err(error);
        }
    }

    let receipt = json!({
        "proposalId": proposal_id,
        "version": version,
        "status": serde_json::to_value(status).unwrap_or(Value::Null),
        "diagramId": id,
        "revision": proposal.base_revision,
        "counts": proposal.counts,
        "advisories": composed.get("advisories").cloned().unwrap_or_else(|| json!([])),
    });
    let stored = receipt.clone();
    let _ =
        agent.with_ledger(|l| l.advance(&key, Stage::Committed, now, |e| e.receipt = Some(stored)));
    Ok(receipt)
}

/// The proposal's commit gate stays in Rust, where its atomic store write actually happens.
fn persist_proposal(
    agent: &Agent,
    calls: &CallRegistry,
    key: &str,
    proposal: &Proposal,
    existing: Option<&Proposal>,
) -> Result<(), ToolError> {
    calls.persist(|| {
        let unavailable = || {
            ToolError::new("INTERNAL", "The proposal couldn't be saved. Nothing was recorded.")
                .hint("Retry with the same requestId.")
                .retryable()
        };
        // Re-check a revision under the store lock: it may have been accepted or revised while
        // the page was composing it. Never reopen work the person already decided about.
        agent.with_proposals(|store| {
            if let Some(before) = existing {
                match store.get(&proposal.id) {
                    Some(now) if now.status == ProposalStatus::Pending && now.version == before.version => {}
                    Some(now) if now.status != ProposalStatus::Pending => {
                        return Err(ToolError::new(
                            "PROPOSAL_CLOSED",
                            format!("That proposal became {:?} while this revision was being prepared; submit a new one instead.", now.status),
                        ));
                    }
                    _ => {
                        return Err(ToolError::new(
                            "PROPOSAL_CHANGED",
                            "That proposal changed while this revision was being prepared. Read it again before revising it.",
                        ));
                    }
                }
            } else if !proposal.status.is_terminal() {
                if let Some(why) = store.pending_limit(&proposal.diagram_id) {
                    return Err(ToolError::new("LIMIT_EXCEEDED", why)
                        .hint("Ask the person to review the waiting proposals, or revise one of them instead."));
                }
            }
            // A crash after the store append but before the receipt must never repeat a revise.
            agent.with_ledger(|ledger| ledger.advance(key, Stage::Committing, now_ms(), |_| {}))
                .ok_or_else(unavailable)?
                .map_err(|_| unavailable())?;
            store.put(proposal.clone()).map_err(|_| outcome_unknown())
        }).unwrap_or_else(|| Err(unavailable()))
    })
}

/// What an unfinished `submit_proposal` left behind, after a crash. Mirrors `recover_create`: the
/// evidence is the proposal id and the exact submission marker written with that version. A timestamp
/// cannot distinguish another revise (or the previous version saved in the same millisecond). A call
/// interrupted before its store gate may run again; past it, only this proof can recover its receipt.
/// The pending proposal `rid` that a submit on `diagram_id` may revise in place.
fn revisable(agent: &Agent, rid: &str, diagram_id: &str) -> Result<Proposal, ToolError> {
    match agent.with_proposals(|s| s.get(rid).cloned()).flatten() {
        None => Err(ToolError::new("NOT_FOUND", format!("No proposal with id {rid}."))),
        Some(p) if p.status != ProposalStatus::Pending => Err(ToolError::new(
            "PROPOSAL_CLOSED",
            format!("That proposal is already {:?}; submit a new one instead of revising it.", p.status),
        )),
        // A revise keeps the proposal's id and history, so one naming another diagram's proposal
        // would have replaced that review with a change to this diagram.
        Some(p) if p.diagram_id != diagram_id => Err(ToolError::new(
            "INVALID_INPUT",
            format!("Proposal {rid} is for another diagram; revise it with that diagramId, or submit a new proposal."),
        )),
        Some(p) => Ok(p),
    }
}

fn recover_submit_proposal(agent: &Agent, entry: &Entry) -> Option<Value> {
    let proposal_id = entry.diagram_id.as_deref()?;
    let proposal = agent
        .with_proposals(|s| s.get(proposal_id).cloned())
        .flatten()
        .filter(|p| {
            p.submission.as_deref() == Some(&format!("{}:{}", entry.key, entry.fingerprint))
        })?;
    Some(json!({
        "proposalId": proposal.id,
        "version": proposal.version,
        "status": serde_json::to_value(proposal.status).unwrap_or(Value::Null),
        "diagramId": proposal.diagram_id,
        "revision": proposal.base_revision,
        "counts": proposal.counts,
        "recovered": true,
    }))
}

/// The open document's revisions, as the page hands them out: `revision` (its file revision while it
/// has no unsaved edits) and `editor` (`o:…`, which a change made on unsaved edits carries). The file
/// index only knows the file on disk, so without these a proposal submitted on unsaved edits read
/// as stale the moment it was stored.
pub(crate) struct OpenRevisions {
    diagram_id: String,
    revision: String,
    editor: Option<String>,
}

/// `OpenRevisions` for the diagram open now, when `wanted` says it matters — one page call, or none.
async fn open_revisions(
    agent: &Agent,
    app: &AppHandle,
    projects: &[Project],
    calls: &CallRegistry,
    wanted: impl Fn(&str) -> bool,
) -> Option<OpenRevisions> {
    let active = agent.active()?;
    let open = dunce::canonicalize(&active.path).ok()?;
    let diagram = agent
        .index
        .list(projects)
        .into_iter()
        .find(|d| dunce::canonicalize(&d.absolute).ok().as_ref() == Some(&open))?;
    if !wanted(&diagram.diagram_id) {
        return None;
    }
    let page = to_page(agent, app, "active_context", &json!({}), json!({}), calls)
        .await
        .ok()?;
    Some(OpenRevisions {
        diagram_id: diagram.diagram_id,
        revision: page.get("revision")?.as_str()?.to_string(),
        editor: page
            .get("editorRevision")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

/// Whether the diagram has moved since `proposal` was made. Open, it is judged against the page's
/// revisions — either one it would accept as current; closed, against the file. An editor revision
/// outlives neither the page nor the document's closing, so one is stale whenever the diagram isn't
/// open (or the page can't say).
pub(crate) fn proposal_stale(base: &str, diagram: &Diagram, live: Option<&OpenRevisions>) -> bool {
    match live.filter(|l| l.diagram_id == diagram.diagram_id) {
        Some(live) => base != live.revision && live.editor.as_deref() != Some(base),
        None => base != diagram.revision,
    }
}

fn get_proposal(
    agent: &Agent,
    projects: &[Project],
    args: &Value,
    live: Option<&OpenRevisions>,
) -> ToolResult {
    let proposal_id = args
        .get("proposalId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ToolError::new("INVALID_INPUT", "proposalId is required.")
                .details(json!({"path": "/proposalId"}))
        })?;
    let proposal = agent
        .with_proposals(|s| s.get(proposal_id).cloned())
        .flatten()
        .ok_or_else(|| {
            ToolError::new("NOT_FOUND", format!("No proposal with id {proposal_id}."))
        })?;
    // Re-checked on every read, not cached from submit time: a folder disabled since then hides it.
    let diagram = locate(agent, projects, &proposal.diagram_id)?;
    Ok(proposal_receipt(&proposal, &diagram, live))
}

fn list_proposals(
    agent: &Agent,
    projects: &[Project],
    args: &Value,
    live: Option<&OpenRevisions>,
) -> ToolResult {
    let diagram_filter = args.get("diagramId").and_then(Value::as_str);
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|n| (n as usize).clamp(1, LIST_PAGE_MAX))
        .unwrap_or(LIST_PAGE_MAX);
    let offset = check_list_args(args, &["diagramId", "limit", "cursor"])?;
    let all: Vec<Proposal> = agent
        .with_proposals(|s| s.list(diagram_filter).into_iter().cloned().collect())
        .unwrap_or_default();
    // Only proposals whose diagram is still in a folder agents may use are visible — the same live
    // scope re-check `get_proposal` makes, so nothing here trusts a grant from submit time.
    let byid: HashMap<String, Diagram> = agent
        .index
        .list(projects)
        .into_iter()
        .map(|d| (d.diagram_id.clone(), d))
        .collect();
    let in_scope: Vec<&Proposal> = all
        .iter()
        .filter(|p| byid.contains_key(&p.diagram_id))
        .collect();
    let page: Vec<Value> = in_scope
        .iter()
        .skip(offset)
        .take(limit)
        .map(|p| proposal_summary(p, byid.get(&p.diagram_id), live))
        .collect();
    let next = offset + page.len();
    let mut result = json!({ "proposals": page, "complete": next >= in_scope.len() });
    if next < in_scope.len() {
        result["cursor"] = json!(format!("o:{next}"));
    }
    Ok(result)
}

fn proposal_receipt(proposal: &Proposal, diagram: &Diagram, live: Option<&OpenRevisions>) -> Value {
    json!({
        "proposalId": proposal.id,
        "version": proposal.version,
        "status": serde_json::to_value(proposal.status).unwrap_or(Value::Null),
        "diagramId": proposal.diagram_id,
        "summary": proposal.summary,
        "counts": proposal.counts,
        "stale": proposal_stale(&proposal.base_revision, diagram, live),
        "createdAt": proposal.created_at,
        "updatedAt": proposal.updated_at,
    })
}

fn proposal_summary(
    proposal: &Proposal,
    diagram: Option<&Diagram>,
    live: Option<&OpenRevisions>,
) -> Value {
    json!({
        "proposalId": proposal.id,
        "diagramId": proposal.diagram_id,
        "status": serde_json::to_value(proposal.status).unwrap_or(Value::Null),
        "summary": proposal.summary,
        "stale": diagram.is_some_and(|d| proposal_stale(&proposal.base_revision, d, live)),
        "updatedAt": proposal.updated_at,
    })
}

/// Called from `agent_progress`: a short stage phrase for the call working on `page_id`, passed to
/// its agent as a progress frame. Best effort — a full or closed connection just misses one.
pub fn progress(agent: &Agent, page_id: u64, message: &str) {
    let sink = crate::util::lock(&agent.progress).get(&page_id).cloned();
    if let Some((out, call)) = sink {
        let message: String = message.chars().take(120).collect();
        let _ = out.try_send(json!({"type": "progress", "id": call, "message": message}));
    }
}

/// Called from `agent_gate`: the page is about to change the document for `page_id`.
pub fn gate_passed(agent: &Agent, page_id: u64) -> bool {
    if !agent.page.gate(page_id) {
        return false;
    }
    let key = crate::util::lock(&agent.gates).get(&page_id).cloned();
    if let Some(key) = key {
        let now = now_ms();
        let written = agent
            .with_ledger(|l| l.advance(&key, Stage::Committing, now, |_| {}))
            .map(|r| r.is_ok())
            .unwrap_or(false);
        if !written {
            // The ledger couldn't record the gate: going ahead would make a crash unrecoverable. (No
            // `page.cancel` here: `gate` has already moved the request past `Live`, where cancel acts.)
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_create_carries_the_pages_picture_where_the_sidecar_reads_one_and_nothing_else_of_it() {
        let composed = json!({"receipt": {"created": {"elements": 2}}, "picture": {"mimeType": "image/png", "data": "iVBORw0KGgo=", "width": 640, "height": 240, "bytes": 8}});
        let mut receipt = composed["receipt"].clone();
        attach_picture(&mut receipt, &composed);
        assert_eq!(receipt["mimeType"], "image/png");
        assert_eq!(receipt["data"], "iVBORw0KGgo=");
        assert_eq!(receipt["picture"], json!({"width": 640, "height": 240}));
        assert_eq!(receipt["created"]["elements"], 2);

        // No picture, one that is not an image, or one too big for the frame: the receipt as it was.
        for picture in [
            json!(null),
            json!({"mimeType": "text/html", "data": "x"}),
            json!({"mimeType": "image/png", "data": ""}),
            json!({"mimeType": "image/png", "data": "x".repeat(CREATE_PICTURE_MAX_BASE64 + 1)}),
        ] {
            let mut plain = json!({"created": {"elements": 2}});
            attach_picture(&mut plain, &json!({"picture": picture}));
            assert_eq!(plain, json!({"created": {"elements": 2}}));
        }
    }

    #[test]
    fn cancelling_before_page_registration_still_prevents_the_update() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let call = CallRegistry::new("s".into());
        let mut context = json!({});
        call.stamp(&mut context);
        assert_eq!(context, json!({"session": "s"}));
        // The broker is still looking through folders, before there is any page id to cancel.
        call.cancel(&agent);
        let error = register_update(&agent, "update_diagram:stopped", &call).unwrap_err();
        assert_eq!(error.code, "CANCELLED");
        assert_eq!(call.current(), None);
        assert!(crate::util::lock(&agent.gates).is_empty());
    }

    #[tokio::test]
    async fn a_correction_can_reuse_an_id_once_the_original_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent.ensure_ledger().unwrap();
        let calls = CallRegistry::new("external".into());
        let tool = "update_diagram";
        let args = json!({"requestId": "same", "ops": [{"op": "update", "id": "API"}]});
        let corrected = json!({"requestId": "same", "ops": [{"op": "update", "id": "api"}]});
        let Admission::Go { key, fp, guard } = admit(&agent, tool, &args, &[], &calls, |_| None)
            .await
            .unwrap_or_else(|e| panic!("{e:?}"))
        else {
            panic!("fresh request");
        };
        record(
            &agent,
            Entry {
                key: key.clone(),
                tool: tool.into(),
                fingerprint: fp,
                stage: Stage::Pending,
                at: now_ms(),
                diagram_id: None,
                path: None,
                receipt: None,
            },
        )
        .unwrap();

        let concurrent = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            admit(&agent, tool, &corrected, &[], &calls, |_| None),
        )
        .await
        .expect("a conflicting request must not wait");
        assert!(matches!(concurrent, Err(error) if error.code == "REQUEST_ID_MISMATCH"));
        fail(
            &agent,
            &key,
            &ToolError::new("INVALID_REFERENCE", "Unknown id"),
        );
        drop(guard);
        assert!(matches!(
            admit(&agent, tool, &corrected, &[], &calls, |_| None).await,
            Ok(Admission::Go { .. })
        ));
    }

    #[tokio::test]
    async fn a_cancelled_duplicate_does_not_wait_for_the_first_request_to_finish() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent.ensure_ledger().unwrap();
        let args = json!({"requestId": "same"});
        let _first = agent
            .claim("update_diagram:same", &fingerprint("update_diagram", &args))
            .unwrap_or_else(|_| panic!("fresh"));
        let calls = CallRegistry::new("external".into());
        let waiting = async {
            match admit(&agent, "update_diagram", &args, &[], &calls, |_| None).await {
                Err(error) => error.code,
                Ok(_) => panic!("the cancelled waiter must not be admitted"),
            }
        };
        let cancelling = async {
            tokio::task::yield_now().await;
            calls.cancel(&agent);
        };
        let (code, ()) = tokio::time::timeout(std::time::Duration::from_secs(1), async {
            tokio::join!(waiting, cancelling)
        })
        .await
        .expect("cancellation releases the duplicate while the first key is still held");
        assert_eq!(code, "CANCELLED");
    }

    #[test]
    fn cancelling_between_page_requests_prevents_the_next_one() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let call = CallRegistry::new("external".into());
        let (first, _rx) = agent.page.register();
        assert!(call.track(&agent, first));
        agent.page.forget(first);
        call.untrack(&agent, first);
        // Cancellation is sticky: it holds for page requests made after it.
        call.cancel(&agent);
        let (second, _rx) = agent.page.register();
        assert!(!call.track(&agent, second));
        assert!(!agent.page.gate(second));
        assert_eq!(call.current(), None);
    }

    #[test]
    fn cancellation_and_registration_cannot_miss_each_other() {
        use std::sync::{Arc, Barrier};
        let dir = tempfile::tempdir().unwrap();
        let agent = Arc::new(Agent::new(dir.path()));
        for _ in 0..32 {
            let call = Arc::new(CallRegistry::new("external".into()));
            let start = Arc::new(Barrier::new(2));
            let (id, _rx) = agent.page.register();
            std::thread::scope(|scope| {
                scope.spawn(|| {
                    start.wait();
                    call.track(&agent, id);
                });
                start.wait();
                call.cancel(&agent);
            });
            assert!(
                !agent.page.gate(id),
                "both orderings must cancel the live page"
            );
            call.untrack(&agent, id);
            agent.page.forget(id);
        }
    }

    #[tokio::test]
    async fn cancellation_preserves_a_page_already_past_its_commit_gate() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let call = CallRegistry::new("external".into());
        let (id, rx) = agent.page.register();
        assert!(call.track(&agent, id));
        assert!(agent.page.gate(id));
        call.cancel(&agent);
        assert!(
            agent.page.gate(id),
            "a commit already in flight must finish"
        );
        agent.page.respond(id, json!({"persisted": true}));
        assert_eq!(
            agent.page.wait(id, rx, Budgets::default()).await.unwrap(),
            json!({"persisted": true})
        );
        call.untrack(&agent, id);
        assert_eq!(
            register_update(&agent, "later", &call).unwrap_err().code,
            "CANCELLED"
        );
    }

    #[test]
    fn disabling_access_cancels_a_broker_call_after_its_client_disconnected() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let connection = std::sync::Arc::new(CallRegistry::new("external".into()));
        agent.track_call(&connection);
        let executing = connection.clone();
        drop(connection);
        let committing = std::sync::Arc::new(CallRegistry::new("committing".into()));
        agent.track_call(&committing);
        let (committed_page, _reply) = agent.page.register();
        assert!(committing.track(&agent, committed_page));
        assert!(agent.page.gate(committed_page));
        // A broker intentionally survives disconnect to settle its ledger. Access turned off
        // afterwards must still reach it while folder lookup has not yet registered a page id.
        agent.disable();
        assert!(
            agent.page.gate(committed_page),
            "a commit already in flight must finish"
        );
        assert_eq!(
            register_update(&agent, "update_diagram:disconnected", &executing)
                .unwrap_err()
                .code,
            "CANCELLED"
        );
        let (id, _reply) = agent.page.register();
        assert!(!executing.track(&agent, id));
        assert!(!agent.page.gate(id));
    }

    #[test]
    fn quitting_cancels_pre_gate_work_even_after_the_client_disconnected() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let call = std::sync::Arc::new(CallRegistry::new("external".into()));
        agent.track_call(&call);
        let committing = std::sync::Arc::new(CallRegistry::new("committing".into()));
        agent.track_call(&committing);
        let (id, _rx) = agent.page.register();
        committing.track(&agent, id);
        assert!(agent.page.gate(id));
        agent.shutdown("quit");
        assert!(call.is_cancelled());
        assert!(agent.page.gate(id), "already gated work may finish");
    }

    #[test]
    fn global_call_tracking_does_not_keep_finished_requests_alive() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let completed = std::sync::Arc::new(CallRegistry::new("external".into()));
        let weak = std::sync::Arc::downgrade(&completed);
        agent.track_call(&completed);
        drop(completed);
        assert!(weak.upgrade().is_none());
        let next = std::sync::Arc::new(CallRegistry::new("next".into()));
        agent.track_call(&next);
        assert_eq!(crate::util::lock(&agent.calls).len(), 1);
    }

    #[test]
    fn a_call_from_an_agent_the_person_connected_carries_no_run() {
        let mut context = json!({});
        CallRegistry::new("s".into()).stamp(&mut context);
        assert_eq!(context, json!({"session": "s"}));
    }

    #[test]
    fn titles_match_ignoring_case_and_spacing_but_not_words() {
        assert_eq!(title_key("  Order   Processing "), "order processing");
        assert_eq!(title_key("ORDER processing"), title_key("Order Processing"));
        assert_ne!(
            title_key("Order Processing v2"),
            title_key("Order Processing")
        );
        assert!(title_key("Order Processing v2").contains(&title_key("processing")));
    }

    #[cfg(unix)]
    #[test]
    fn a_path_swapped_to_an_out_of_scope_symlink_is_refused_before_file_io() {
        let dir = tempfile::tempdir().unwrap();
        let allowed = dir.path().join("allowed");
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&allowed).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let target = allowed.join("a.draftcanvas");
        std::fs::write(&target, "original").unwrap();
        let projects = [Project {
            root: dunce::canonicalize(&allowed).unwrap(),
            name: "P".into(),
        }];
        assert!(checked_path(&projects, &target).is_ok());
        std::fs::write(outside.join("a.draftcanvas"), "private").unwrap();
        std::fs::remove_file(&target).unwrap();
        std::os::unix::fs::symlink(outside.join("a.draftcanvas"), &target).unwrap();
        assert_eq!(
            checked_path(&projects, &target).unwrap_err().code,
            "OUT_OF_SCOPE"
        );
        assert_eq!(
            std::fs::read_to_string(outside.join("a.draftcanvas")).unwrap(),
            "private"
        );
    }

    #[test]
    fn a_fingerprint_ignores_key_order_and_the_request_id() {
        let a = json!({"requestId": "1", "title": "T", "nodes": [{"id": "a", "label": "A"}]});
        let b = json!({"nodes": [{"label": "A", "id": "a"}], "title": "T", "requestId": "2"});
        assert_eq!(
            fingerprint("create_diagram", &a),
            fingerprint("create_diagram", &b)
        );
        let c = json!({"nodes": [{"label": "B", "id": "a"}], "title": "T"});
        assert_ne!(
            fingerprint("create_diagram", &a),
            fingerprint("create_diagram", &c)
        );
        assert_ne!(
            fingerprint("create_diagram", &a),
            fingerprint("update_diagram", &a)
        );
    }

    /// The sidecar offers whatever `tools.json` (generated from `src/agent/schema.ts`) lists, and
    /// forwards every call here: a tool defined there but not dispatched here would reach an agent as
    /// `UNKNOWN_TOOL` — from a server that just advertised it.
    #[test]
    fn every_tool_the_sidecar_offers_is_dispatched_here() {
        let tools: Vec<Value> = serde_json::from_str(include_str!("../../mcp/tools.json"))
            .expect("tools.json is generated from src/agent/schema.ts");
        let offered: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.get("name").and_then(Value::as_str))
            .collect();
        assert_eq!(offered, TOOLS);
    }

    #[test]
    fn page_errors_keep_only_documented_codes() {
        let known = page_error(Some(
            &json!({"code": "REVISION_CONFLICT", "message": "stale"}),
        ));
        assert_eq!(known.code, "REVISION_CONFLICT");
        let unknown = page_error(Some(&json!({"code": "SOMETHING_NEW", "message": "x"})));
        assert_eq!(unknown.code, "INTERNAL");
    }

    #[test]
    fn an_update_can_record_its_gate_immediately_after_delivery() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent.ensure_ledger().unwrap();
        let key = "update_diagram:fast";
        record(
            &agent,
            Entry {
                key: key.into(),
                tool: "update_diagram".into(),
                fingerprint: "fp".into(),
                stage: Stage::Pending,
                at: now_ms(),
                diagram_id: None,
                path: None,
                receipt: None,
            },
        )
        .unwrap();
        let calls = CallRegistry::new("session".into());
        let (id, _rx) = register_update(&agent, key, &calls).unwrap();
        // Simulate the page's first action before the event sender gets another turn.
        assert!(gate_passed(&agent, id));
        assert_eq!(calls.current(), Some(id));
        assert_eq!(
            agent.with_ledger(|l| l.get(key).unwrap().stage),
            Some(Stage::Committing)
        );
        // A restart must see an unknown outcome, never a Pending update safe to repeat.
        let ledger = super::super::ledger::Ledger::open(agent.dir(), now_ms()).unwrap();
        assert!(matches!(
            ledger.begin(key, "fp"),
            Begin::Unresolved(Entry {
                stage: Stage::Committing,
                ..
            })
        ));
    }

    fn pending_create(id: &str) -> Entry {
        Entry {
            key: "create_diagram:r".into(),
            tool: "create_diagram".into(),
            fingerprint: "f".into(),
            stage: Stage::Committing,
            at: 0,
            diagram_id: Some(id.into()),
            path: None,
            receipt: None,
        }
    }

    #[test]
    fn a_crash_after_the_file_was_written_recovers_the_create_by_its_minted_id() {
        let dir = tempfile::tempdir().unwrap();
        let projects = vec![Project {
            root: dunce::canonicalize(dir.path()).unwrap(),
            name: "P".into(),
        }];
        let index = scope::DiagramIndex::default();
        // The crash came before the file: nothing to recover, so the request may run again.
        assert_eq!(
            recover_create(&index, &projects, &pending_create("d_minted00001")),
            None
        );
        // The crash came after the file, before the ledger heard: found by the id minted for it.
        std::fs::write(
            dir.path().join("Shop.draftcanvas"),
            r#"{"format":"draft-canvas","version":15,"metadata":{"id":"d_minted00001","title":"Shop"}}"#,
        )
        .unwrap();
        let receipt = recover_create(&index, &projects, &pending_create("d_minted00001")).unwrap();
        assert_eq!(receipt["recovered"], json!(true));
        assert_eq!(receipt["path"], json!("Shop.draftcanvas"));
        // A file with some other id proves nothing about this request.
        assert_eq!(
            recover_create(&index, &projects, &pending_create("d_other000001")),
            None
        );
    }

    #[test]
    fn an_interrupted_create_can_resume_only_when_its_target_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("New.draftcanvas");
        let mut entry = pending_create("d_new");
        entry.path = Some(target.to_string_lossy().into_owned());
        assert!(safe_to_resume(&entry));
        std::fs::write(&target, "existing").unwrap();
        assert!(
            !safe_to_resume(&entry),
            "an existing file needs recovery, never another create"
        );
        entry.tool = "update_diagram".into();
        std::fs::remove_file(target).unwrap();
        assert!(
            !safe_to_resume(&entry),
            "a missing update target does not prove no mutation"
        );
    }

    #[tokio::test]
    async fn a_local_edit_retry_replays_before_resolving_names_again() {
        for (tool, intent) in [
            ("update_diagram", false),
            ("submit_proposal", false),
            ("update_diagram", true),
            ("submit_proposal", true),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let agent = Agent::new(dir.path());
            agent.ensure_ledger().unwrap();
            let mut args = json!({"diagramId":"d_1", "requestId":"rename", "rename":{"from":"API","to":"Gateway"}});
            if intent {
                args.as_object_mut().unwrap().remove("rename");
                args["expectedRevision"] = json!("o:captured.1");
                args["intent"] = json!({"kind":"add","type":"service","label":"Audit"});
            }
            if tool == "submit_proposal" {
                args["summary"] = json!("Rename API");
            }
            record(
                &agent,
                Entry {
                    key: format!("{tool}:rename"),
                    tool: tool.into(),
                    fingerprint: fingerprint(tool, &args),
                    stage: Stage::Committed,
                    at: now_ms(),
                    diagram_id: Some("d_1".into()),
                    path: None,
                    receipt: Some(if tool == "submit_proposal" {
                        json!({"proposalId":"p_1","status":"pending","revision":"f:2"})
                    } else {
                        json!({"applied":true,"persisted":true,"state":"saved","revision":"f:2"})
                    }),
                },
            )
            .unwrap();
            let calls = CallRegistry::new("external".into());
            let Admission::Replay(receipt) = admit(&agent, tool, &args, &[], &calls, |_| None)
                .await
                .unwrap()
            else {
                panic!("a completed rename must never enter the page again");
            };
            assert_eq!(receipt["revision"], "f:2");
            assert_eq!(receipt["replayed"], true);
            let mut changed = args.clone();
            if intent {
                changed["intent"]["label"] = json!("Different");
            } else {
                changed["rename"]["to"] = json!("Different");
            }
            assert!(
                matches!(admit(&agent, tool, &changed, &[], &calls, |_| None).await, Err(error) if error.code == "REQUEST_ID_MISMATCH")
            );
        }
    }

    #[tokio::test]
    async fn a_retry_after_its_diagram_was_renamed_replays_the_receipt() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let agent = Agent::new(data.path());
        agent.ensure_ledger().unwrap();
        let project = diagram_project(folder.path(), "P", "Shop", "d_shop0000001");
        let first = project.root.join("Shop.draftcanvas");
        let args = json!({"diagramId":"d_shop0000001", "requestId":"r1", "expectedRevision":"f:1", "ops":[]});
        record(
            &agent,
            Entry {
                key: "update_diagram:r1".into(),
                tool: "update_diagram".into(),
                fingerprint: fingerprint("update_diagram", &args),
                stage: Stage::Committed,
                at: now_ms(),
                diagram_id: Some("d_shop0000001".into()),
                path: Some(first.to_string_lossy().into()),
                receipt: Some(json!({"applied":true,"persisted":true,"revision":"f:2"})),
            },
        )
        .unwrap();
        std::fs::rename(&first, project.root.join("Store.draftcanvas")).unwrap();
        let calls = CallRegistry::new("external".into());
        let projects = [project];
        let Admission::Replay(receipt) =
            admit(&agent, "update_diagram", &args, &projects, &calls, |_| None)
                .await
                .unwrap()
        else {
            panic!("a finished request must replay, wherever its diagram moved within scope");
        };
        assert_eq!(receipt["revision"], "f:2");
        assert_eq!(receipt["replayed"], true);
        // Its folder no longer open to agents: still refused.
        assert!(matches!(
            admit(&agent, "update_diagram", &args, &[], &calls, |_| None).await,
            Err(error) if error.code == "OUT_OF_SCOPE"
        ));
    }

    #[test]
    fn a_create_that_loses_its_name_to_another_takes_the_next_one() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent.ensure_ledger().unwrap();
        // pending_create's request, already past its gate.
        let key = "create_diagram:r";
        record(&agent, pending_create("d_race0000001")).unwrap();
        let folder = dir.path().join("P");
        std::fs::create_dir(&folder).unwrap();
        // Another create took "Shop" after the name was picked.
        std::fs::write(folder.join("Shop.draftcanvas"), "theirs").unwrap();
        let mut names = ["Shop.draftcanvas", "Shop 2.draftcanvas"].into_iter();
        let (target, _) =
            claim_new_file(&agent, key, || folder.join(names.next().unwrap()), b"mine").unwrap();
        assert!(target.ends_with("Shop 2.draftcanvas"));
        assert_eq!(
            std::fs::read_to_string(folder.join("Shop.draftcanvas")).unwrap(),
            "theirs"
        );
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "mine");

        // Every name taken: a definite refusal that can be retried, never "outcome unknown".
        let error =
            claim_new_file(&agent, key, || folder.join("Shop.draftcanvas"), b"mine").unwrap_err();
        assert_eq!(error.code, "BUSY");
        assert_eq!(error.retryable, Some(true));
        assert_eq!(
            agent.with_ledger(|l| l.begin(key, "f")),
            Some(Begin::Fresh),
            "a retry runs again rather than answering OUTCOME_UNKNOWN"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("Shop.draftcanvas")).unwrap(),
            "theirs"
        );
    }

    #[test]
    fn a_replayed_unsaved_receipt_says_its_durability_is_unverified() {
        let entry = Entry {
            key: "k".into(),
            tool: "update_diagram".into(),
            fingerprint: "f".into(),
            stage: Stage::Committed,
            at: 0,
            diagram_id: None,
            path: None,
            receipt: Some(json!({"persisted": false, "state": "applied-unsaved"})),
        };
        let receipt = replay_receipt(&entry, &[], None).unwrap();
        assert_eq!(receipt["replayed"], json!(true));
        assert_eq!(receipt["durability"], json!("unverified"));
    }

    #[test]
    fn a_replayed_post_commit_error_remains_an_error() {
        let mut entry = pending_create("d_1");
        entry.stage = Stage::Committed;
        entry.receipt =
            Some(ToolError::new("INTERNAL", "Saving failed after applying.").to_value());
        let error = replay_receipt(&entry, &[], None).unwrap_err();
        assert_eq!(error.code, "INTERNAL");
        assert_eq!(error.details.unwrap()["replayed"], true);
    }

    fn stored_proposal(
        id: &str,
        diagram_id: &str,
        status: ProposalStatus,
        updated_at: u64,
    ) -> Proposal {
        Proposal {
            id: id.into(),
            submission: None,
            version: 1,
            diagram_id: diagram_id.into(),
            path: vec![],
            status,
            base_revision: "o:1.1".into(),
            ops: json!([{ "op": "update", "id": "a", "set": { "label": "New" } }]),
            layout: None,
            scope: None,
            counts: json!({"added": 0, "updated": 1, "removed": 0}),
            preconditions: json!({}),
            summary: "Summary".into(),
            rationale: String::new(),
            assumptions: vec![],
            open_questions: vec![],
            source_ref: None,
            created_at: updated_at,
            updated_at,
            resolved_at: None,
            history: vec![],
        }
    }

    fn diagram_project(
        dir: &std::path::Path,
        name: &str,
        title: &str,
        diagram_id: &str,
    ) -> Project {
        std::fs::write(
            dir.join(format!("{title}.draftcanvas")),
            format!(r#"{{"format":"draft-canvas","version":15,"metadata":{{"id":"{diagram_id}","title":"{title}"}}}}"#),
        )
        .unwrap();
        Project {
            root: dunce::canonicalize(dir).unwrap(),
            name: name.into(),
        }
    }

    #[test]
    fn a_title_is_found_whole_first_and_by_its_words_last() {
        let d = |title: &str, path: &str| Diagram {
            diagram_id: "d".into(),
            title: title.into(),
            project: "P".into(),
            path: path.into(),
            revision: "f:1".into(),
            absolute: PathBuf::from("/tmp/x"),
        };
        let rank = |title: &str, path: &str, query: &str| {
            query_rank(&d(title, path), &title_key(query), &words_of(query))
        };
        assert_eq!(rank("Payments", "a.draftcanvas", "payments"), Some(0));
        assert_eq!(rank("Payments v2", "a.draftcanvas", "payments"), Some(1));
        assert_eq!(
            rank("Payments - Checkout", "a.draftcanvas", "checkout payments"),
            Some(2)
        );
        assert_eq!(
            rank("Overview", "billing/map.draftcanvas", "billing overview"),
            Some(2)
        );
        assert_eq!(rank("Payments", "a.draftcanvas", "orders payments"), None);
        assert_eq!(rank("Payments", "a.draftcanvas", "--"), None);
    }

    #[test]
    fn a_list_refuses_what_it_does_not_take() {
        let takes = &["query", "cursor"];
        assert_eq!(check_list_args(&json!({}), takes).unwrap(), 0);
        assert_eq!(
            check_list_args(&json!({"cursor": "o:25"}), takes).unwrap(),
            25
        );
        for (args, path) in [
            (json!({"title": "Orders"}), "/title"),
            (json!({"cursor": "25"}), "/cursor"),
            (json!({"cursor": 25}), "/cursor"),
        ] {
            let error = check_list_args(&args, takes).unwrap_err();
            assert_eq!(error.code, "INVALID_INPUT");
            assert_eq!(error.details.unwrap()["path"], json!(path));
        }
    }

    #[test]
    fn the_open_diagram_is_the_one_meant_where_it_can_be() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let deep = dir.path().join("a/b/c/d/e/f/g/h");
        std::fs::create_dir_all(&deep).unwrap();
        let project = diagram_project(dir.path(), "P", "Orders", "d_orders0001");
        diagram_project(&deep, "P", "Deep", "d_deep000001");
        let projects = [project];
        let open = |path: PathBuf| {
            agent.set_active(Some(crate::agent::ActiveDoc {
                handle: "h".into(),
                path,
                dirty: false,
            }))
        };
        // Nothing open: a read that names nothing is told so, and a draft is said to be one.
        assert_eq!(
            named_or_open(&agent, &projects, &json!({}))
                .unwrap_err()
                .code,
            "NOT_ACTIVE"
        );
        agent.set_draft_open(true);
        assert!(named_or_open(&agent, &projects, &json!({}))
            .unwrap_err()
            .message
            .contains("draft"));
        agent.set_draft_open(false);
        // Deeper than a walk goes, and found once it is on screen.
        assert!(locate(&agent, &projects, "d_deep000001").is_err());
        open(deep.join("Deep.draftcanvas"));
        assert_eq!(
            locate(&agent, &projects, "d_deep000001").unwrap().title,
            "Deep"
        );
        assert_eq!(
            named_or_open(&agent, &projects, &json!({})).unwrap().title,
            "Deep"
        );
        // A copied file: refused while neither is open, and the open one once one is.
        std::fs::copy(
            dir.path().join("Orders.draftcanvas"),
            dir.path().join("Orders copy.draftcanvas"),
        )
        .unwrap();
        assert_eq!(
            locate(&agent, &projects, "d_orders0001").unwrap_err().code,
            "AMBIGUOUS_DIAGRAM"
        );
        open(dir.path().join("Orders copy.draftcanvas"));
        assert_eq!(
            locate(&agent, &projects, "d_orders0001").unwrap().path,
            "Orders copy.draftcanvas"
        );
        // Outside every enabled folder it is nobody's.
        let outside = tempfile::tempdir().unwrap();
        diagram_project(outside.path(), "X", "Secret", "d_secret0001");
        open(outside.path().join("Secret.draftcanvas"));
        assert_eq!(
            locate(&agent, &projects, "d_secret0001").unwrap_err().code,
            "NOT_FOUND"
        );
        assert_eq!(
            named_or_open(&agent, &projects, &json!({}))
                .unwrap_err()
                .code,
            "NOT_ACTIVE"
        );
    }

    #[test]
    fn a_new_diagram_goes_beside_the_last_one_when_nobody_says_where() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let agent = Agent::new(a.path());
        let projects = [
            diagram_project(a.path(), "A", "Orders", "d_orders0001"),
            diagram_project(b.path(), "B", "Billing", "d_billing001"),
        ];
        let name = |session: &str| usual_project(&agent, &projects, session).map(|p| p.name);
        assert_eq!(name("s"), None, "with nothing to go by, it is asked");
        agent.set_active(Some(crate::agent::ActiveDoc {
            handle: "h".into(),
            path: a.path().join("Orders.draftcanvas"),
            dirty: false,
        }));
        assert_eq!(name("s").as_deref(), Some("A"));
        agent.sessions.note(
            "s",
            crate::agent::session::Recent {
                diagram_id: "d_billing001".into(),
                title: "Billing".into(),
                revision: "f:1".into(),
            },
        );
        assert_eq!(name("s").as_deref(), Some("B"));
        assert_eq!(name("another").as_deref(), Some("A"));
    }

    #[test]
    fn cancelling_after_preparation_keeps_a_proposal_out_of_the_store() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent.ensure_ledger().unwrap();
        let call = CallRegistry::new("external".into());
        let proposal = stored_proposal("p_stopped", "d_1", ProposalStatus::Pending, 1);
        let entry = Entry {
            key: "submit_proposal:stopped".into(),
            tool: "submit_proposal".into(),
            fingerprint: "f".into(),
            stage: Stage::Pending,
            at: 1,
            diagram_id: Some(proposal.id.clone()),
            path: None,
            receipt: None,
        };
        record(&agent, entry.clone()).unwrap();
        // The page has finished its dry run, but the proposal has not been saved yet.
        call.cancel(&agent);
        let error = persist_proposal(&agent, &call, &entry.key, &proposal, None).unwrap_err();
        assert_eq!(error.code, "CANCELLED");
        fail(&agent, &entry.key, &error);
        assert!(agent
            .with_proposals(|store| store.get(&proposal.id).is_none())
            .unwrap());
        assert_eq!(recover_submit_proposal(&agent, &entry), None);
        assert_eq!(
            agent.with_ledger(|ledger| ledger.get(&entry.key).unwrap().stage),
            Some(Stage::Failed)
        );
    }

    #[test]
    fn a_proposal_past_its_gate_finishes_without_blocking_stop() {
        use std::sync::{mpsc, Arc};
        let dir = tempfile::tempdir().unwrap();
        let agent = Arc::new(Agent::new(dir.path()));
        let call = Arc::new(CallRegistry::new("external".into()));
        let proposal = stored_proposal("p_saving", "d_1", ProposalStatus::Pending, 1);
        let (started, entered) = mpsc::channel();
        let (release, proceed) = mpsc::channel();
        let saving = {
            let (agent, call) = (agent.clone(), call.clone());
            std::thread::spawn(move || {
                call.persist(|| {
                    started.send(()).unwrap();
                    proceed.recv().unwrap();
                    agent
                        .with_proposals(|store| store.put(proposal))
                        .unwrap()
                        .map_err(|_| ToolError::new("INTERNAL", "save failed"))
                })
            })
        };
        entered
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        let (cancelling, requested) = mpsc::channel();
        let (cancelled, finished) = mpsc::channel();
        let stopping = {
            let (agent, call) = (agent.clone(), call.clone());
            std::thread::spawn(move || {
                cancelling.send(()).unwrap();
                call.cancel(&agent);
                cancelled.send(()).unwrap();
            })
        };
        requested
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        let stopped_promptly = finished
            .recv_timeout(std::time::Duration::from_secs(5))
            .is_ok();
        release.send(()).unwrap();
        assert!(saving.join().unwrap().is_ok());
        stopping.join().unwrap();
        assert!(
            stopped_promptly,
            "Stop must not wait for disk I/O after the proposal's commit gate"
        );
        assert!(agent
            .with_proposals(|store| store.get("p_saving").is_some())
            .unwrap());
    }

    #[test]
    fn a_pending_submit_proposal_recovers_by_its_minted_id_once_the_store_holds_it() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let entry = Entry {
            key: "submit_proposal:r".into(),
            tool: "submit_proposal".into(),
            fingerprint: "f".into(),
            stage: Stage::Pending,
            at: 0,
            diagram_id: Some("p_minted00001".into()),
            path: None,
            receipt: None,
        };
        // The crash came before the store write: nothing to recover, so the request may run again.
        assert_eq!(recover_submit_proposal(&agent, &entry), None);
        agent
            .with_proposals(|s| {
                let mut proposal =
                    stored_proposal("p_minted00001", "d_1", ProposalStatus::Pending, 1);
                proposal.submission = Some(format!("{}:{}", entry.key, entry.fingerprint));
                s.put(proposal)
            })
            .unwrap()
            .unwrap();
        // The crash came after the store write, before the ledger heard: found by the minted id.
        let receipt = recover_submit_proposal(&agent, &entry).unwrap();
        assert_eq!(receipt["recovered"], json!(true));
        assert_eq!(receipt["proposalId"], json!("p_minted00001"));
        assert_eq!(receipt["version"], json!(1));
    }

    #[test]
    fn legacy_proposal_recovery_never_repeats_an_ambiguous_store_write() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let mut entry = pending_create("p_legacy");
        entry.tool = "submit_proposal".into();
        entry.stage = Stage::Pending;
        entry.at = 10;
        agent
            .with_proposals(|store| {
                store.put(stored_proposal(
                    "p_legacy",
                    "d_1",
                    ProposalStatus::Pending,
                    10,
                ))
            })
            .unwrap()
            .unwrap();
        assert!(legacy_proposal_outcome_uncertain(&agent, &entry));
        assert_eq!(recover_submit_proposal(&agent, &entry), None);
        entry.at = 11;
        assert!(
            !legacy_proposal_outcome_uncertain(&agent, &entry),
            "an older version proves this revise never wrote"
        );
    }

    #[test]
    fn a_revise_cannot_take_over_another_diagrams_proposal() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent
            .with_proposals(|s| s.put(stored_proposal("p_b", "d_b", ProposalStatus::Pending, 1)))
            .unwrap()
            .unwrap();
        assert_eq!(
            revisable(&agent, "p_b", "d_a").unwrap_err().code,
            "INVALID_INPUT"
        );
        assert_eq!(revisable(&agent, "p_b", "d_b").unwrap().id, "p_b");
        assert_eq!(
            revisable(&agent, "p_none", "d_b").unwrap_err().code,
            "NOT_FOUND"
        );
    }

    #[test]
    fn an_interrupted_revise_is_not_mistaken_for_the_version_it_revises() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent
            .with_proposals(|s| {
                s.put(stored_proposal(
                    "p_revised0001",
                    "d_1",
                    ProposalStatus::Pending,
                    5,
                ))
            })
            .unwrap()
            .unwrap();
        let entry = Entry {
            key: "submit_proposal:r2".into(),
            tool: "submit_proposal".into(),
            fingerprint: "f".into(),
            stage: Stage::Pending,
            at: 10,
            diagram_id: Some("p_revised0001".into()),
            path: None,
            receipt: None,
        };
        // Version 1 was there before this revise began: the revise never reached the store.
        assert_eq!(recover_submit_proposal(&agent, &entry), None);
        let mut revised = stored_proposal("p_revised0001", "d_1", ProposalStatus::Pending, 12);
        revised.version = 2;
        // A newer timestamp alone is not evidence this request wrote the version.
        agent
            .with_proposals(|s| s.put(revised.clone()))
            .unwrap()
            .unwrap();
        assert_eq!(recover_submit_proposal(&agent, &entry), None);
        revised.submission = Some(format!("{}:{}", entry.key, entry.fingerprint));
        agent.with_proposals(|s| s.put(revised)).unwrap().unwrap();
        assert_eq!(
            recover_submit_proposal(&agent, &entry).unwrap()["version"],
            json!(2)
        );
    }

    #[test]
    fn get_proposal_reports_status_and_staleness_against_the_live_diagram_revision() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let project = diagram_project(dir.path(), "P", "Orders", "d_orders0001");
        agent
            .with_proposals(|s| {
                s.put(stored_proposal(
                    "p1",
                    "d_orders0001",
                    ProposalStatus::Pending,
                    1,
                ))
            })
            .unwrap()
            .unwrap();
        let receipt = get_proposal(&agent, &[project], &json!({"proposalId": "p1"}), None).unwrap();
        assert_eq!(receipt["status"], json!("pending"));
        assert_eq!(receipt["summary"], json!("Summary"));
        // The proposal's base revision won't match a freshly indexed file's own revision.
        assert_eq!(receipt["stale"], json!(true));
    }

    #[test]
    fn a_proposal_on_unsaved_edits_is_current_while_the_open_document_still_stands_there() {
        let diagram = Diagram {
            diagram_id: "d_orders0001".into(),
            title: "Orders".into(),
            project: "P".into(),
            path: "Orders.draftcanvas".into(),
            revision: "f:0123456789abcdef".into(),
            absolute: std::path::PathBuf::from("/tmp/Orders.draftcanvas"),
        };
        let live = |revision: &str, editor: &str| OpenRevisions {
            diagram_id: "d_orders0001".into(),
            revision: revision.into(),
            editor: Some(editor.into()),
        };
        // Submitted on unsaved edits: an editor revision, never the file's.
        assert!(!proposal_stale(
            "o:ab.7",
            &diagram,
            Some(&live("o:ab.7", "o:ab.7"))
        ));
        // Saved since without another edit: the page hands out the file revision, the editor's stands.
        assert!(!proposal_stale(
            "o:ab.7",
            &diagram,
            Some(&live("f:fedcba9876543210", "o:ab.7"))
        ));
        // Edited since.
        assert!(proposal_stale(
            "o:ab.7",
            &diagram,
            Some(&live("o:ab.8", "o:ab.8"))
        ));
        // Closed, or the page can't say: an editor revision is gone with it.
        assert!(proposal_stale("o:ab.7", &diagram, None));
        // A file revision: the page's word when open (unsaved edits on top move it), the file's otherwise.
        assert!(!proposal_stale("f:0123456789abcdef", &diagram, None));
        assert!(proposal_stale(
            "f:0123456789abcdef",
            &diagram,
            Some(&live("o:ab.9", "o:ab.9"))
        ));
        assert!(!proposal_stale(
            "f:0123456789abcdef",
            &diagram,
            Some(&live("f:0123456789abcdef", "o:ab.9"))
        ));
        // Another diagram's revisions say nothing about this one.
        let other = OpenRevisions {
            diagram_id: "d_other".into(),
            revision: "o:ab.7".into(),
            editor: Some("o:ab.7".into()),
        };
        assert!(proposal_stale("o:ab.7", &diagram, Some(&other)));
    }

    #[test]
    fn get_proposal_refuses_one_whose_diagram_left_the_enabled_folders() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        agent
            .with_proposals(|s| {
                s.put(stored_proposal(
                    "p1",
                    "d_gone00001",
                    ProposalStatus::Pending,
                    1,
                ))
            })
            .unwrap()
            .unwrap();
        let error = get_proposal(&agent, &[], &json!({"proposalId": "p1"}), None).unwrap_err();
        assert_eq!(error.code, "NOT_ENABLED");
    }

    #[test]
    fn list_proposals_paginates_and_hides_out_of_scope_diagrams() {
        let dir = tempfile::tempdir().unwrap();
        let agent = Agent::new(dir.path());
        let project = diagram_project(dir.path(), "P", "Orders", "d_orders0001");
        agent
            .with_proposals(|s| {
                s.put(stored_proposal(
                    "older",
                    "d_orders0001",
                    ProposalStatus::Pending,
                    1,
                ))?;
                s.put(stored_proposal(
                    "newer",
                    "d_orders0001",
                    ProposalStatus::Pending,
                    2,
                ))?;
                s.put(stored_proposal(
                    "hidden",
                    "d_not_enabled",
                    ProposalStatus::Pending,
                    3,
                ))
            })
            .unwrap()
            .unwrap();
        let result = list_proposals(&agent, &[project], &json!({"limit": 1}), None).unwrap();
        let page = result["proposals"].as_array().unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0]["proposalId"], json!("newer"), "newest first");
        assert_eq!(result["complete"], json!(false));
        let cursor = result["cursor"].as_str().unwrap().to_string();
        let next = list_proposals(
            &agent,
            &[Project {
                root: dunce::canonicalize(dir.path()).unwrap(),
                name: "P".into(),
            }],
            &json!({"cursor": cursor}),
            None,
        )
        .unwrap();
        let next_page = next["proposals"].as_array().unwrap();
        assert_eq!(next_page.len(), 1);
        assert_eq!(next_page[0]["proposalId"], json!("older"));
        assert_eq!(
            next["complete"],
            json!(true),
            "the out-of-scope proposal is excluded, not just hidden past the page"
        );
    }
}
