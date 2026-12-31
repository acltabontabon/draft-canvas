//! What one agent session has worked on here, so `list_diagrams` can remind it after its own context
//! was trimmed — never a "last diagram" shared between agents.
//!
//! A session is one running sidecar: it makes up a nonce when it starts and sends it in every hello,
//! so a reconnect after the app restarted its listener is still the same session. Memory only, and
//! bounded: an app restart forgets every session (the agent's own record of the ids it was given is
//! the authority; this is a courtesy), and the least recently heard-from session is dropped first.

use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;

const SESSIONS: usize = 64;
const PER_SESSION: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub diagram_id: String,
    pub title: String,
    pub revision: String,
}

#[derive(Default)]
pub struct Sessions {
    /// Most recently heard-from last; each session's diagrams most recent first.
    inner: Mutex<VecDeque<(String, VecDeque<Recent>)>>,
    /// What refused creates said about where they go, oldest first (see `amending`).
    refused: Mutex<VecDeque<(String, String, serde_json::Value)>>,
}

const REFUSED: usize = 64;

/// The fields of a create this side acts on; everything else is the page's.
const PLACED_BY: [&str; 3] = ["project", "open", "allowDuplicateTitle"];

impl Sessions {
    /// Records that `session` created or changed a diagram.
    pub fn note(&self, session: &str, recent: Recent) {
        if session.is_empty() {
            return;
        }
        let mut all = crate::util::lock(&self.inner);
        let mut mine = match all.iter().position(|(s, _)| s == session) {
            Some(at) => all.remove(at).map(|(_, r)| r).unwrap_or_default(),
            None => VecDeque::new(),
        };
        mine.retain(|r| r.diagram_id != recent.diagram_id);
        mine.push_front(recent);
        mine.truncate(PER_SESSION);
        all.push_back((session.to_string(), mine));
        while all.len() > SESSIONS {
            all.pop_front();
        }
    }

    /// Keeps where a create that was refused was meant to go. The page keeps what it draws.
    pub fn note_refused(&self, session: &str, args: &serde_json::Value) {
        let Some(id) = args.get("requestId").and_then(|id| id.as_str()) else {
            return;
        };
        let kept: serde_json::Map<_, _> = PLACED_BY
            .iter()
            .filter_map(|key| Some((key.to_string(), args.get(*key)?.clone())))
            .collect();
        if session.is_empty() || kept.is_empty() {
            return;
        }
        let mut all = crate::util::lock(&self.refused);
        all.retain(|(s, r, _)| s != session || r != id);
        all.push_back((session.into(), id.into(), kept.into()));
        while all.len() > REFUSED {
            all.pop_front();
        }
    }

    /// A create as it is to be placed: one that amends a refused create goes where that one was to go,
    /// unless it says otherwise. Left out, the folder would be worked out afresh, and the diagram
    /// written to one nobody named.
    pub fn amending(&self, session: &str, args: &serde_json::Value) -> serde_json::Value {
        let mut placed = args.clone();
        let Some(amends) = args.get("amend").and_then(|id| id.as_str()) else {
            return placed;
        };
        let all = crate::util::lock(&self.refused);
        let held = all.iter().find(|(s, r, _)| s == session && r == amends);
        if let (Some((_, _, serde_json::Value::Object(held))), Some(map)) =
            (held, placed.as_object_mut())
        {
            for (key, value) in held {
                map.entry(key.clone()).or_insert_with(|| value.clone());
            }
        }
        placed
    }

    pub fn recent(&self, session: &str) -> Vec<Recent> {
        crate::util::lock(&self.inner)
            .iter()
            .find(|(s, _)| s == session)
            .map(|(_, r)| r.iter().cloned().collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn recent(id: &str) -> Recent {
        Recent {
            diagram_id: id.into(),
            title: format!("T {id}"),
            revision: "f:1".into(),
        }
    }

    #[test]
    fn a_session_sees_only_its_own_diagrams_most_recent_first() {
        let sessions = Sessions::default();
        sessions.note("a", recent("d1"));
        sessions.note("b", recent("d2"));
        sessions.note("a", recent("d3"));
        sessions.note("a", recent("d1"));
        let ids = |s: &str| {
            sessions
                .recent(s)
                .into_iter()
                .map(|r| r.diagram_id)
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("a"), ["d1", "d3"]);
        assert_eq!(ids("b"), ["d2"]);
        assert!(ids("c").is_empty());
        assert!(ids("").is_empty());
    }

    #[test]
    fn an_amended_create_goes_where_the_refused_one_was_to_go() {
        use serde_json::json;
        let sessions = Sessions::default();
        sessions.note_refused(
            "a",
            &json!({"requestId": "r1", "project": "B", "open": true, "nodes": []}),
        );
        let amend = json!({"requestId": "r2", "amend": "r1"});
        let placed = sessions.amending("a", &amend);
        assert_eq!(placed["project"], json!("B"));
        assert_eq!(placed["open"], json!(true));
        assert!(placed.get("nodes").is_none());
        // Refused again, what it was given goes on with it.
        sessions.note_refused("a", &placed);
        let again = json!({"requestId": "r3", "amend": "r2", "project": "A"});
        assert_eq!(sessions.amending("a", &again)["project"], json!("A"));
        assert_eq!(sessions.amending("a", &again)["open"], json!(true));
        assert_eq!(
            sessions.amending("b", &amend),
            amend,
            "another session's is not read"
        );
        for i in 0..(REFUSED + 5) {
            sessions.note_refused("a", &json!({"requestId": format!("x{i}"), "open": true}));
        }
        assert_eq!(sessions.amending("a", &amend), amend, "and it is bounded");
    }

    #[test]
    fn memory_is_bounded() {
        let sessions = Sessions::default();
        for i in 0..(SESSIONS + 10) {
            sessions.note(&format!("s{i}"), recent("d"));
        }
        for i in 0..(PER_SESSION + 3) {
            sessions.note("last", recent(&format!("d{i}")));
        }
        assert!(
            sessions.recent("s0").is_empty(),
            "the oldest session was dropped"
        );
        assert_eq!(sessions.recent("last").len(), PER_SESSION);
        sessions.note("", recent("x"));
        assert!(sessions.recent("").is_empty(), "no anonymous session");
    }
}
