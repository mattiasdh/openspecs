// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The PDF of an exported Word file without Word, by the library `docxide-pdf` inside this
//! program.
//!
//! Line and page breaks can differ from Word's. Fonts come from the file itself, then from this
//! computer (on a Mac also those Word brings along). Left alone the library takes an installed font
//! before the one in the file, as Word does; then another version of Inter would change the pages
//! of the neutral template. Nothing goes over the network, and the list of fonts is not kept on
//! disk.
//!
//! The library also names the fonts of empty lines and spaces, which templates are often full of. When
//! it misses any, a second conversion with those set in a font of no name tells them apart.
//!
//! The library reads a file it did not make, so it works on a thread of its own: a panic there, or
//! no end, becomes an error. Two things would still take the whole program down: memory that runs
//! out, and a stack that overflows (hence `STACK`).

use std::fs;
use std::io::{Cursor, Read, Write};
use std::ops::Range;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use docxide_pdf::{Conversion, ConvertOptions};
use roxmltree::{Document, Node};
use zip::write::SimpleFileOptions;

use crate::error::Error;
use crate::word_pdf::{Converter, MissingFont, PdfBy, WordState};

#[cfg(not(panic = "unwind"))]
compile_error!("a panic in the PDF converter must not end the program: keep `panic = \"unwind\"`");

/// Stack of the converter's thread: parts nested deep take more than a thread normally has.
const STACK: usize = 64 << 20;

/// What makes the PDF: Word where it can be asked.
pub fn choose(word: WordState) -> PdfBy {
    match word {
        WordState::Ready => PdfBy::Word,
        WordState::Absent | WordState::Refused => PdfBy::Builtin,
    }
}

/// The converter inside this program.
pub struct Builtin;

impl Converter for Builtin {
    /// It is always there.
    fn state(&self) -> WordState {
        WordState::Ready
    }

    fn limit(&self) -> Duration {
        Duration::from_secs(120)
    }

    fn convert(&self, docx: &Path, pdf: &Path, limit: Duration) -> Result<Vec<MissingFont>, Error> {
        let start = Instant::now();
        let source = fs::read(docx).map_err(failed)?;
        let made = guarded(limit, move || pdf_of(&source))?;
        fs::write(pdf, made.pdf).map_err(failed)?;
        let mut missing = made.missing_fonts;
        if !missing.is_empty() {
            // the PDF is there: whatever goes wrong now, or takes too long, all are named
            let left = limit.saturating_sub(start.elapsed());
            let source = fs::read(docx).map_err(failed)?;
            let probe = guarded(left, move || pdf_of(&with_blanks_unnamed(&source)));
            if let Ok(probe) = probe {
                missing.retain(|font| probe.missing_fonts.contains(font));
            }
        }
        let font = |f: docxide_pdf::MissingFont| MissingFont {
            name: f.name,
            bold: f.bold,
            italic: f.italic,
            replaces: f.replaces,
        };
        Ok(missing.into_iter().map(font).collect())
    }

    fn no_pdf(&self, message: &str) -> Error {
        failed(message)
    }
}

fn pdf_of(docx: &[u8]) -> Result<Conversion, Error> {
    // `font_cache`: a list of this computer's fonts, in a folder of the library's own
    let options = ConvertOptions::new().font_cache(false);
    if keeps_used_characters_only(docx) {
        let docx = without_embedded_fonts(docx);
        return docxide_pdf::convert(&docx, &options).map_err(failed);
    }
    let options = embedded_fonts(docx)
        .into_iter()
        .fold(options, ConvertOptions::font);
    docxide_pdf::convert(docx, &options).map_err(failed)
}

fn failed(why: impl ToString) -> Error {
    Error::BuiltinFailed {
        message: why.to_string(),
    }
}

const WML: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const FONT_TABLE: &str = "word/fontTable.xml";
/// Largest part of a Word file that is read here: no font in one comes near it.
const PART_LIMIT: u64 = 64 << 20;

type Docx<'a> = zip::ZipArchive<Cursor<&'a [u8]>>;

/// The bytes of a part; empty when it is absent, damaged or larger than `PART_LIMIT`.
fn part(zip: &mut Docx, name: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    let read = zip
        .by_name(name)
        .map(|f| f.take(PART_LIMIT + 1).read_to_end(&mut bytes));
    match read {
        Ok(Ok(size)) if size as u64 <= PART_LIMIT => bytes,
        _ => Vec::new(),
    }
}

/// Whether Word kept only the characters the template used of the fonts it embedded. The text of
/// the project needs others, and would change font inside a word.
fn keeps_used_characters_only(docx: &[u8]) -> bool {
    let Ok(mut zip) = Docx::new(Cursor::new(docx)) else {
        return false;
    };
    let settings = String::from_utf8_lossy(&part(&mut zip, "word/settings.xml")).into_owned();
    Document::parse(&settings).is_ok_and(|xml| {
        let mut nodes = xml.root_element().children();
        let set = nodes.find(|n| n.has_tag_name((WML, "saveSubsetFonts")));
        set.is_some_and(|n| !matches!(n.attribute((WML, "val")), Some("0" | "false" | "off")))
    })
}

/// The fonts in a Word file. A file that cannot be read has none; the converter says what is wrong
/// with it.
fn embedded_fonts(docx: &[u8]) -> Vec<Vec<u8>> {
    let Ok(mut zip) = Docx::new(Cursor::new(docx)) else {
        return Vec::new();
    };
    let names: Vec<String> = zip
        .file_names()
        .filter_map(|name| Some(name.ok()?.into_owned()))
        .filter(|name| name.starts_with("word/fonts/"))
        .collect();
    // w:fontKey="{78F70676-983C-71FC-3006-EC18C443CC65}"
    let table = part(&mut zip, FONT_TABLE);
    let keys: Vec<u128> = String::from_utf8_lossy(&table)
        .split("fontKey=\"{")
        .skip(1)
        .filter_map(|rest| u128::from_str_radix(&rest.get(..36)?.replace('-', ""), 16).ok())
        .collect();
    let font = |name: &String| {
        let hidden = part(&mut zip, name);
        let key = keys.iter().find(|key| reveals(&hidden, **key))?;
        Some(revealed(hidden, *key))
    };
    names.iter().filter_map(font).collect()
}

/// The first 32 bytes of an embedded font are mixed with its key, last byte first (ECMA-376
/// part 4). Whether `key` gives the start of a font file; else it is that of another font.
fn reveals(hidden: &[u8], key: u128) -> bool {
    let known = [b"\0\x01\0\0", b"OTTO", b"true", b"ttcf"];
    let start = hidden.iter().zip(key.to_le_bytes()).map(|(b, k)| b ^ k);
    known.iter().any(|k| start.clone().take(4).eq(**k))
}

fn revealed(mut font: Vec<u8>, key: u128) -> Vec<u8> {
    let key = key.to_le_bytes();
    for (byte, key) in font.iter_mut().take(32).zip(key.iter().cycle()) {
        *byte ^= key;
    }
    font
}

/// A piece of a text, and what comes in its place.
type Edit = (Range<usize>, String);

/// `text` with `edits`, which do not overlap.
fn edited(text: &str, mut edits: Vec<Edit>) -> String {
    edits.sort_by_key(|(at, _)| at.start);
    let (mut new, mut done) = (String::with_capacity(text.len()), 0);
    for (at, with) in edits {
        new.push_str(&text[done..at.start]);
        new.push_str(&with);
        done = at.end;
    }
    new + &text[done..]
}

/// `docx` with other texts for the XML parts `change` gives one for; `None` when it cannot be read.
fn with_parts(docx: &[u8], change: impl Fn(&str, &str) -> Option<String>) -> Option<Vec<u8>> {
    let mut old = Docx::new(Cursor::new(docx)).ok()?;
    let mut new = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..old.len() {
        let name = old.by_index_raw(i).ok()?.name().ok()?.into_owned();
        let xml = name.starts_with("word/") && name.ends_with(".xml");
        let text = xml.then(|| String::from_utf8(part(&mut old, &name)).ok());
        match text.flatten().and_then(|text| change(&name, &text)) {
            Some(text) => {
                new.start_file(name, SimpleFileOptions::default()).ok()?;
                new.write_all(text.as_bytes()).ok()?;
            }
            None => new.raw_copy_file(old.by_index_raw(i).ok()?).ok()?,
        }
    }
    Some(new.finish().ok()?.into_inner())
}

/// `docx` as if its fonts were not in it: one that is installed is used, another one is missing.
fn without_embedded_fonts(docx: &[u8]) -> Vec<u8> {
    let change = |name: &str, text: &str| {
        if name != FONT_TABLE {
            return None;
        }
        let xml = Document::parse(text).ok()?;
        let embeds = xml.descendants().filter(|n| {
            let tag = n.tag_name();
            tag.namespace() == Some(WML) && tag.name().starts_with("embed")
        });
        let edits = embeds.map(|n| (n.range(), String::new())).collect();
        Some(edited(text, edits))
    };
    with_parts(docx, change).unwrap_or_else(|| docx.to_vec())
}

/// `docx` with every text no one can see, and the end of a paragraph without visible text, in a
/// font that names none of its own. Only for the list of missing fonts: the look is lost.
fn with_blanks_unnamed(docx: &[u8]) -> Vec<u8> {
    let texts = ["document", "header", "footer", "footnotes", "endnotes"];
    let change = |name: &str, text: &str| {
        let file = name.strip_prefix("word/")?;
        texts.iter().find(|t| file.starts_with(**t))?;
        blanks_unnamed(text)
    };
    with_parts(docx, change).unwrap_or_else(|| docx.to_vec())
}

fn blanks_unnamed(text: &str) -> Option<String> {
    let format = format!(
        r#"<w:rPr xmlns:w="{WML}"><w:rFonts w:ascii="{0}" w:hAnsi="{0}" w:eastAsia="{0}" w:cs="{0}"/></w:rPr>"#,
        "openspecs blank"
    );
    let xml = Document::parse(text).ok()?;
    let child = |n: Node, name: &str| {
        n.children()
            .find(|c| c.has_tag_name((WML, name)))
            .map(|c| c.range())
    };
    let first = |n: Node| n.first_child().map(|c| c.range().start);
    let mut edits: Vec<Edit> = Vec::new();
    for n in xml.descendants() {
        if n.has_tag_name((WML, "r")) && is_blank(n) {
            if let Some(at) = child(n, "rPr").or_else(|| first(n).map(|at| at..at)) {
                edits.push((at, format.clone()));
            }
        } else if n.has_tag_name((WML, "p")) && has_no_visible_text(n) {
            let own = n.children().find(|c| c.has_tag_name((WML, "pPr")));
            let new = format!(r#"<w:pPr xmlns:w="{WML}">{format}</w:pPr>"#);
            edits.push(match own {
                Some(own) => match (child(own, "rPr"), own.last_child()) {
                    (Some(at), _) => (at, format.clone()),
                    (None, Some(last)) => (last.range().end..last.range().end, format.clone()),
                    (None, None) => (own.range(), new),
                },
                None => match first(n) {
                    Some(at) => (at..at, new),
                    None => (n.range(), format!(r#"<w:p xmlns:w="{WML}">{new}</w:p>"#)),
                },
            });
        }
    }
    Some(edited(text, edits))
}

/// Whether a run shows no character. What is not known here counts as visible.
fn is_blank(run: Node) -> bool {
    let unseen = |c: char| {
        c.is_whitespace()
            || c.is_control()
            || matches!(
                c,
                '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{feff}'
            )
    };
    run.children().filter(Node::is_element).all(|c| {
        match c.tag_name().name() {
            "t" => c.text().is_none_or(|t| t.chars().all(unseen)),
            // the text in a drawing has runs of its own
            "rPr"
            | "tab"
            | "ptab"
            | "br"
            | "cr"
            | "lastRenderedPageBreak"
            | "drawing"
            | "pict"
            | "AlternateContent" => true,
            _ => false,
        }
    })
}

/// Whether nothing in the paragraph itself shows a character; a text box in it is not of it.
fn has_no_visible_text(paragraph: Node) -> bool {
    paragraph.descendants().all(|n| {
        let shows = match n.tag_name().name() {
            "r" => n.has_tag_name((WML, "r")) && !is_blank(n),
            "fldSimple" | "oMath" => true,
            _ => false,
        };
        let mut around = n.ancestors();
        !shows || around.find(|a| a.has_tag_name((WML, "p"))) != Some(paragraph)
    })
}

/// The result of `job`, an error when it panics or takes longer than `limit`. A thread cannot be
/// ended: one that is too slow goes on until it is done, and its result is dropped.
fn guarded<T: Send + 'static>(
    limit: Duration,
    job: impl FnOnce() -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    let (tell, told) = mpsc::channel();
    let work = move || {
        let _ = tell.send(catch_unwind(AssertUnwindSafe(job)));
    };
    thread::Builder::new()
        .name("builtin-pdf".into())
        .stack_size(STACK)
        .spawn(work)
        .map_err(failed)?;
    match told.recv_timeout(limit) {
        Ok(Ok(result)) => result,
        Ok(Err(panic)) => {
            let text = panic.downcast_ref::<String>().map(String::as_str);
            let text = text.or_else(|| panic.downcast_ref::<&str>().copied());
            Err(failed(text.unwrap_or("panic")))
        }
        Err(RecvTimeoutError::Timeout) => Err(Error::BuiltinTimeout),
        Err(RecvTimeoutError::Disconnected) => Err(failed("no answer")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::word_pdf::to_pdf;

    const NEUTRAL: &[u8] = include_bytes!("../examples/word_pdf/neutral.docx");

    /// `docx` with every `from` in the text of its part `part` replaced.
    fn changed(docx: &[u8], part: &str, from: &str, to: &str) -> Vec<u8> {
        with_parts(docx, |name, text| {
            (name == part).then(|| {
                assert!(text.contains(from), "{from} in {part}");
                text.replace(from, to)
            })
        })
        .unwrap()
    }

    const SUBSET: &str = "<w:saveSubsetFonts/></w:settings>";

    /// The neutral file in a font no computer has, embedded in it.
    fn in_nowhere_sans() -> Vec<u8> {
        let styles = changed(NEUTRAL, "word/styles.xml", "\"Inter\"", "\"Nowhere Sans\"");
        let table = "word/fontTable.xml";
        changed(&styles, table, "\"Inter\"", "\"Nowhere Sans\"")
    }

    fn missing(docx: &[u8]) -> Vec<MissingFont> {
        let work = tempfile::tempdir().unwrap();
        to_pdf(&Builtin, docx, work.path()).unwrap().missing_fonts
    }

    fn nowhere_sans(bold: bool) -> MissingFont {
        MissingFont {
            name: "Nowhere Sans".into(),
            bold,
            italic: false,
            replaces: None,
        }
    }

    #[test]
    fn word_ready_is_used_absent_or_refused_gives_the_built_in_converter() {
        assert_eq!(choose(WordState::Ready), PdfBy::Word);
        assert_eq!(choose(WordState::Absent), PdfBy::Builtin);
        assert_eq!(choose(WordState::Refused), PdfBy::Builtin);
    }

    #[test]
    fn the_neutral_template_needs_no_font_of_this_computer() {
        let work = tempfile::tempdir().unwrap();
        let pdf = to_pdf(&Builtin, NEUTRAL, work.path()).unwrap();
        assert!(pdf.bytes.starts_with(b"%PDF"));
        assert_eq!(pdf.missing_fonts, []);
        assert!(fs::read_dir(work.path()).unwrap().next().is_none());
    }

    /// The library would take an installed font first, and reads the first tables of an embedded
    /// one wrongly.
    #[test]
    fn the_fonts_in_the_file_are_handed_over_whole() {
        let fonts = embedded_fonts(NEUTRAL);
        assert_eq!(fonts.len(), 4);
        for font in &fonts {
            assert_eq!(font[..4], *b"\0\x01\0\0");
            // names and places of the first two tables
            assert_eq!((&font[12..16], &font[28..32]), (&b"GDEF"[..], &b"GPOS"[..]));
        }
        for off in ["0", "false", "off"] {
            let off = format!("<w:saveSubsetFonts w:val=\"{off}\"/></w:settings>");
            let whole = changed(NEUTRAL, "word/settings.xml", "</w:settings>", &off);
            assert_eq!(embedded_fonts(&whole).len(), 4);
        }
        assert!(embedded_fonts(b"no zip").is_empty());
    }

    /// With only the characters of the template in it, the font of the file is no use: the headings
    /// of the project would change font inside a word.
    #[test]
    fn a_font_embedded_with_the_used_characters_only_is_not_used_and_is_named() {
        let whole = in_nowhere_sans();
        assert_eq!(missing(&whole), []);
        let subset = changed(&whole, "word/settings.xml", "</w:settings>", SUBSET);
        let found = missing(&subset);
        assert!(found.contains(&nowhere_sans(false)), "{found:?}");
        assert!(found.contains(&nowhere_sans(true)), "{found:?}");

        let stripped = without_embedded_fonts(&subset);
        let mut zip = zip::ZipArchive::new(Cursor::new(&stripped)).unwrap();
        let mut table = String::new();
        let mut part = zip.by_name("word/fontTable.xml").unwrap();
        part.read_to_string(&mut table).unwrap();
        assert!(table.contains("<w:font w:name=\"Nowhere Sans\"><w:family"));
        assert!(!table.contains("w:embed"), "{table}");
    }

    const NOWHERE: &str =
        r#"<w:rPr><w:rFonts w:ascii="Nowhere Sans" w:hAnsi="Nowhere Sans"/></w:rPr>"#;

    fn with_body(xml: &str) -> Vec<u8> {
        let end = format!("{xml}</w:body>");
        changed(NEUTRAL, "word/document.xml", "</w:body>", &end)
    }

    #[test]
    fn a_font_that_is_nowhere_is_named_when_the_text_uses_it() {
        let text = |t: &str| with_body(&format!("<w:p><w:r>{NOWHERE}{t}</w:r></w:p>"));
        for t in [
            "<w:t>Texte</w:t>",
            "<w:tab/><w:t xml:space=\"preserve\"> . </w:t>",
            &format!(
                r#"<w:fldChar w:fldCharType="begin"/></w:r><w:r>{NOWHERE}<w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/>"#
            ),
        ] {
            assert_eq!(missing(&text(t)), [nowhere_sans(false)], "{t}");
        }
        // a style nothing is written in
        let style = format!(
            r#"<w:style w:type="paragraph" w:styleId="Nowhere"><w:name w:val="Nowhere"/>{NOWHERE}</w:style></w:styles>"#
        );
        let unused = changed(NEUTRAL, "word/styles.xml", "</w:styles>", &style);
        assert_eq!(missing(&unused), []);
        // and a style only empty lines have
        let line = r#"<w:p><w:pPr><w:pStyle w:val="Nowhere"/></w:pPr></w:p></w:body>"#;
        let empty = changed(&unused, "word/document.xml", "</w:body>", line);
        assert_eq!(missing(&empty), []);
    }

    #[test]
    fn a_font_no_visible_character_uses_is_not_named() {
        for xml in [
            format!("<w:p><w:pPr>{NOWHERE}</w:pPr></w:p>"),
            format!("<w:p><w:pPr>{NOWHERE}</w:pPr><w:r>{NOWHERE}<w:t/></w:r></w:p>"),
            format!(
                "<w:p><w:r><w:t>a</w:t></w:r><w:r>{NOWHERE}<w:t xml:space=\"preserve\"> \u{a0}</w:t></w:r></w:p>"
            ),
            format!("<w:p><w:pPr>{NOWHERE}</w:pPr><w:r>{NOWHERE}<w:tab/></w:r></w:p>"),
            format!(
                "<w:tbl><w:tblGrid><w:gridCol w:w=\"900\"/></w:tblGrid><w:tr><w:tc><w:p><w:pPr>{NOWHERE}</w:pPr></w:p></w:tc></w:tr></w:tbl><w:p/>"
            ),
        ] {
            assert_eq!(missing(&with_body(&xml)), [], "{xml}");
        }
    }

    #[test]
    fn a_damaged_file_is_an_error() {
        let work = tempfile::tempdir().unwrap();
        let cut = changed(NEUTRAL, "word/document.xml", "</w:body>", "");
        for docx in [
            b"".as_slice(),
            b"no zip",
            &NEUTRAL[..NEUTRAL.len() / 2],
            &cut,
        ] {
            let r = to_pdf(&Builtin, docx, work.path());
            assert!(matches!(r, Err(Error::BuiltinFailed { .. })), "{r:?}");
        }
        assert!(fs::read_dir(work.path()).unwrap().next().is_none());
    }

    #[test]
    fn a_panic_in_the_converter_is_an_error() {
        let r = guarded::<()>(Duration::from_secs(20), || panic!("page {}", 7));
        let message = "page 7".into();
        assert_eq!(r, Err(Error::BuiltinFailed { message }));
    }

    #[test]
    fn a_converter_without_end_is_an_error() {
        let start = Instant::now();
        let r = guarded(Duration::from_millis(50), || {
            thread::sleep(Duration::from_secs(20));
            Ok(())
        });
        assert_eq!(r, Err(Error::BuiltinTimeout));
        assert!(start.elapsed() < Duration::from_secs(10));
    }
}
