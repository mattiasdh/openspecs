// Asks Microsoft Word for Mac for the PDF of a Word file. Run by src/word_pdf.rs as the text of
// `osascript -l JavaScript -e`, with the two paths as arguments. Gives "openspecs ok" or
// "openspecs error <number> <message>", then "openspecs left <number> <message>" when our document
// may still be open. "openspecs ok" is also printed as soon as the PDF is there: if Word hangs after
// that and the program that runs this script ends it, the PDF counts.
//
// The Mac has one Word for everybody: the document is looked up by its name, which no other has,
// before each step, never as "the active document"; no setting of Word is changed; Word is closed
// only when it was started here, holds no document, shows no window and is not in front. After the
// system refuses the control of Word nothing more is asked of it: what is open in it is unknown.

/* global Application, ObjC, Path, $, delay */
// eslint-disable-next-line no-unused-vars
function run([docx, pdf]) {
  const id = 'com.microsoft.Word';
  const name = docx.split('/').pop();
  const unique = name.replace(/\.docx$/, '');
  const word = Application(id);
  const wasRunning = word.running();

  // The caller ends this script after 180 s: 150 for the PDF and 20 for closing, all requests together.
  // Each request to Word gets what is left; without that the system waits 2 minutes for each.
  let end = Date.now() + 150000;
  const patience = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left <= 0) throw Object.assign(new Error('Word took too long'), { errorNumber: -1712 });
    return { timeout: left };
  };

  /** Our document, or null. Saved as PDF, it can have the name of the PDF. */
  const ours = () => {
    const found = word.documents.name(patience()).find((n) => String(n).includes(unique));
    return found ? word.documents.byName(found) : null;
  };
  const opened = () => {
    for (let i = 0; i < 40; i += 1) {
      const doc = ours();
      if (doc) return doc;
      delay(0.5);
    }
    throw new Error('Word did not open the document');
  };
  const inFront = () => {
    ObjC.import('AppKit');
    return $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js === id;
  };

  const say = (text) => {
    try {
      $.NSFileHandle.fileHandleWithStandardOutput.writeData($(`${text}\n`).dataUsingEncoding($.NSUTF8StringEncoding));
    } catch {
      // it is also what this script gives at its end
    }
  };

  const told = (e) => `${e.errorNumber || 0} ${String(e.message || e).replace(/\s+/g, ' ')}`;
  const refused = (e) => e.errorNumber === -1743 || e.errorNumber === -1744;

  let result = 'openspecs ok';
  try {
    if (!wasRunning) {
      word.launch(); // in the background, without an empty document
      for (let i = 0; i < 60 && !word.running(); i += 1) delay(0.5);
      delay(1);
    }
    word.open(Path(docx), { readOnly: true, addToRecentFiles: false, confirmConversions: false }, patience());
    opened();
    word.repaginate(ours(), {}, patience());
    const lists = ours().tablesOfContents(patience()).length;
    for (let i = 0; i < lists; i += 1) word.update(ours().tablesOfContents[i], {}, patience());
    // the list itself takes pages: now that it has its full length, the numbers are final
    word.repaginate(ours(), {}, patience());
    for (let i = 0; i < lists; i += 1) word.updatePageNumbers(ours().tablesOfContents[i], {}, patience());
    word.saveAs(ours(), { fileName: pdf, fileFormat: 'format PDF', addToRecentFiles: false }, patience());
    say(result);
  } catch (e) {
    result = `openspecs error ${told(e)}`;
    if (refused(e)) return result;
  }

  end = Date.now() + 20000;
  for (let i = 1; ; i += 1) {
    if (!word.running()) return result; // a request would start it again
    try {
      const doc = ours();
      if (doc) doc.close({ saving: 'no' }, patience());
      const empty = () => word.documents(patience()).length === 0 && word.windows(patience()).length === 0;
      if (!wasRunning && empty() && !inFront()) word.quit({}, patience());
      return result;
    } catch (e) {
      // busy, perhaps: a few times more
      if (i === 5 || Date.now() >= end || refused(e)) return `${result}\nopenspecs left ${told(e)}`;
      delay(1);
    }
  }
}
