// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! `openspecs-pdf`: the PDF of a Word file.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use openspecs_pdf::{Builtin, Converter, Error, PdfBy, Word, choose, to_pdf, work_root};

const USAGE: &str = "usage: openspecs-pdf in.docx [out.pdf] [--with word|builtin]";

struct Args {
    docx: PathBuf,
    pdf: PathBuf,
    with: Option<PdfBy>,
}

/// `None` for `--help`.
fn args(given: impl Iterator<Item = OsString>) -> Result<Option<Args>, String> {
    let mut given = given;
    let mut files = Vec::new();
    let mut with = None;
    while let Some(arg) = given.next() {
        match arg.to_str() {
            Some("-h" | "--help") => return Ok(None),
            Some("--with") => {
                let by = given.next();
                with = match by.as_ref().and_then(|b| b.to_str()) {
                    Some("word") => Some(PdfBy::Word),
                    Some("builtin") => Some(PdfBy::Builtin),
                    _ => return Err(format!("--with takes word or builtin\n{USAGE}")),
                };
            }
            Some(option) if option.starts_with('-') => {
                return Err(format!("unknown option {option}\n{USAGE}"));
            }
            _ => files.push(PathBuf::from(arg)),
        }
    }
    let mut files = files.into_iter();
    let (Some(docx), pdf, None) = (files.next(), files.next(), files.next()) else {
        return Err(USAGE.into());
    };
    let pdf = pdf.unwrap_or_else(|| docx.with_extension("pdf"));
    let same = pdf == docx
        || matches!((fs::canonicalize(&pdf), fs::canonicalize(&docx)), (Ok(a), Ok(b)) if a == b);
    if same {
        return Err("the PDF would overwrite the Word file".into());
    }
    if !pdf
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        // as when a shell pattern gives two Word files
        return Err(format!("{}: the PDF needs the name *.pdf", pdf.display()));
    }
    Ok(Some(Args { docx, pdf, with }))
}

/// What the user reads when there is no PDF. `with`: the maker asked for.
fn why(error: &Error, with: Option<PdfBy>) -> String {
    match (error, with) {
        (Error::WordRefused, None) => {
            format!("{error}: allow it in the system settings, or use --with builtin")
        }
        _ => error.to_string(),
    }
}

/// Writes beside `path` and then takes its name: a failed write leaves the earlier file.
fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let name = format!(".openspecs-pdf-{}.tmp", uuid::Uuid::new_v4().simple());
    let beside = path.with_file_name(name);
    let done = fs::write(&beside, bytes).and_then(|()| fs::rename(&beside, path));
    if done.is_err() {
        let _ = fs::remove_file(&beside);
    }
    done
}

fn make(args: Args) -> Result<(), String> {
    let docx = fs::read(&args.docx).map_err(|e| format!("{}: {e}", args.docx.display()))?;
    let word = Word::default();
    let by = args.with.unwrap_or_else(|| choose(word.state()));
    let made = match by {
        PdfBy::Word => to_pdf(&word, &docx, &work_root()),
        PdfBy::Builtin => to_pdf(&Builtin, &docx, &std::env::temp_dir()),
    };
    if word.take_changed() {
        eprintln!("warning: a Word may still be open that no longer asks to save: close it");
    }
    let pdf = made.map_err(|e| why(&e, args.with))?;
    write_whole(&args.pdf, &pdf.bytes).map_err(|e| format!("{}: {e}", args.pdf.display()))?;
    let maker = match by {
        PdfBy::Word => "Microsoft Word",
        PdfBy::Builtin => "the built-in converter",
    };
    eprintln!("{}: made by {maker}", args.pdf.display());
    for font in pdf.missing_fonts {
        let bold = if font.bold { " bold" } else { "" };
        let italic = if font.italic { " italic" } else { "" };
        let replaces = font.replaces.map(|r| format!(" (in place of {r})"));
        eprintln!(
            "missing font: {}{bold}{italic}{}",
            font.name,
            replaces.unwrap_or_default()
        );
    }
    Ok(())
}

fn main() -> ExitCode {
    let done = match args(std::env::args_os().skip(1)) {
        Ok(Some(args)) => make(args),
        Ok(None) => {
            println!("{USAGE}");
            Ok(())
        }
        Err(why) => Err(why),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("openspecs-pdf: {why}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refused_word_says_what_to_do_when_no_maker_was_asked_for() {
        let said = why(&Error::WordRefused, None);
        assert!(said.ends_with(": allow it in the system settings, or use --with builtin"));
        let asked = why(&Error::WordRefused, Some(PdfBy::Word));
        assert_eq!(asked, Error::WordRefused.to_string());
        let other = Error::WordAbsent;
        assert_eq!(why(&other, None), other.to_string());
    }
}
