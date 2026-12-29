# openspecs-pdf

A Rust crate and a command line program that turn a Word file into a PDF. Microsoft Word makes the
PDF where it can be asked (Windows and macOS). Elsewhere a converter inside the program makes it,
based on [docxide-pdf](https://crates.io/crates/docxide-pdf). Neither sends anything over the
network.

## The program

```
openspecs-pdf in.docx [out.pdf] [--with word|builtin]
```

Without `out.pdf` the PDF gets the name of the Word file with the extension `.pdf`, in the same
folder. The name of the PDF must have the extension `.pdf` and must not be the Word file itself.
An existing file of that name is replaced, and stays as it was when the writing fails. Without `--with`, Word makes the PDF when it is
ready, else the built-in converter. When Word is asked and fails, the program reports the failure
and does not switch to the other converter.

On standard error the program names what made the PDF and each font the built-in converter did not
find. Word does not report missing fonts. The exit status is 0 on success and 1 on failure.

Build it with `cargo build --release` in this folder (Rust 1.100 or later). The program is then
`target/release/openspecs-pdf`, with the extension `.exe` on Windows.

## The library

```rust
use openspecs_pdf::{Builtin, Converter, PdfBy, Word, choose, to_pdf, work_root};

let word = Word::default();
let pdf = match choose(word.state()) {
    PdfBy::Word => to_pdf(&word, &docx, &work_root())?,
    PdfBy::Builtin => to_pdf(&Builtin, &docx, &std::env::temp_dir())?,
};
```

`docx` is the content of the Word file; `pdf.bytes` is the PDF and `pdf.missing_fonts` the fonts
that were not found. The last argument of `to_pdf` is a folder in which it may write: it works in a
new folder there and removes it afterwards. The optional feature `serde` adds `Serialize` to the
result and error types.

`Word::forget_refusal` lets a program ask again after the user has allowed the control of Word.
`Word::take_changed` tells whether a Word may still be open that no longer asks to save.

The built-in converter works on a thread of its own, so that a panic or an endless conversion
becomes an error. A thread cannot be stopped: a conversion that exceeds its time limit goes on in
the background until it ends or the program exits. Running out of memory still ends the program.

## Limits of the built-in converter

- Line breaks and page breaks can differ from those of Word, and therefore also page numbers.
- Fonts come from the Word file, then from the computer. A font that is in neither is replaced by
  another one and reported.
- Fonts that Word embedded with the used characters only are not used.

## Conversion by Word

Conversion by Word on Windows (through PowerShell) and on macOS (through JavaScript for Automation)
has not been tried on real machines yet. The automated tests use stand-ins for Word. On macOS the
system asks for permission to control Word.

Word works on a copy of the file. A Word that was already running, shows a window or holds another
document is not closed. On a computer with Word, this trial checks the behaviour and says what to
look at:

```
cargo run --example word_pdf
```

## Tests

```
cargo test
node --test tests/*.test.mjs
```

The second command needs Node.js 22 or later and no packages. It runs the macOS script against a
stand-in for Word and, where `pdftotext` and `pdffonts` (poppler) are installed, compares the words
of the PDFs of the built-in converter with those of the Word files.

## Licence

Mozilla Public License 2.0. Author: Mattias D'Hooghe (architectesassoc+). See `THIRD_PARTY.md` for
the notes on third-party code and fonts.
