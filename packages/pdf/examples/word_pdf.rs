// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The trial of the PDF made by Microsoft Word, on a computer that has Word:
//!
//!     cargo run --manifest-path packages/pdf/Cargo.toml --example word_pdf
//!
//! First, before anything reaches Word, the system's own tools check the scripts this crate gives it.
//! On Windows a Word of its own then shows what PowerShell makes of a property that Word refuses.
//! Then it turns three Word files (`examples/word_pdf/`) into PDFs, with Word closed, with an
//! unsaved document open in Word, and while you open documents in Word; then it stops waiting for
//! Word much too early. It prints one line per check, and says what to look at. Nothing to install:
//! it needs no Node.
//!
//! On the Mac the system asks permission for the Terminal here, and for each program that uses this
//! crate: the number of questions seen here is an indication, such a program has to be tried too.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use openspecs_pdf::{Converter, Error, MissingFont, Pdf, Word, WordState, to_pdf, work_root};

/// Parses the two PowerShell scripts and compiles the C# in each; runs neither.
const PARSE: &str = "
$ErrorActionPreference = 'Stop'
$bad = $false
try {
    foreach ($file in $env:OPENSPECS_CHECK_PDF, $env:OPENSPECS_CHECK_END) {
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors)
        foreach ($e in $errors) {
            $bad = $true
            Write-Output ('{0} line {1}: {2}' -f (Split-Path -Leaf $file), $e.Extent.StartLineNumber, $e.Message)
        }
    }
    $quote = [string][char]34
    Add-Type -Namespace OpenSpecs -Name Native -MemberDefinition $env:OPENSPECS_CHECK_PDF_CSHARP.Replace('~', $quote)
    Add-Type -Namespace OpenSpecs -Name Windows -MemberDefinition $env:OPENSPECS_CHECK_END_CSHARP.Replace('~', $quote)
} catch {
    $bad = $true
    foreach ($e in $Error) { Write-Output $e.ToString() }
}
if ($bad) { exit 1 }
";

/// Asks a Word of its own, with nothing in it, for the active document, which it must refuse, and
/// prints what PowerShell makes of that. `Get-Look` of word-pdf.ps1 comes before it: that Word is
/// quit only when it shows no window and holds nothing.
const REFUSED_READ: &str = "
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$name = ''
$word = $null; $look = $null; $why = ''
try {
    $word = New-Object -ComObject Word.Application
    for ($i = 0; $i -lt 10 -and $null -eq $look; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 500 }
        try { $look = Get-Look } catch { $why = $_.Exception.Message }
    }
    if ($null -eq $look) { throw $why }
    if ($look.InUse) { throw 'Word gave an instance that is in use: left alone' }
    try {
        $document = $word.ActiveDocument
        if ($null -eq $document) { Write-Output 'openspecs null' } else { Write-Output 'openspecs value' }
    } catch { Write-Output ('openspecs error ' + $_.Exception.Message) }
    $quit = $false
    for ($i = 0; $i -lt 10 -and -not $quit; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 500 }
        try {
            $look = Get-Look
            if ($look.InUse) { $word.Visible = $true; $why = 'someone uses it'; break }
            if (($i % 2) -eq 1) { [void]$word.Quit() } else { [void]$word.Quit(0) }
            $quit = $true
        } catch { $why = $_.Exception.Message }
    }
    if (-not $quit) { Write-Output ('Word was not quit: ' + $why) }
} catch { Write-Output ('not tried: ' + $_.Exception.Message) }
$look = $null; $document = $null; $word = $null
[GC]::Collect()
[GC]::WaitForPendingFinalizers()
";

/// A function of a script, from its first line to the brace that closes it at the start of a line.
fn function<'a>(script: &'a str, name: &str) -> Option<&'a str> {
    let start = script.find(&format!("function {name} {{"))?;
    let end = script[start..].find("\n}")?;
    Some(&script[start..start + end + 2])
}

/// Windows PowerShell with a script as its command.
fn powershell(script: &str) -> Command {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let shell = Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut command = Command::new(shell);
    command
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"])
        .arg(script)
        .env_remove("PSModulePath");
    command
}

/// What a property that Word refuses gives in PowerShell: nothing, or an error. word-pdf.ps1 is made
/// for both; this shows which one is true here. Word is closed when it is called.
fn refused_read(dir: &Path) -> bool {
    println!("\na property that Word refuses to give");
    let script = include_str!("../scripts/word-pdf.ps1").replace('\r', "");
    let Some(look) = function(&script, "Get-Look") else {
        return check(false, "Get-Look found in word-pdf.ps1");
    };
    let log = dir.join("refused-read.log");
    let run = || -> std::io::Result<bool> {
        let out = std::fs::File::create(&log)?;
        let mut child = powershell(&format!("{look}\n{REFUSED_READ}"))
            .stdin(Stdio::null())
            .stderr(out.try_clone()?)
            .stdout(out)
            .spawn()?;
        let until = Instant::now() + Duration::from_secs(90);
        while child.try_wait()?.is_none() {
            if Instant::now() > until {
                // the script only, never Word
                child.kill()?;
                child.wait()?;
                return Ok(false);
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        Ok(true)
    };
    let mut good = match run() {
        Ok(in_time) => check(in_time, "Word answered within 90 s"),
        Err(e) => check(false, &format!("PowerShell ran: {e}")),
    };
    let said = std::fs::read(&log).unwrap_or_default();
    let said = String::from_utf8_lossy(&said);
    let mut answer = None;
    for line in said.lines().map(str::trim).filter(|l| !l.is_empty()) {
        match line.strip_prefix("openspecs ") {
            Some("null") => answer = Some("it gives $null and no error, as word-pdf.ps1 assumes"),
            Some(l) if l.starts_with("error") => {
                answer = Some("it gives an ERROR, not $null: write this down");
                println!("  -    {l}");
            }
            _ => println!("  -    {line}"),
        }
    }
    good &= check(
        answer.is_some(),
        answer.unwrap_or("no answer to the question: copy the lines above"),
    );
    let until = Instant::now() + Duration::from_secs(20);
    while !word_processes().is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(500));
    }
    good & check(word_processes().is_empty(), "Word is closed again")
}

/// The C# in a script: the text between `$code = '` and the next single quote, of which it has none.
fn csharp(script: &str) -> Option<&str> {
    let (_, rest) = script.split_once("$code = '")?;
    rest.split_once('\'').map(|(code, _)| code)
}

/// Whether this computer can read the scripts: the program that checked them, or why not.
fn check_scripts(dir: &Path) -> Result<&'static str, String> {
    let failed = |e: std::io::Error| e.to_string();
    let write = |name: &str, text: &str| {
        let path = dir.join(name);
        std::fs::write(&path, text).map(|()| path).map_err(failed)
    };
    let (by, mut command) = if cfg!(windows) {
        let pdf = include_str!("../scripts/word-pdf.ps1");
        let end = include_str!("../scripts/word-end.ps1");
        let pdf_code = csharp(pdf).ok_or("no C# found in word-pdf.ps1")?;
        let end_code = csharp(end).ok_or("no C# found in word-end.ps1")?;
        let pdf = write("word-pdf.ps1", pdf)?;
        let end = write("word-end.ps1", end)?;
        let mut command = powershell(PARSE);
        command
            .env("OPENSPECS_CHECK_PDF", pdf)
            .env("OPENSPECS_CHECK_END", end)
            .env("OPENSPECS_CHECK_PDF_CSHARP", pdf_code)
            .env("OPENSPECS_CHECK_END_CSHARP", end_code);
        ("Windows PowerShell", command)
    } else {
        let script = write("word-pdf.js", include_str!("../scripts/word-pdf.js"))?;
        let mut command = Command::new("/usr/bin/osacompile");
        command.args(["-l", "JavaScript", "-o"]);
        command.arg(dir.join("word-pdf.scpt")).arg(script);
        ("osacompile", command)
    };
    let output = command.output().map_err(failed)?;
    let said = [output.stdout, output.stderr].concat();
    let said = String::from_utf8_lossy(&said);
    if output.status.success() {
        Ok(by)
    } else {
        Err(format!("{by} says:\n{}", said.trim()))
    }
}

const FILES: [(&str, &[u8]); 3] = [
    ("neutral", include_bytes!("word_pdf/neutral.docx")),
    ("bureau-a", include_bytes!("word_pdf/bureau-a.docx")),
    ("atelier-b", include_bytes!("word_pdf/atelier-b.docx")),
];

/// The process ids of Word, sorted. Stops the trial when the system does not tell: that is not the
/// same as no Word.
fn word_processes() -> Vec<u32> {
    let output = if cfg!(windows) {
        Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq WINWORD.EXE", "/FO", "CSV", "/NH"])
            .output()
    } else {
        Command::new("pgrep")
            .args(["-x", "Microsoft Word"])
            .output()
    };
    // pgrep ends with 1 when there is none
    let text = match output {
        Ok(o) if o.status.success() || (!cfg!(windows) && o.status.code() == Some(1)) => {
            String::from_utf8_lossy(&o.stdout).into_owned()
        }
        other => {
            println!("The system does not tell if Word runs, the trial stops: {other:?}");
            std::process::exit(1);
        }
    };
    // "WINWORD.EXE","1234",... on Windows; one number a line on the Mac
    let id = |l: &str| {
        let field = if cfg!(windows) {
            l.split('"').nth(3)?
        } else {
            l
        };
        field.trim().parse().ok()
    };
    let mut ids: Vec<u32> = text.lines().filter_map(id).collect();
    ids.sort_unstable();
    ids
}

fn count(bytes: &[u8], what: &[u8], not_before: &[u8]) -> usize {
    bytes
        .windows(what.len() + 1)
        .filter(|w| w.starts_with(what) && !not_before.contains(&w[what.len()]))
        .count()
}

/// Pages, as far as the PDF shows them uncompressed.
fn pages(pdf: &[u8]) -> usize {
    count(pdf, b"/Type/Page", b"s") + count(pdf, b"/Type /Page", b"s")
}

/// The names of the fonts, as far as the PDF shows them uncompressed.
fn fonts(pdf: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(pdf);
    let name = |rest: &str| {
        let rest = rest.trim_start().strip_prefix('/')?;
        let end = rest.find(|c: char| c.is_whitespace() || "/<>[]()".contains(c))?;
        Some(rest[..end].to_string())
    };
    let mut names: Vec<String> = text.split("/BaseFont").skip(1).filter_map(name).collect();
    names.sort();
    names.dedup();
    names
}

fn check(ok: bool, what: &str) -> bool {
    println!("  {} {what}", if ok { "ok  " } else { "FAIL" });
    ok
}

fn wait_for_enter(ask: &str) {
    print!("\n{ask}\nThen press Enter here. ");
    let _ = std::io::stdout().flush();
    let _ = std::io::stdin().read_line(&mut String::new());
}

/// Yes or no; asked again until it is one of them.
fn yes(ask: &str) -> bool {
    loop {
        print!("\n{ask} [y/n] ");
        let _ = std::io::stdout().flush();
        let mut answer = String::new();
        match std::io::stdin().read_line(&mut answer) {
            Ok(n) if n > 0 => {}
            _ => return false,
        }
        match answer.trim().to_lowercase().chars().next() {
            Some('y' | 'o' | 'j') => return true,
            Some('n') => return false,
            _ => {}
        }
    }
}

fn wait_until_word_is_closed(ask: &str) {
    while !word_processes().is_empty() {
        wait_for_enter(ask);
    }
}

/// Converts again and again while the person opens documents, which Windows may give to the hidden
/// Word that makes the PDF.
fn convert_while_opening(word: &Word, out: &Path) -> bool {
    let mine = out.join("open me.docx");
    let mail = out.join("open me, from a mail.docx");
    for path in [&mine, &mail] {
        if let Err(e) = std::fs::write(path, FILES[1].1) {
            return check(false, &format!("{} written: {e}", path.display()));
        }
    }
    // the mark of a downloaded file: Word opens it in Protected View
    if cfg!(windows) {
        let mut mark = mail.clone().into_os_string();
        mark.push(":Zone.Identifier");
        let _ = std::fs::write(mark, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    wait_for_enter(&format!(
        "3. Word is closed. After Enter PDFs are made during one minute. Meanwhile open, by a double\n\
         click, the two files « open me » in {}\n\
         and type a word in the first one. Do not close them, do not save.",
        out.display()
    ));
    let mut good = true;
    let until = Instant::now() + Duration::from_secs(60);
    let mut n = 0;
    while Instant::now() < until {
        n += 1;
        let result = to_pdf(word, FILES[n % 3].1, &work_root());
        let why = result.err().map_or(String::new(), |e| format!(": {e}"));
        good &= check(why.is_empty(), &format!("PDF {n} made{why}"));
    }
    std::thread::sleep(Duration::from_secs(5));
    good &= check(!word_processes().is_empty(), "Word still runs");
    let open = yes("Are both files still open in Word, the first one with the word you typed?");
    good & check(
        open,
        "the documents opened during the conversion are still open",
    )
}

/// Word with a limit it cannot keep.
struct Hurried<'a>(&'a Word, Duration);

impl Converter for Hurried<'_> {
    fn state(&self) -> WordState {
        self.0.state()
    }
    fn limit(&self) -> Duration {
        self.1
    }
    fn convert(&self, docx: &Path, pdf: &Path, limit: Duration) -> Result<Vec<MissingFont>, Error> {
        self.0.convert(docx, pdf, limit)
    }
    fn no_pdf(&self, message: &str) -> Error {
        self.0.no_pdf(message)
    }
}

/// Whether a Word is left behind when the program stops waiting. After 1 s Word has hardly started
/// and has not said which process it is; after 5 s it mostly has, and on Windows it can be ended.
fn time_out(word: &Word) {
    for seconds in [1, 5] {
        wait_until_word_is_closed(
            "Close Word completely, without saving. If no window of it shows: on Windows end\n\
             « Microsoft Word » in the Task Manager.",
        );
        println!("\ntime-out after {seconds} s");
        let hurried = Hurried(word, Duration::from_secs(seconds));
        match to_pdf(&hurried, FILES[0].1, &work_root()) {
            Ok(_) => println!("  ?    the PDF was made in time: this shows nothing"),
            Err(e) => println!("  -    {e}"),
        }
        // a Word that was still starting shows up later, one that ends takes a moment
        std::thread::sleep(Duration::from_secs(15));
        match word_processes() {
            ids if ids.is_empty() => println!("  -    no Word is left behind"),
            ids => println!("  ?    a Word is LEFT BEHIND, process {ids:?}: write this down"),
        }
    }
}

fn convert_all(word: &Word, out: &Path, round: &str) -> bool {
    let mut good = true;
    let work = work_root();
    for (name, docx) in FILES {
        println!("\n{name}, {round}");
        let before = word_processes();
        let start = Instant::now();
        let result = to_pdf(word, docx, &work);
        let seconds = start.elapsed().as_secs_f32();
        match result {
            Err(e) => good &= check(false, &format!("PDF made ({seconds:.1} s): {e}")),
            Ok(Pdf { bytes: pdf, .. }) => {
                let path = out.join(format!("{name}, {round}.pdf"));
                let saved = std::fs::write(&path, &pdf);
                good &= check(
                    saved.is_ok(),
                    &format!("PDF made in {seconds:.1} s, {} bytes", pdf.len()),
                );
                match pages(&pdf) {
                    0 => println!("  ?    number of pages not readable, see the PDF"),
                    n => good &= check(n >= 5, &format!("{n} pages (LibreOffice makes 9 or 10)")),
                }
                let fonts = fonts(&pdf);
                let list = fonts.join(", ");
                if fonts.is_empty() {
                    println!("  ?    names of the fonts not readable, see the PDF");
                } else if name == "neutral" {
                    let inter = fonts.iter().any(|f| f.contains("Inter"));
                    good &= check(inter, &format!("a font named Inter is in it: {list}"));
                } else {
                    println!("  -    fonts: {list}");
                }
            }
        }
        // Word takes a moment to leave
        let until = Instant::now() + Duration::from_secs(20);
        let mut after = word_processes();
        while after != before && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(500));
            after = word_processes();
        }
        let what = if before.is_empty() {
            "Word was closed and is closed again"
        } else {
            "the Word that was running still runs, and no other"
        };
        good &= check(after == before, what);
    }
    let left = std::fs::read_dir(&work).map(|all| {
        all.flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("openspecs_"))
            .count()
    });
    good & check(
        left.is_ok_and(|n| n == 0),
        &format!("no work folder left in {}", work.display()),
    )
}

fn main() {
    let word = Word::default();
    if word.state() != WordState::Ready {
        println!("Microsoft Word was not found on this computer: nothing to try.");
        std::process::exit(1);
    }
    let out: PathBuf = std::env::temp_dir().join("openspecs-word-pdf");
    std::fs::create_dir_all(&out).expect("no folder for the PDFs");
    match check_scripts(&out) {
        Ok(by) => println!("Scripts read by {by}: no error."),
        Err(why) => {
            println!(
                "{why}\n\nThe scripts for Word have an error: nothing was tried, Word was not touched."
            );
            println!("Send these lines.");
            std::process::exit(1);
        }
    }
    println!("PDFs go to {}", out.display());
    println!("Count the questions Word or the system asks, and note what they say.");

    wait_for_enter("1. Close Word completely (on the Mac: Word, Quit Word).");
    wait_until_word_is_closed("Word is still running. Close it.");
    let mut good = true;
    if cfg!(windows) {
        good &= refused_read(&out);
        wait_until_word_is_closed(
            "A Word is still there. Close it; if no window of it shows, end « Microsoft Word » in the\n\
             Task Manager.",
        );
    }
    good &= convert_all(&word, &out, "Word closed");

    let ask =
        "2. Open Word, make a new document, type a few words and do NOT save it. Leave it open.";
    wait_for_enter(ask);
    while word_processes().is_empty() {
        wait_for_enter("Word is not running. Open it, with an unsaved document.");
    }
    good &= convert_all(&word, &out, "Word open");
    good &= check(
        yes("Is your unsaved document still open in Word, with your words in it?"),
        "the unsaved document is still open",
    );

    wait_until_word_is_closed("Now close Word completely, without saving.");
    good &= convert_while_opening(&word, &out);

    println!("\n4. The program stops waiting for Word after 1 s, then after 5 s.");
    time_out(&word);

    println!(
        "\n{}",
        if good {
            "All checks passed."
        } else {
            "Some checks FAILED, see above."
        }
    );
    println!("PDFs: {}", out.display());
    println!(
        r#"
Now look at this, and write down what is not so:
 1. After the time-outs of round 4: was a Word left behind, and did a line above begin with
    "Word was not closed"? Copy those lines.
 2. How many questions did Word or the system ask in round 1, and in round 2? Which ones?
 3. Did a Word window appear or come to the front while the PDFs were made?
 4. In the neutral PDFs the text is set in Inter: the PDF reader lists it under Properties, Fonts,
    and the text looks sharp when enlarged. Say if Inter is installed on this computer.
 5. In all PDFs: the contents list has the right page numbers (not 1 everywhere). Check three.
 6. The PDF reader shows bookmarks of the headings beside the pages.
 7. Header, footer, logo and page numbers are there; the long table repeats its first row on each
    page; no "Error" or "Erreur" in the text.
 8. Word does not list these files under recent documents."#
    );
    std::process::exit(i32::from(!good));
}
