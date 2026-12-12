//! Quitting that did not start in the app. On macOS, Quit in the Dock's menu, logging out, shutting
//! down and an Apple event all reach the application as `terminate:`. Tao's delegate has no
//! `applicationShouldTerminate:`, so AppKit took the default answer, "now": the app was gone before
//! the quit conversation (`quit.rs`) could start. No recovery copy was written first and nothing was
//! asked about a file with unsaved changes, so edits newer than the last timed copy were lost.
//!
//! The delegate is given that method here. It answers "later", starts the same conversation the
//! menu's Quit starts, and tells AppKit how it ended: go, or the person chose to keep working (which
//! at a logout stops the logout, as any Mac application with unsaved work does). Exits the app asks
//! for itself (`AppHandle::exit`) never pass through `terminate:` and are not touched.
//!
//! What stands between a request and its answer is the small state below, which every platform
//! compiles and tests; only macOS ever moves it.

use std::sync::Mutex;

/// What AppKit is told when it asks whether the application may terminate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Answer {
    Now,
    Cancel,
    /// Not yet: the conversation is under way, and `Ending::Reply` follows.
    Later,
}

/// How the quit conversation's end reaches whoever asked for the quit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// Nobody outside asked: the conversation ends as it always has.
    Ours,
    /// It ended before AppKit had its answer: the answer itself says so.
    Answered,
    /// AppKit is waiting to hear: go (`true`) or stay.
    Reply(bool),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Phase {
    #[default]
    Idle,
    /// AppKit has asked and the conversation is being started. It may also end right here (no page
    /// to ask), before AppKit has been answered at all.
    Deciding(Option<bool>),
    /// AppKit was told "later".
    Waiting,
}

#[derive(Debug, Default)]
pub struct Hold {
    phase: Phase,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl Hold {
    pub const fn new() -> Self {
        Self { phase: Phase::Idle }
    }

    /// AppKit asks. `quitting`: the conversation already ended in "go". `busy`: a question is
    /// already in front of the person (a quit, or an update about to replace the app), or the app
    /// is being replaced right now; a second way out is refused rather than raced. `None`: start
    /// the conversation, then ask `decided`.
    pub fn asked(&mut self, quitting: bool, busy: bool) -> Option<Answer> {
        if quitting {
            return Some(Answer::Now);
        }
        if busy || self.phase != Phase::Idle {
            return Some(Answer::Cancel);
        }
        self.phase = Phase::Deciding(None);
        None
    }

    /// The conversation has been started: what AppKit is told.
    pub fn decided(&mut self) -> Answer {
        match self.phase {
            Phase::Deciding(Some(go)) => {
                self.phase = Phase::Idle;
                if go {
                    Answer::Now
                } else {
                    Answer::Cancel
                }
            }
            Phase::Deciding(None) => {
                self.phase = Phase::Waiting;
                Answer::Later
            }
            // Not asked: nothing is held.
            Phase::Idle | Phase::Waiting => Answer::Cancel,
        }
    }

    /// The conversation ended: `go`, or the person chose to keep working.
    pub fn ended(&mut self, go: bool) -> Ending {
        match self.phase {
            Phase::Idle => Ending::Ours,
            Phase::Deciding(_) => {
                self.phase = Phase::Deciding(Some(go));
                Ending::Answered
            }
            Phase::Waiting => {
                self.phase = Phase::Idle;
                Ending::Reply(go)
            }
        }
    }
}

static HOLD: Mutex<Hold> = Mutex::new(Hold::new());

/// The quit conversation ended. True when a terminate request was waiting on it and takes it from
/// here; false when the conversation was the app's own and ends the way it always has.
pub fn ended(app: &tauri::AppHandle, go: bool) -> bool {
    let ending = crate::util::lock(&HOLD).ended(go);
    match ending {
        Ending::Ours => false,
        Ending::Answered => true,
        Ending::Reply(go) => {
            reply(app, go);
            true
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn reply(_app: &tauri::AppHandle, _go: bool) {}

#[cfg(target_os = "macos")]
pub use native::install;
#[cfg(target_os = "macos")]
use native::reply;

#[cfg(target_os = "macos")]
mod native {
    use super::{Answer, HOLD};
    use crate::state::AppState;
    use crate::util::lock;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{msg_send, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// Gives the application's delegate its `applicationShouldTerminate:`. Called once the delegate
    /// exists, on the main thread. A delegate that already has one (a later Tao) keeps its own.
    pub fn install(app: &AppHandle) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let ns_app = NSApplication::sharedApplication(mtm);
        // SAFETY: `delegate` returns an object or nil; it is only asked for its class.
        let delegate: *const AnyObject = unsafe { msg_send![&*ns_app, delegate] };
        // SAFETY: a non-null delegate is a live object, kept alive by Tao for the whole run.
        let Some(delegate) = (unsafe { delegate.as_ref() }) else {
            return;
        };
        if APP.set(app.clone()).is_err() {
            return;
        }
        let method: extern "C-unwind" fn(
            &AnyObject,
            Sel,
            *mut AnyObject,
        ) -> NSApplicationTerminateReply = should_terminate;
        // SAFETY: the method's real signature is restored by the runtime from the type string
        // below: it returns an `NSUInteger` and takes `self`, `_cmd` and one object.
        let imp: Imp = unsafe { std::mem::transmute(method) };
        let class = std::ptr::from_ref(delegate.class()).cast_mut();
        // SAFETY: the class is the delegate's own, the selector and its encoding are AppKit's for
        // this method, and the function matches them. Nothing is replaced: adding fails when the
        // class already has the method. AppKit looks the method up each time it is about to
        // terminate, so one added after the delegate was set is still found.
        unsafe {
            objc2::ffi::class_addMethod(
                class,
                sel!(applicationShouldTerminate:),
                imp,
                c"Q@:@".as_ptr(),
            );
        }
    }

    extern "C-unwind" fn should_terminate(
        _this: &AnyObject,
        _cmd: Sel,
        _sender: *mut AnyObject,
    ) -> NSApplicationTerminateReply {
        match APP.get().map(answer) {
            Some(Answer::Cancel) => NSApplicationTerminateReply::TerminateCancel,
            Some(Answer::Later) => NSApplicationTerminateReply::TerminateLater,
            Some(Answer::Now) | None => NSApplicationTerminateReply::TerminateNow,
        }
    }

    fn answer(app: &AppHandle) -> Answer {
        let Some(state) = app.try_state::<AppState>() else {
            return Answer::Now;
        };
        let (quitting, talking) = {
            let quit = lock(&state.quit);
            (quit.is_quitting(), quit.in_conversation())
        };
        // Half-replaced by an update, the app must not stop: what `on_run_event` refuses an exit for.
        let installing = app
            .try_state::<crate::updater::Updater>()
            .is_some_and(|updater| crate::updater::defers_exit(updater.installing(), None));
        if let Some(answer) = lock(&HOLD).asked(quitting, talking || installing) {
            return answer;
        }
        crate::quit::request_quit(app);
        lock(&HOLD).decided()
    }

    /// Tells AppKit how the conversation it is waiting on ended. On the main thread, where AppKit
    /// is running its loop for exactly this.
    pub fn reply(app: &AppHandle, go: bool) {
        let told = app.run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(go);
            }
        });
        // The loop is gone, so nothing is waiting: leave the way the conversation always has.
        if told.is_err() && go {
            app.exit(0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_terminate_request_waits_for_the_conversation_and_hears_how_it_ended() {
        let mut hold = Hold::new();
        assert_eq!(hold.asked(false, false), None);
        // The page was asked and has not answered yet.
        assert_eq!(hold.decided(), Answer::Later);
        // "Save", or nothing to save: go.
        assert_eq!(hold.ended(true), Ending::Reply(true));
        assert_eq!(hold.ended(true), Ending::Ours);

        // The person chose to keep working: the Dock's Quit, or the logout, is called off.
        assert_eq!(hold.asked(false, false), None);
        assert_eq!(hold.decided(), Answer::Later);
        assert_eq!(hold.ended(false), Ending::Reply(false));
        // And the next request is asked afresh.
        assert_eq!(hold.asked(false, false), None);
    }

    #[test]
    fn a_conversation_that_ends_while_it_is_being_started_is_the_answer_itself() {
        // No page to ask (the window never loaded): the quit machine says go at once, from inside
        // the request. Replying to AppKit before it has its answer is not allowed.
        let mut hold = Hold::new();
        assert_eq!(hold.asked(false, false), None);
        assert_eq!(hold.ended(true), Ending::Answered);
        assert_eq!(hold.decided(), Answer::Now);
        assert_eq!(hold.ended(true), Ending::Ours);

        let mut hold = Hold::new();
        assert_eq!(hold.asked(false, false), None);
        assert_eq!(hold.ended(false), Ending::Answered);
        assert_eq!(hold.decided(), Answer::Cancel);
    }

    #[test]
    fn the_apps_own_quit_is_left_alone() {
        // Quit from the menu, the tray or the window: nobody outside is waiting.
        let mut hold = Hold::new();
        assert_eq!(hold.ended(true), Ending::Ours);
        assert_eq!(hold.ended(false), Ending::Ours);
        // A terminate request that arrives once the conversation has said go is let through.
        assert_eq!(hold.asked(true, false), Some(Answer::Now));
    }

    #[test]
    fn a_second_way_out_is_refused_while_a_question_is_open() {
        // The menu's Quit is asking about unsaved changes, or an update is about to replace the
        // app: the Dock's Quit does not start a second conversation, or cut the first short.
        let mut hold = Hold::new();
        assert_eq!(hold.asked(false, true), Some(Answer::Cancel));
        assert_eq!(hold.ended(true), Ending::Ours);
        // Nor does a second request while the first is being waited on.
        assert_eq!(hold.asked(false, false), None);
        assert_eq!(hold.decided(), Answer::Later);
        assert_eq!(hold.asked(false, false), Some(Answer::Cancel));
        assert_eq!(hold.ended(true), Ending::Reply(true));
    }
}
