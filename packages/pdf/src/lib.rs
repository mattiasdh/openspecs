// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The PDF of a Word file, made by Microsoft Word where it can be asked, else by a converter inside
//! the program.
//!
//! ```no_run
//! use openspecs_pdf::{Builtin, PdfBy, Word, choose, to_pdf, work_root};
//! use openspecs_pdf::Converter;
//!
//! let docx = std::fs::read("specification.docx")?;
//! let word = Word::default();
//! let pdf = match choose(word.state()) {
//!     PdfBy::Word => to_pdf(&word, &docx, &work_root())?,
//!     PdfBy::Builtin => to_pdf(&Builtin, &docx, &std::env::temp_dir())?,
//! };
//! std::fs::write("specification.pdf", pdf.bytes)?;
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

mod builtin_pdf;
mod error;
mod word_pdf;

pub use builtin_pdf::{Builtin, choose};
pub use error::Error;
pub use word_pdf::{Converter, MissingFont, Pdf, PdfBy, Word, WordState, to_pdf, work_root};
