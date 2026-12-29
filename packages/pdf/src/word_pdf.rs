// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The PDF of an exported Word file, made by Microsoft Word itself.
//!
//! A script compiled into the program asks Word: PowerShell on Windows (`scripts/word-pdf.ps1`),
//! JavaScript for Automation on the Mac (`scripts/word-pdf.js`). The paths go in beside it, never
//! in its text. Word works on a copy in a folder of its own. A Word that was running, shows a
//! window or holds another document is never closed. One conversion at a time.
//!
//! On Windows a Word that hangs is ended when it is certain that it is ours alone
//! (`scripts/word-end.ps1`); on the Mac never, because there is one Word for everybody.

use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use crate::error::Error;

/// Longest wait for a PDF by Word.
const LIMIT: Duration = Duration::from_secs(180);

/// Whether Word can be asked. `Refused`: the Mac's permission to control Word was denied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize),
    serde(rename_all = "lowercase")
)]
pub enum WordState {
    Ready,
    Absent,
    Refused,
}

/// What made a PDF.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize),
    serde(rename_all = "lowercase")
)]
pub enum PdfBy {
    Word,
    Builtin,
}

/// A font the document uses that is not on this computer; another one stands in for it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize))]
pub struct MissingFont {
    /// The font to install.
    pub name: String,
    pub bold: bool,
    pub italic: bool,
    /// The name in the document, when `name` is what Word shows in its place (Helvetica: Arial).
    pub replaces: Option<String>,
}

/// A PDF, and the fonts it lacks as far as its maker tells.
#[derive(Debug, PartialEq, Eq)]
pub struct Pdf {
    pub bytes: Vec<u8>,
    pub missing_fonts: Vec<MissingFont>,
}

/// Makes the file `pdf` from the Word file `docx`, both in a folder it may write in.
pub trait Converter: Send + Sync {
    fn state(&self) -> WordState;
    /// Longest wait for one PDF.
    fn limit(&self) -> Duration;
    fn convert(&self, docx: &Path, pdf: &Path, limit: Duration) -> Result<Vec<MissingFont>, Error>;
    /// The error for a conversion that seemed to go well and left no PDF.
    fn no_pdf(&self, message: &str) -> Error;
}

/// The PDF of `docx`, in a new folder in `work` that is gone afterwards.
pub fn to_pdf(c: &dyn Converter, docx: &[u8], work: &Path) -> Result<Pdf, Error> {
    match c.state() {
        WordState::Ready => {}
        WordState::Absent => return Err(Error::WordAbsent),
        WordState::Refused => return Err(Error::WordRefused),
    }
    remove_old(work);
    let failed = |e: std::io::Error| Error::from_io(&e, &work.to_string_lossy());
    let dir = WorkFolder::new(work).map_err(failed)?;
    let (source, target) = (dir.file("docx"), dir.file("pdf"));
    fs::write(&source, docx).map_err(failed)?;
    let missing_fonts = c.convert(&source, &target, c.limit())?;
    let bytes = fs::read(&target).map_err(|e| match e.kind() {
        ErrorKind::NotFound => c.no_pdf("no file"),
        _ => failed(e),
    })?;
    if !bytes.starts_with(b"%PDF") {
        return Err(c.no_pdf("the file is no PDF"));
    }
    Ok(Pdf {
        bytes,
        missing_fonts,
    })
}

/// Start of the names of our folders and of the files in them.
const OURS: &str = "openspecs_";
/// Age from which a work folder is no longer that of a conversion that runs.
const OLD: Duration = Duration::from_secs(24 * 3600);

/// Removes the work folders a Word that kept its file open left in `work`. What cannot be removed
/// stays for the next time.
fn remove_old(work: &Path) {
    let old = |entry: &fs::DirEntry| {
        let name = entry.file_name();
        let id = name.to_str().and_then(|n| n.strip_prefix(OURS));
        let ours = id.is_some_and(|id| id.len() == 32 && uuid::Uuid::try_parse(id).is_ok());
        // a link to a folder is no folder here
        let folder = entry.file_type().is_ok_and(|t| t.is_dir());
        let changed = entry.metadata().and_then(|m| m.modified()).ok();
        let age = changed.and_then(|at| SystemTime::now().duration_since(at).ok());
        ours && folder && age.is_some_and(|age| age > OLD)
    };
    for entry in fs::read_dir(work).into_iter().flatten().flatten() {
        if old(&entry) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// A folder of our own, removed when dropped. Its files have its name, which no other document
/// open in Word has: the script on the Mac finds ours by it.
struct WorkFolder {
    path: PathBuf,
    name: String,
}

impl WorkFolder {
    fn new(parent: &Path) -> std::io::Result<Self> {
        let name = format!("{OURS}{}", uuid::Uuid::new_v4().simple());
        let path = parent.join(&name);
        fs::create_dir(&path)?;
        Ok(Self { path, name })
    }
    fn file(&self, ext: &str) -> PathBuf {
        self.path.join(format!("{}.{ext}", self.name))
    }
}

impl Drop for WorkFolder {
    /// Windows keeps a file for a moment after the program that had it open ends.
    fn drop(&mut self) {
        for _ in 0..20 {
            match fs::remove_dir_all(&self.path) {
                Err(e) if e.kind() != ErrorKind::NotFound => {
                    thread::sleep(Duration::from_millis(100));
                }
                _ => return,
            }
        }
        eprintln!("not removed: {}", self.path.display());
    }
}

/// Where Word may read and write without asking. On the Mac the folder Office programs share, when
/// it is there and open to us: elsewhere Word can ask for access at each export.
pub fn work_root() -> PathBuf {
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        let shared = Path::new(&home).join("Library/Group Containers/UBF8T346G9.Office");
        if shared.is_dir() && WorkFolder::new(&shared).is_ok() {
            return shared;
        }
    }
    std::env::temp_dir()
}

/// Microsoft Word on this computer.
#[derive(Default)]
pub struct Word {
    /// The system said no. Kept until the user says that this has changed: finding out means
    /// starting Word.
    refused: AtomicBool,
    /// A Word may still run with settings the script changed and could not put back.
    changed: AtomicBool,
    /// Held during a conversion: a second one waits for the first.
    busy: Mutex<()>,
}

impl Word {
    pub fn forget_refusal(&self) {
        self.refused.store(false, Ordering::Relaxed);
    }

    /// Whether a conversion since the last call may have left a Word that no longer asks to save.
    /// Kept apart from the result: the PDF can be there all the same, or fail for another reason.
    pub fn take_changed(&self) -> bool {
        self.changed.swap(false, Ordering::Relaxed)
    }
}

impl Converter for Word {
    fn state(&self) -> WordState {
        if !system::installed() {
            WordState::Absent
        } else if self.refused.load(Ordering::Relaxed) {
            WordState::Refused
        } else {
            WordState::Ready
        }
    }

    fn limit(&self) -> Duration {
        LIMIT
    }

    fn convert(&self, docx: &Path, pdf: &Path, limit: Duration) -> Result<Vec<MissingFont>, Error> {
        let _alone = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        if self.refused.load(Ordering::Relaxed) {
            return Err(Error::WordRefused); // while this one waited
        }
        let done = run(
            system::script(docx, pdf),
            &docx.with_extension("log"),
            limit,
        )?;
        let changed = settings_changed(&done.said);
        let left = !done.in_time || changed || line(&done.said, "left").is_some();
        let gone = !left || system::end_word(&done.said, docx);
        if left {
            let fate = if gone {
                "is ended"
            } else {
                "may still be open"
            };
            eprintln!(
                "Word was not closed and {fate}. The script said: {:?}",
                done.said
            );
        }
        if changed && !gone {
            self.changed.store(true, Ordering::Relaxed);
        }
        let result = verdict(&done, !gone);
        if result == Err(Error::WordRefused) {
            self.refused.store(true, Ordering::Relaxed);
        }
        result.map(|()| Vec::new())
    }

    fn no_pdf(&self, message: &str) -> Error {
        Error::WordFailed {
            message: message.into(),
        }
    }
}

/// What a script printed, what it printed as errors, and whether it ended by itself.
struct Done {
    said: String,
    errors: String,
    in_time: bool,
}

/// Runs `command` with its output in the file `log` and one beside it; ends it, and nothing else,
/// after `limit`.
fn run(mut command: Command, log: &Path, limit: Duration) -> Result<Done, Error> {
    let failed = |e: std::io::Error| Error::WordFailed {
        message: format!("{}: {e}", command.get_program().to_string_lossy()),
    };
    let out = File::create(log).map_err(failed)?;
    let log_err = log.with_extension("err");
    let err = File::create(&log_err).map_err(failed)?;
    let start = Instant::now();
    let mut child = command
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        .spawn()
        .map_err(|e| Error::WordFailed {
            message: format!("{}: {e}", command.get_program().to_string_lossy()),
        })?;
    let in_time = loop {
        match child.try_wait() {
            Ok(Some(_)) => break true,
            Ok(None) if start.elapsed() < limit => thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let text = |at: &Path| String::from_utf8_lossy(&fs::read(at).unwrap_or_default()).into_owned();
    Ok(Done {
        said: text(log),
        errors: text(&log_err),
        in_time,
    })
}

/// The Mac refuses the control of Word: denied, or it would have to ask and may not.
const REFUSED: [&str; 2] = ["-1743", "-1744"];
/// A request to Word on the Mac took too long.
const NO_ANSWER: &str = "-1712";

/// What follows `openspecs <what>` on the first such line of a script. Other lines are not ours: a
/// warning of the shell, for one.
fn line<'a>(said: &'a str, what: &str) -> Option<&'a str> {
    said.lines().find_map(|l| {
        let rest = l.trim().strip_prefix("openspecs ")?.strip_prefix(what)?;
        (rest.is_empty() || rest.starts_with(' ')).then(|| rest.trim_start())
    })
}

/// Whether the script changed settings of Word and did not say that Word confirms they are back.
/// The one on the Mac changes none.
fn settings_changed(said: &str) -> bool {
    line(said, "changed").is_some() && line(said, "unchanged").is_none()
}

/// The result a script gave: « openspecs ok », also when it hung afterwards, or
/// « openspecs error » with a number and a message. `left_open`: Word may still be there.
fn verdict(done: &Done, left_open: bool) -> Result<(), Error> {
    if line(&done.said, "ok").is_some() {
        return Ok(());
    }
    let failure = line(&done.said, "error").and_then(|l| l.split_once(' '));
    Err(match failure {
        Some((number, _)) if REFUSED.contains(&number) => Error::WordRefused,
        Some((NO_ANSWER, _)) => Error::WordTimeout { left_open: true },
        Some((_, message)) => Error::WordFailed {
            message: message.into(),
        },
        None if !done.in_time => Error::WordTimeout { left_open },
        // the script itself did not run
        None => {
            let mut errors = done.errors.lines().map(str::trim).filter(|l| !l.is_empty());
            Error::WordFailed {
                message: errors.next().unwrap_or("no answer").into(),
            }
        }
    })
}

#[cfg(any(windows, test))]
const POWERSHELL: &str = include_str!("../scripts/word-pdf.ps1");
#[cfg(any(windows, test))]
const POWERSHELL_END: &str = include_str!("../scripts/word-end.ps1");
#[cfg(any(target_os = "macos", test))]
const JAVASCRIPT: &str = include_str!("../scripts/word-pdf.js");

#[cfg(any(windows, test))]
fn powershell(program: &Path, script: &str) -> Command {
    let mut command = Command::new(program);
    command
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"])
        .arg(script)
        // that of a newer PowerShell this program was started from hides the modules of this one
        .env_remove("PSModulePath");
    command
}

#[cfg(any(windows, test))]
fn powershell_pdf(program: &Path, docx: &Path, pdf: &Path) -> Command {
    let mut command = powershell(program, POWERSHELL);
    command
        .env("OPENSPECS_DOCX", docx)
        .env("OPENSPECS_PDF", pdf);
    command
}

/// Ends the Word the script named (« openspecs word <process id> <start time> ») if only `docx`
/// is in it.
#[cfg(any(windows, test))]
fn powershell_end(program: &Path, said: &str, docx: &Path) -> Option<Command> {
    let (id, start) = line(said, "word")?.split_once(' ')?;
    let mut command = powershell(program, POWERSHELL_END);
    command
        .env("OPENSPECS_WORD_ID", id)
        .env("OPENSPECS_WORD_START", start)
        .env("OPENSPECS_NAME", docx.file_stem()?);
    Some(command)
}

#[cfg(any(target_os = "macos", all(unix, test)))]
fn osascript(program: &Path, docx: &Path, pdf: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .args(["-l", "JavaScript", "-e", JAVASCRIPT])
        .args([docx, pdf]);
    command
}

#[cfg(windows)]
mod system {
    use super::*;
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    /// A program of Windows by its full path.
    fn system32(rel: &str) -> PathBuf {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        Path::new(&root).join("System32").join(rel)
    }

    fn quiet(mut command: Command) -> Command {
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }

    fn shell() -> PathBuf {
        system32(r"WindowsPowerShell\v1.0\powershell.exe")
    }

    /// The registry knows `Word.Application`; Word is not started for it.
    pub fn installed() -> bool {
        quiet(Command::new(system32("reg.exe")))
            .args(["query", r"HKCR\Word.Application\CLSID", "/ve"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }

    pub fn script(docx: &Path, pdf: &Path) -> Command {
        quiet(powershell_pdf(&shell(), docx, pdf))
    }

    /// Whether the Word the script started is gone.
    pub fn end_word(said: &str, docx: &Path) -> bool {
        let Some(command) = powershell_end(&shell(), said, docx) else {
            return false;
        };
        let log = docx.with_extension("end.log");
        let done = run(quiet(command), &log, Duration::from_secs(20));
        done.is_ok_and(|d| line(&d.said, "ended").is_some())
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::*;

    pub fn installed() -> bool {
        Path::new("/Applications/Microsoft Word.app").is_dir()
            || Command::new("/usr/bin/mdfind")
                .arg("kMDItemCFBundleIdentifier == 'com.microsoft.Word'")
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .is_ok_and(|o| !o.stdout.trim_ascii().is_empty())
    }

    pub fn script(docx: &Path, pdf: &Path) -> Command {
        osascript(Path::new("/usr/bin/osascript"), docx, pdf)
    }

    pub fn end_word(_said: &str, _docx: &Path) -> bool {
        false
    }
}

/// There is no Word for this system.
#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::*;

    pub fn installed() -> bool {
        false
    }
    pub fn script(_docx: &Path, _pdf: &Path) -> Command {
        Command::new("false")
    }
    pub fn end_word(_said: &str, _docx: &Path) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type Work = dyn Fn(&Path, &Path) -> Result<(), Error> + Send + Sync;
    struct Fake(WordState, Box<Work>);

    impl Converter for Fake {
        fn state(&self) -> WordState {
            self.0
        }
        fn limit(&self) -> Duration {
            Duration::from_secs(7)
        }
        fn convert(
            &self,
            docx: &Path,
            pdf: &Path,
            limit: Duration,
        ) -> Result<Vec<MissingFont>, Error> {
            assert_eq!(limit, self.limit());
            (self.1)(docx, pdf).map(|()| Vec::new())
        }
        fn no_pdf(&self, message: &str) -> Error {
            Error::BuiltinFailed {
                message: message.into(),
            }
        }
    }

    fn ready(work: impl Fn(&Path, &Path) -> Result<(), Error> + Send + Sync + 'static) -> Fake {
        Fake(WordState::Ready, Box::new(work))
    }

    fn is_empty(dir: &Path) -> bool {
        fs::read_dir(dir).unwrap().next().is_none()
    }

    #[test]
    fn the_work_folder_is_removed_after_success_failure_and_time_out() {
        let work = tempfile::tempdir().unwrap();
        let ok = ready(|docx, pdf| {
            assert_eq!(fs::read(docx).unwrap(), b"word");
            assert_eq!(docx.parent(), pdf.parent());
            fs::write(pdf, b"%PDF-1.7 x").unwrap();
            Ok(())
        });
        let pdf = to_pdf(&ok, b"word", work.path()).unwrap();
        assert_eq!(pdf.bytes, b"%PDF-1.7 x");
        assert!(is_empty(work.path()));
        for error in [
            Error::WordFailed {
                message: "x".into(),
            },
            Error::WordTimeout { left_open: true },
        ] {
            let given = error.clone();
            let fake = ready(move |_, pdf| {
                fs::write(pdf, b"%PDF half").unwrap();
                Err(given.clone())
            });
            assert_eq!(to_pdf(&fake, b"word", work.path()), Err(error));
            assert!(is_empty(work.path()));
        }
    }

    #[test]
    fn a_result_that_is_no_pdf_is_an_error() {
        let work = tempfile::tempdir().unwrap();
        let html = ready(|_, pdf| {
            fs::write(pdf, "<html>").unwrap();
            Ok(())
        });
        for fake in [html, ready(|_, _| Ok(()))] {
            let r = to_pdf(&fake, b"word", work.path());
            // the converter's own error, not that of Word
            assert!(matches!(r, Err(Error::BuiltinFailed { .. })), "{r:?}");
        }
        assert!(is_empty(work.path()));
    }

    #[test]
    fn absent_and_refused_give_different_errors_and_ask_nothing_of_word() {
        let work = tempfile::tempdir().unwrap();
        for (state, error) in [
            (WordState::Absent, Error::WordAbsent),
            (WordState::Refused, Error::WordRefused),
        ] {
            let fake = Fake(state, Box::new(|_, _| unreachable!()));
            assert_eq!(to_pdf(&fake, b"word", work.path()), Err(error));
        }
    }

    /// The script's own process ends; the Word it asked goes on, whatever it is doing.
    #[cfg(unix)]
    #[test]
    fn time_out_ends_the_script_and_does_not_kill_word() {
        let dir = tempfile::tempdir().unwrap();
        let mut script = Command::new("sh");
        script.args(["-c", "sleep 30 & echo $!; exec sleep 30"]);
        let start = Instant::now();
        let done = run(script, &dir.path().join("log"), Duration::from_millis(400)).unwrap();
        assert!(!done.in_time);
        assert!(start.elapsed() < Duration::from_secs(10));
        let word = done.said.trim();
        let kill = |signal: &str| Command::new("kill").args([signal, word]).status().unwrap();
        assert!(kill("-0").success(), "still there");
        kill("-9");
    }

    /// Only a Word the script named by process and start time is ended.
    #[test]
    fn a_word_that_was_not_named_is_not_ended() {
        let at = Path::new("powershell");
        let docx = Path::new("work/openspecs_1.docx");
        for said in ["openspecs error 1 x\n", "word 4242 1337\n"] {
            assert!(powershell_end(at, said, docx).is_none());
        }
        let command = powershell_end(at, "openspecs word 4242 1337\r\n", docx).unwrap();
        let mut env: Vec<_> = command
            .get_envs()
            .filter_map(|(k, v)| Some((k, v?)))
            .collect();
        env.sort();
        assert_eq!(
            env,
            [
                ("OPENSPECS_NAME".as_ref(), "openspecs_1".as_ref()),
                ("OPENSPECS_WORD_ID".as_ref(), "4242".as_ref()),
                ("OPENSPECS_WORD_START".as_ref(), "1337".as_ref())
            ]
        );
    }

    /// Programs that stand in for PowerShell and osascript print what they are given.
    #[cfg(unix)]
    #[test]
    fn a_path_with_a_space_an_apostrophe_and_an_accent_reaches_the_script_whole() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("l'été $(x) \"2\"");
        fs::create_dir(&folder).unwrap();
        let (docx, pdf) = (folder.join("a b.docx"), folder.join("a b.pdf"));
        let expected = format!("{}\n{}\n", docx.display(), pdf.display());
        // written by a program of its own: a file this one has open for writing cannot be started
        let program = |text: &str| {
            let path = dir.path().join("program");
            let write = r#"printf '#!/bin/sh\n%s\n' "$1" > "$2""#;
            let status = Command::new("sh")
                .args(["-c", write, "sh", text])
                .arg(&path)
                .status();
            assert!(status.unwrap().success());
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let log = dir.path().join("log");

        let env = program(r#"printf '%s\n' "$OPENSPECS_DOCX" "$OPENSPECS_PDF""#);
        let command = powershell_pdf(&env, &docx, &pdf);
        assert_eq!(command.get_args().last().unwrap(), POWERSHELL);
        assert_eq!(run(command, &log, LIMIT).unwrap().said, expected);

        let args = program(r#"shift 4; printf '%s\n' "$@""#);
        let command = osascript(&args, &docx, &pdf);
        assert_eq!(command.get_args().nth(3).unwrap(), JAVASCRIPT);
        assert_eq!(run(command, &log, LIMIT).unwrap().said, expected);
    }

    #[test]
    fn the_scripts_survive_a_command_line() {
        for script in [POWERSHELL, POWERSHELL_END] {
            assert!(script.is_ascii() && !script.contains('"'));
            assert!(script.len() < 20_000);
            // in the arguments of a method a comma separates them: `-f` would get the first value only
            let calls = script.lines().filter(|l| l.contains(".WriteLine("));
            assert!(calls.clone().count() > 0);
            assert!(
                calls
                    .clone()
                    .all(|l| !l.contains(" -f ") && !l.contains(','))
            );
        }
        assert!(JAVASCRIPT.is_ascii());
    }

    fn done(said: &str, errors: &str, in_time: bool) -> Done {
        Done {
            said: said.into(),
            errors: errors.into(),
            in_time,
        }
    }

    #[test]
    fn the_marked_line_of_a_script_is_its_result() {
        let failed = |m: &str| Err(Error::WordFailed { message: m.into() });
        let said = |s: &str| verdict(&done(s, "a warning", true), false);
        assert_eq!(
            said("noise\r\nopenspecs word 12 34\r\nopenspecs ok\r\nnoise"),
            Ok(())
        );
        assert_eq!(said("openspecs ok\nopenspecs left -1708 busy\n"), Ok(()));
        let french = "openspecs error -2146822 Le fichier\nok\n";
        assert_eq!(said(french), failed("Le fichier"));
        assert_eq!(said("ok\nopenspecs okay\n"), failed("a warning"));
        let shell = "\nAt line:1 char:2\nunexpected\n";
        assert_eq!(
            verdict(&done("", shell, true), false),
            failed("At line:1 char:2")
        );
        assert_eq!(verdict(&done("", "", true), false), failed("no answer"));
        let refused =
            "openspecs error -1743 Not authorized to send Apple events to Microsoft Word.";
        assert_eq!(said(refused), Err(Error::WordRefused));
        let slow = "openspecs error -1712 AppleEvent timed out.";
        assert_eq!(said(slow), Err(Error::WordTimeout { left_open: true }));
    }

    #[test]
    fn a_script_that_hangs_after_the_pdf_gives_the_pdf() {
        let hung = |said: &str, left| verdict(&done(said, "", false), left);
        assert_eq!(hung("openspecs word 12 34\nopenspecs ok\n", true), Ok(()));
        for left_open in [true, false] {
            let r = hung("openspecs word 12 34\n", left_open);
            assert_eq!(r, Err(Error::WordTimeout { left_open }));
        }
    }

    #[test]
    fn settings_are_changed_until_the_script_says_they_are_not() {
        assert!(!settings_changed("openspecs word 12 34\nopenspecs ok\n"));
        assert!(!settings_changed("openspecs unchanged\n"));
        assert!(settings_changed(
            "openspecs changed\r\nopenspecs word 12 34\r\n"
        ));
        assert!(settings_changed(
            "openspecs changed\nopenspecs ok\nopenspecs left busy\n"
        ));
        assert!(!settings_changed(
            "openspecs changed\nopenspecs ok\nopenspecs unchanged\n"
        ));
        // both words are those of the script, and it says the first before it changes anything
        let at = |text: &str| POWERSHELL.find(text).unwrap();
        assert!(at("Say 'changed'") < at("$word.DisplayAlerts = 0"));
        assert!(at("$word.AutomationSecurity = $security") < at("Say 'unchanged'"));
    }

    /// PowerShell gives nothing, and no error, for a property Word refuses: one function reads what
    /// decides if Word may be quit, and tests for that.
    #[test]
    fn word_is_looked_at_in_one_place_and_just_before_it_is_quit() {
        for read in [".Documents", ".ProtectedViewWindows", "= $word.Visible"] {
            assert_eq!(POWERSHELL.matches(read).count(), 1, "{read}");
        }
        assert!(
            !POWERSHELL.contains("foreach ($d in") && !POWERSHELL.contains("foreach ($list in")
        );
        let (before, _) = POWERSHELL.split_once("[void]$word.Quit()").unwrap();
        let lines: Vec<&str> = before.lines().rev().skip(1).map(str::trim).collect();
        assert_eq!(
            lines[..2],
            ["if ($look.InUse) { continue }", "$look = Get-Look"]
        );
    }

    #[test]
    fn changed_settings_are_told_once() {
        let word = Word::default();
        assert!(!word.take_changed());
        word.changed.store(true, Ordering::Relaxed);
        assert!(word.take_changed());
        assert!(!word.take_changed());
    }

    #[cfg(unix)]
    #[test]
    fn errors_are_kept_apart_from_what_a_script_says() {
        let dir = tempfile::tempdir().unwrap();
        let mut script = Command::new("sh");
        script.args(["-c", "echo openspecs ok >&2; echo said"]);
        let done = run(script, &dir.path().join("a.log"), LIMIT).unwrap();
        assert_eq!((&*done.said, &*done.errors), ("said\n", "openspecs ok\n"));
        assert!(verdict(&done, false).is_err());
    }

    #[test]
    fn old_work_folders_are_removed_and_nothing_else() {
        let work = tempfile::tempdir().unwrap();
        let id = |n: u8| format!("openspecs_{}", uuid::Uuid::from_bytes([n; 16]).simple());
        let hours = |n: u64| SystemTime::now() - Duration::from_secs(n * 3600);
        for (name, age) in [
            (id(1), 25),
            (id(2), 23),
            ("openspecs_mine".into(), 99),
            ("other".into(), 99),
        ] {
            let dir = work.path().join(name);
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join("a.docx"), "x").unwrap();
            // a folder can be opened for this on Unix only
            #[cfg(unix)]
            File::open(&dir).unwrap().set_modified(hours(age)).unwrap();
            #[cfg(windows)]
            let _ = hours(age);
        }
        // a file with the name of a folder
        let file = File::create(work.path().join(id(3))).unwrap();
        file.set_modified(hours(99)).unwrap();
        let pdf = ready(|_, pdf| {
            fs::write(pdf, b"%PDF").unwrap();
            Ok(())
        });
        to_pdf(&pdf, b"word", work.path()).unwrap();
        let there = |name: &str| work.path().join(name).exists();
        assert_eq!(there(&id(1)), cfg!(windows));
        assert!(there(&id(2)) && there("openspecs_mine") && there("other") && there(&id(3)));
    }

    #[test]
    fn a_second_conversion_waits_for_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let word = Word::default();
        thread::scope(|s| {
            let first = word.busy.lock().unwrap();
            let docx = dir.path().join("a.docx");
            let word = &word;
            let second = s.spawn(move || {
                // refused meanwhile: asks nothing of Word
                word.convert(&docx, Path::new("a.pdf"), Duration::from_secs(9))
            });
            thread::sleep(Duration::from_millis(200));
            assert!(!second.is_finished());
            word.refused.store(true, Ordering::Relaxed);
            drop(first);
            assert_eq!(second.join().unwrap(), Err(Error::WordRefused));
        });
    }

    #[test]
    fn a_refusal_holds_until_it_is_forgotten() {
        let word = Word::default();
        word.refused.store(true, Ordering::Relaxed);
        word.forget_refusal();
        assert_ne!(word.state(), WordState::Refused);
    }
}
