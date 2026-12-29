// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Why there is no PDF.

/// Every error of a conversion. With the feature `serde` it serialises with a `kind` tag and
/// fields in camelCase, e.g. `{"kind":"WordTimeout","leftOpen":true}`.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize),
    serde(tag = "kind", rename_all_fields = "camelCase")
)]
pub enum Error {
    /// The file or folder `rel` does not exist.
    NotFound { rel: String },
    /// The system refused access to `rel` (permission denied, read-only file system).
    Denied { rel: String },
    /// Microsoft Word is not on this computer: no PDF.
    WordAbsent,
    /// The Mac does not let this program control Word.
    WordRefused,
    /// Word did not finish the PDF in time. `left_open`: it may still run, out of sight.
    WordTimeout { left_open: bool },
    /// Word gave no PDF, for the reason in `message` (its own words).
    WordFailed { message: String },
    /// The built-in converter did not finish the PDF in time.
    BuiltinTimeout,
    /// The built-in converter made no PDF, for the reason in `message`.
    BuiltinFailed { message: String },
    /// Any other I/O failure.
    Io { message: String },
}

impl Error {
    /// Maps an I/O error on `rel`: a missing path becomes `NotFound`, a refusal (permission
    /// denied, read-only file system) `Denied`, anything else `Io`. Typed from the error kind,
    /// never from the OS message (os error 5 is "access denied" on Windows but EIO on Unix).
    pub(crate) fn from_io(err: &std::io::Error, rel: &str) -> Self {
        use std::io::ErrorKind;
        let rel = rel.to_string();
        match err.kind() {
            ErrorKind::NotFound => Error::NotFound { rel },
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Error::Denied { rel },
            _ => Error::Io {
                message: format!("{rel}: {err}"),
            },
        }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::NotFound { rel } => write!(f, "not found: {rel}"),
            Error::Denied { rel } => write!(f, "access denied: {rel}"),
            Error::WordAbsent => write!(f, "Word is not installed"),
            Error::WordRefused => write!(f, "the system refuses control of Word"),
            Error::WordTimeout { left_open: true } => {
                write!(f, "Word did not answer in time and may still be open")
            }
            Error::WordTimeout { left_open: false } => write!(f, "Word did not answer in time"),
            Error::WordFailed { message } => write!(f, "Word made no PDF: {message}"),
            Error::BuiltinTimeout => write!(f, "the built-in converter took too long"),
            Error::BuiltinFailed { message } => {
                write!(f, "the built-in converter made no PDF: {message}")
            }
            Error::Io { message } => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for Error {}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "serde")]
    #[test]
    fn serializes_with_kind_tag_and_camel_case_fields() {
        let e = Error::WordTimeout { left_open: true };
        assert_eq!(
            serde_json::to_string(&e).unwrap(),
            r#"{"kind":"WordTimeout","leftOpen":true}"#
        );
        assert_eq!(
            serde_json::to_string(&Error::WordAbsent).unwrap(),
            r#"{"kind":"WordAbsent"}"#
        );
    }

    #[test]
    fn io_errors_are_typed_by_kind_not_message() {
        use std::io::{Error as IoError, ErrorKind};
        let denied = IoError::from(ErrorKind::PermissionDenied);
        assert_eq!(
            Error::from_io(&denied, "a.md"),
            Error::Denied { rel: "a.md".into() }
        );
        let ro = IoError::from(ErrorKind::ReadOnlyFilesystem);
        assert_eq!(
            Error::from_io(&ro, "a.md"),
            Error::Denied { rel: "a.md".into() }
        );
        // EIO is os error 5 on Unix (a dropped share): a plain Io, never Denied.
        #[cfg(unix)]
        assert!(matches!(
            Error::from_io(&IoError::from_raw_os_error(5), "a.md"),
            Error::Io { .. }
        ));
        assert_eq!(
            Error::from_io(&IoError::from(ErrorKind::NotFound), "a.md"),
            Error::NotFound { rel: "a.md".into() }
        );
    }
}
