//! `fruit-host`: the contract between Fruit.work's host (the console, or a
//! desktop shell) and an app's native editor bridge. `fruit-pdf-bridge` is the
//! first implementation.
//!
//! Apps depend on this crate by git tag (`contracts-v<semver>`) from
//! `fruitwork/fruit-core`, never on an unreleased commit. The JS side of the
//! same contract is `@fruit/app-sdk/host`, with the same names.
//!
//! The crate has no dependencies. Tool inputs and outputs cross it as JSON
//! text, so a bridge picks its own JSON library.

#![forbid(unsafe_code)]

use std::fmt;

/// The message protocol version, equal to `HOST_PROTOCOL` in `@fruit/app-sdk/host`.
pub const HOST_PROTOCOL: u32 = 1;

/// Light or dark, as the host is showing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Theme {
    Light,
    Dark,
}

/// Branding the host passes to the app so it renders as part of Fruit.work.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostBrand {
    pub product_name: String,
    /// The app's fruit colour, as a CSS colour.
    pub accent: String,
    pub theme: Theme,
}

/// What a bridge can do. The host hides any feature not listed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Capabilities {
    pub save: bool,
    pub automation: bool,
    pub find: bool,
    pub view_state: bool,
}

/// One tool call routed to the open document (the session executor).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AutomationCall {
    pub call_id: String,
    pub tool: String,
    /// The tool's input, as JSON text, already validated by core against the tool's schema.
    pub input_json: String,
}

/// The outcome of an [`AutomationCall`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AutomationResult {
    Ok { call_id: String, output_json: String },
    Err { call_id: String, error: String, message: String },
}

/// Events a bridge raises. The host reacts (title bar, unsaved-changes guard, …).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostEvent {
    Opened { document_id: String },
    Dirty(bool),
    Saved { document_id: String, version: u64 },
    Error(String),
}

/// A failure inside a bridge.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BridgeError {
    pub code: String,
    pub message: String,
}

impl BridgeError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }

    /// The error for a feature the bridge did not declare in [`Capabilities`].
    pub fn unsupported(feature: &str) -> Self {
        Self::new("unsupported", format!("this app does not support {feature}"))
    }
}

impl fmt::Display for BridgeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for BridgeError {}

/// The trait every app bridge implements.
///
/// Optional features have default bodies that return
/// [`BridgeError::unsupported`]. A bridge overrides the ones its
/// [`Capabilities`] declare.
pub trait HostBridge {
    /// What this bridge supports; read once when the host attaches.
    fn capabilities(&self) -> Capabilities;

    /// Open a document from its bytes. `document_id` is core's id for it.
    fn open_bytes(&mut self, document_id: &str, bytes: &[u8]) -> Result<(), BridgeError>;

    /// The current document's bytes, for core to store as a new version.
    fn save(&mut self) -> Result<Vec<u8>, BridgeError> {
        Err(BridgeError::unsupported("save"))
    }

    /// True when there are changes `save` has not taken.
    fn is_dirty(&self) -> bool;

    /// Run one tool call against the open document.
    fn automation(&mut self, call: AutomationCall) -> AutomationResult {
        AutomationResult::Err {
            call_id: call.call_id,
            error: "unsupported".into(),
            message: "this app does not run tools in the session".into(),
        }
    }

    /// Drain events raised since the last call.
    fn events(&mut self) -> Vec<HostEvent> {
        Vec::new()
    }

    /// Apply the host's branding.
    fn brand(&mut self, brand: HostBrand);

    /// Move the view to a target the app understands (a page, an anchor).
    fn navigate(&mut self, _target: &str) -> Result<(), BridgeError> {
        Err(BridgeError::unsupported("navigate"))
    }

    /// Find text, returning how many matches there are.
    fn find(&mut self, _query: &str) -> Result<u32, BridgeError> {
        Err(BridgeError::unsupported("find"))
    }

    /// The view state as JSON text, for restoring a session.
    fn view_state(&self) -> Result<String, BridgeError> {
        Err(BridgeError::unsupported("view_state"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Minimal {
        bytes: Vec<u8>,
        dirty: bool,
        brand: Option<HostBrand>,
    }

    impl HostBridge for Minimal {
        fn capabilities(&self) -> Capabilities {
            Capabilities { save: false, ..Capabilities::default() }
        }
        fn open_bytes(&mut self, _id: &str, bytes: &[u8]) -> Result<(), BridgeError> {
            self.bytes = bytes.to_vec();
            Ok(())
        }
        fn is_dirty(&self) -> bool {
            self.dirty
        }
        fn brand(&mut self, brand: HostBrand) {
            self.brand = Some(brand);
        }
    }

    #[test]
    fn defaults_refuse_undeclared_features() {
        let mut b = Minimal { bytes: vec![], dirty: false, brand: None };
        b.open_bytes("doc_1", b"%PDF").unwrap();
        assert_eq!(b.bytes, b"%PDF");
        assert_eq!(b.save().unwrap_err().code, "unsupported");
        assert_eq!(b.find("x").unwrap_err().code, "unsupported");
        match b.automation(AutomationCall { call_id: "c1".into(), tool: "t".into(), input_json: "{}".into() }) {
            AutomationResult::Err { call_id, error, .. } => {
                assert_eq!(call_id, "c1");
                assert_eq!(error, "unsupported");
            }
            AutomationResult::Ok { .. } => panic!("default automation must refuse"),
        }
        b.brand(HostBrand { product_name: "Fruit.work".into(), accent: "#e11d48".into(), theme: Theme::Dark });
        assert_eq!(b.brand.as_ref().map(|x| x.theme), Some(Theme::Dark));
        assert!(b.events().is_empty());
        assert_eq!(HOST_PROTOCOL, 1);
    }
}
