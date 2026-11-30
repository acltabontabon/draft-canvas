//! Custom relays' tokens and the organization's collaboration policy (`relay.rs`). Nothing here
//! connects anywhere: the page opens its own sockets, and only to relays its policy gate allows.

use crate::errors::AppError;
use crate::relay::{self, PolicyRead};

/// The access token kept for exactly `endpoint` (a canonical relay endpoint), if any.
#[tauri::command]
pub async fn relay_secret_get(endpoint: String) -> Result<Option<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || relay::secret_get(&endpoint))
        .await
        .map_err(|_| AppError::new(crate::errors::ErrorKind::Io, "The keychain didn't answer."))?
}

#[tauri::command]
pub async fn relay_secret_set(endpoint: String, token: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || relay::secret_set(&endpoint, &token))
        .await
        .map_err(|_| AppError::new(crate::errors::ErrorKind::Io, "The keychain didn't answer."))?
}

#[tauri::command]
pub async fn relay_secret_delete(endpoint: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || relay::secret_delete(&endpoint))
        .await
        .map_err(|_| AppError::new(crate::errors::ErrorKind::Io, "The keychain didn't answer."))?
}

/// The policy as configured now, and whether tokens can be kept here at all.
#[tauri::command]
pub async fn relay_policy_read() -> Result<RelayState, AppError> {
    tauri::async_runtime::spawn_blocking(|| RelayState {
        policy: relay::read_policy(),
        secrets: relay::secrets_supported(),
    })
    .await
    .map_err(|_| AppError::new(crate::errors::ErrorKind::Io, "The policy couldn't be read."))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "RelayShellState")]
pub struct RelayState {
    pub policy: PolicyRead,
    /// Whether this platform has a keychain tokens can be kept in.
    pub secrets: bool,
}
