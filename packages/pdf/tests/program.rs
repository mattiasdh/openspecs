// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The program on the three Word files of `examples/word_pdf`.

use std::ffi::OsStr;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const FILES: [&str; 3] = ["neutral", "bureau-a", "atelier-b"];

fn example(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("examples/word_pdf")
        .join(format!("{name}.docx"))
}

fn program(args: &[&OsStr]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openspecs-pdf"))
        .args(args)
        .output()
        .unwrap()
}

fn stderr(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).into_owned()
}

#[test]
fn makes_a_pdf_of_each_example_and_says_what_made_it() {
    let out = tempfile::tempdir().unwrap();
    for name in FILES {
        let (docx, pdf) = (example(name), out.path().join(format!("{name}.pdf")));
        let done = program(&[
            docx.as_ref(),
            pdf.as_ref(),
            "--with".as_ref(),
            "builtin".as_ref(),
        ]);
        let said = stderr(&done);
        assert!(done.status.success(), "{name}: {said}");
        assert!(said.contains("made by the built-in converter"), "{said}");
        assert!(fs::read(&pdf).unwrap().starts_with(b"%PDF"), "{name}");
        if name == "neutral" {
            // its fonts are in the file
            assert!(!said.contains("missing font"), "{said}");
        }
    }
}

/// Without a PDF name it goes beside the Word file; without `--with`, Word makes it where there is
/// one.
#[test]
fn without_a_name_or_a_maker() {
    let out = tempfile::tempdir().unwrap();
    let docx = out.path().join("copy.docx");
    fs::copy(example("neutral"), &docx).unwrap();
    let done = program(&[docx.as_ref()]);
    let said = stderr(&done);
    // on Windows and macOS a Word may be there, and is then used
    if cfg!(not(any(windows, target_os = "macos"))) {
        assert!(done.status.success(), "{said}");
        assert!(said.contains("made by the built-in converter"), "{said}");
    }
    if done.status.success() {
        let pdf = fs::read(out.path().join("copy.pdf")).unwrap();
        assert!(pdf.starts_with(b"%PDF"), "{said}");
    }
}

/// A run in `folder`, for names as a user types them.
fn program_in(folder: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openspecs-pdf"))
        .current_dir(folder)
        .args(args)
        .args(["--with", "builtin"])
        .output()
        .unwrap()
}

fn names(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_word_file_is_never_written_over() {
    let out = tempfile::tempdir().unwrap();
    let word = fs::read(example("neutral")).unwrap();
    for name in ["a.docx", "b.docx", "c.pdf"] {
        fs::write(out.path().join(name), &word).unwrap();
    }
    for (args, message) in [
        (vec!["a.docx", "./a.docx"], "overwrite"),
        (vec!["a.docx", "b.docx"], ".pdf"),
        (vec!["a.docx", "new"], ".pdf"),
        (vec!["c.pdf", "./c.pdf"], "overwrite"),
        (vec!["c.pdf"], "overwrite"),
    ] {
        let done = program_in(out.path(), &args);
        let said = stderr(&done);
        assert_eq!(done.status.code(), Some(1), "{args:?}: {said}");
        assert!(said.contains(message), "{args:?}: {said}");
        for name in ["a.docx", "b.docx", "c.pdf"] {
            assert!(fs::read(out.path().join(name)).unwrap() == word, "{args:?}");
        }
    }
    assert_eq!(names(out.path()), ["a.docx", "b.docx", "c.pdf"]);
    let done = program_in(out.path(), &["a.docx", "A.PDF"]);
    assert!(done.status.success(), "{}", stderr(&done));
}

/// The new PDF is written beside the earlier one and then takes its name: the earlier file is
/// never opened for writing, as another name for it shows.
#[test]
fn an_earlier_pdf_is_replaced_in_one_step() {
    let out = tempfile::tempdir().unwrap();
    fs::copy(example("neutral"), out.path().join("a.docx")).unwrap();
    fs::write(out.path().join("a.pdf"), "earlier").unwrap();
    fs::hard_link(out.path().join("a.pdf"), out.path().join("kept")).unwrap();
    let done = program_in(out.path(), &["a.docx"]);
    assert!(done.status.success(), "{}", stderr(&done));
    assert!(
        fs::read(out.path().join("a.pdf"))
            .unwrap()
            .starts_with(b"%PDF")
    );
    assert_eq!(fs::read(out.path().join("kept")).unwrap(), b"earlier");
    assert_eq!(names(out.path()), ["a.docx", "a.pdf", "kept"]);
}

#[test]
fn a_pdf_that_cannot_be_written_leaves_nothing_behind() {
    let out = tempfile::tempdir().unwrap();
    fs::copy(example("neutral"), out.path().join("a.docx")).unwrap();
    fs::create_dir(out.path().join("a.pdf")).unwrap();
    let done = program_in(out.path(), &["a.docx"]);
    assert_eq!(done.status.code(), Some(1), "{}", stderr(&done));
    assert_eq!(names(out.path()), ["a.docx", "a.pdf"]);
}

#[test]
fn a_missing_font_is_named() {
    let out = tempfile::tempdir().unwrap();
    let docx = out.path().join("a.docx");
    fs::write(&docx, in_nowhere_sans()).unwrap();
    let done = program(&[docx.as_ref(), "--with".as_ref(), "builtin".as_ref()]);
    let said = stderr(&done);
    assert!(done.status.success(), "{said}");
    assert!(said.contains("missing font: Nowhere Sans"), "{said}");
}

/// The neutral file in a font no computer has, without the fonts it embeds.
fn in_nowhere_sans() -> Vec<u8> {
    let bytes = fs::read(example("neutral")).unwrap();
    let mut old = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut new = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..old.len() {
        let mut part = old.by_index(i).unwrap();
        let name = part.name().unwrap().into_owned();
        if name.starts_with("word/fonts/") {
            continue;
        }
        let mut data = Vec::new();
        part.read_to_end(&mut data).unwrap();
        if name == "word/styles.xml" || name == "word/fontTable.xml" {
            let text = String::from_utf8(data).unwrap();
            data = text.replace("\"Inter\"", "\"Nowhere Sans\"").into_bytes();
        }
        new.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut new, &data).unwrap();
    }
    new.finish().unwrap().into_inner()
}

#[test]
fn failures_end_with_status_1_and_leave_no_pdf() {
    let out = tempfile::tempdir().unwrap();
    let broken = out.path().join("broken.docx");
    fs::write(&broken, "no zip").unwrap();
    let gone = out.path().join("gone.docx");
    let pdf = out.path().join("broken.pdf");
    let builtin: [&OsStr; 2] = ["--with".as_ref(), "builtin".as_ref()];
    for (args, message) in [
        (
            vec![broken.as_ref(), builtin[0], builtin[1]],
            "the built-in converter made no PDF",
        ),
        (vec![gone.as_ref()], "gone.docx"),
        (vec![], "usage:"),
        (vec![broken.as_ref(), "--with".as_ref()], "--with takes"),
        (vec![broken.as_ref(), "--fast".as_ref()], "unknown option"),
        (vec![broken.as_ref(), broken.as_ref()], "overwrite"),
    ] {
        let done = program(&args);
        let said = stderr(&done);
        assert_eq!(done.status.code(), Some(1), "{said}");
        assert!(said.contains(message), "{message}: {said}");
        assert!(!pdf.exists());
    }
}

/// Where there is no Word, asking for it is an error, not a quiet use of the other converter.
#[cfg(not(any(windows, target_os = "macos")))]
#[test]
fn asking_for_a_word_that_is_not_there_fails() {
    let out = tempfile::tempdir().unwrap();
    let (docx, pdf) = (example("neutral"), out.path().join("a.pdf"));
    let done = program(&[
        docx.as_ref(),
        pdf.as_ref(),
        "--with".as_ref(),
        "word".as_ref(),
    ]);
    assert_eq!(done.status.code(), Some(1));
    assert!(stderr(&done).contains("Word is not installed"));
    assert!(!pdf.exists());
}
