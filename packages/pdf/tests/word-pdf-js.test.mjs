// scripts/word-pdf.js against a stand-in for Word on the Mac: which document it uses and
// closes, and when it quits Word. That the real Word understands the requests is for the trial on a
// Mac (examples/word_pdf.rs). No dependencies: `node --test tests/word-pdf-js.test.mjs`.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const SCRIPT = readFileSync(new URL('../scripts/word-pdf.js', import.meta.url), 'utf8');
const NAME = 'openspecs_1743';
const DOCX = `/tmp/l'été/${NAME}.docx`;
const PDF = `/tmp/l'été/${NAME}.pdf`;

/**
 * @typedef {object} Setup
 * @property {boolean} running
 * @property {string[]} [docs]
 * @property {{ at: string, error: number, times?: number }} [fail] `times`: how often it fails;
 *   always, without.
 * @property {string} [meanwhile]
 * @property {boolean} [window] Word shows a window without a document.
 * @property {boolean} [front] Word is the program in front.
 * @property {string} [hangs] The request that hangs: it ends when its time is up; without one the
 *   caller ends the script.
 * @property {number} [slow] Seconds one request takes.
 */

/** @param {Setup} setup */
function runWith({ running, docs = [], fail, meanwhile, window = false, front = false, slow = 0, hangs }) {
  const log = [];
  const open = [...docs];
  const asked = [];
  const printed = [];
  let now = 0;
  let failures = fail?.times ?? Infinity;
  const spend = (what, patience) => {
    if (!patience) throw new Error(`${what}: a request without a time limit`);
    if (what !== hangs) return;
    now += patience.timeout * 1000;
    throw Object.assign(new Error('timed out'), { errorNumber: -1712 });
  };
  const step = (what, patience) => {
    log.push(what);
    spend(what.split(' ')[0], patience);
    asked.push(patience.timeout);
    now += slow * 1000;
    if (fail && what.startsWith(fail.at) && failures-- > 0) throw Object.assign(new Error('from\nWord'), { errorNumber: fail.error });
  };
  /** Elements of Word: called, they are fetched. */
  const elements = (what, list) => (patience) => {
    spend(what, patience);
    return list();
  };
  const doc = (name) => ({
    name,
    tablesOfContents: Object.assign(elements('lists', () => ['list']), { 0: 'list' }),
    close: (o, patience) => {
      step(`close ${name} ${o.saving}`, patience);
      open.splice(open.indexOf(name), 1);
    },
  });
  const app = {
    running: () => running,
    launch: () => { log.push('launch'); running = true; },
    documents: Object.defineProperty(Object.assign(elements('documents', () => [...open]), { byName: (n) => doc(n) }), 'name', { value: elements('names', () => [...open]) }),
    windows: elements('windows', () => [...open, ...(window ? ['start'] : [])]),
    set displayAlerts(v) { log.push(v); },
    open: (path, o, patience) => {
      step(`open ${path} ${JSON.stringify(o)}`, patience);
      open.unshift(`${NAME}.docx`);
      if (meanwhile) open.unshift(meanwhile);
    },
    repaginate: (d, _, patience) => step(`repaginate ${d.name}`, patience),
    update: (list, _, patience) => step(`update ${list}`, patience),
    updatePageNumbers: (list, _, patience) => step(`numbers ${list}`, patience),
    saveAs: (d, o, patience) => {
      step(`save ${d.name} ${o.fileName} ${o.fileFormat}`, patience);
      open[open.indexOf(`${NAME}.docx`)] = `${NAME}.pdf`;
    },
    quit: (_, patience) => step('quit', patience),
  };
  const $ = Object.assign((text) => ({ dataUsingEncoding: () => text }), {
    NSFileHandle: { fileHandleWithStandardOutput: { writeData: (text) => printed.push(text) } },
    NSWorkspace: { sharedWorkspace: { frontmostApplication: { bundleIdentifier: { js: front ? 'com.microsoft.Word' : 'org.example.other' } } } },
  });
  const clock = { now: () => now };
  const run = new Function('Application', 'ObjC', 'Path', '$', 'delay', 'Date', `${SCRIPT}\nreturn run;`)(() => app, { import: () => {} }, String, $, () => {}, clock);
  return { result: run([DOCX, PDF]), log, open, asked, printed, seconds: now / 1000 };
}

describe('word-pdf.js', () => {
  it('starts Word, updates the contents list before the PDF, closes and quits', () => {
    const { result, log } = runWith({ running: false });
    assert.equal(result, 'openspecs ok');
    assert.deepEqual(log, [
      'launch', `open ${DOCX} {"readOnly":true,"addToRecentFiles":false,"confirmConversions":false}`,
      `repaginate ${NAME}.docx`, 'update list', `repaginate ${NAME}.docx`, 'numbers list',
      `save ${NAME}.docx ${PDF} format PDF`, `close ${NAME}.pdf no`, 'quit',
    ]);
  });

  it('a Word that was running keeps its documents, its settings and stays open', () => {
    const { result, log, open } = runWith({ running: true, docs: ['Document1'], meanwhile: 'other.docx' });
    assert.equal(result, 'openspecs ok');
    assert.deepEqual(open, ['other.docx', 'Document1']);
    assert.deepEqual(log.filter((l) => /^(launch|quit|alerts|close (?!openspecs))/.test(l)), []);
  });

  it('a Word it started stays when someone opened a document in it', () => {
    const { log, open } = runWith({ running: false, meanwhile: 'other.docx' });
    assert.deepEqual(open, ['other.docx']);
    assert.ok(!log.includes('quit'));
  });

  for (const use of [{ window: true }, { front: true }]) {
    it(`a Word it started stays when it is in use without a document: ${JSON.stringify(use)}`, () => {
      assert.ok(!runWith({ running: false, ...use }).log.includes('quit'));
    });
  }

  it('never changes a setting of Word: a script that is ended could not put it back', () => {
    for (const running of [true, false]) assert.deepEqual(runWith({ running }).log.filter((l) => l.startsWith('alerts')), []);
  });

  it('a document Word is too busy to close is asked again', () => {
    const { result, log, open } = runWith({ running: false, fail: { at: 'close', error: -1708, times: 2 } });
    assert.equal(result, 'openspecs ok');
    assert.deepEqual(open, []);
    assert.equal(log.at(-1), 'quit');
  });

  it('a document that does not close is told, and Word is not quit', () => {
    const { result, log } = runWith({ running: false, fail: { at: 'close', error: -1708 } });
    assert.equal(result, 'openspecs ok\nopenspecs left -1708 from Word');
    assert.ok(!log.includes('quit'));
  });

  it('all requests together stay within the 180 s the caller waits, with time to close', () => {
    const { result, log, asked } = runWith({ running: false, slow: 40 });
    assert.deepEqual(asked.slice(0, 4), [150, 110, 70, 30]);
    assert.match(result, /^openspecs error -1712 /);
    assert.equal(log.some((l) => l.startsWith('save')), false);
    assert.ok(asked.at(-1) <= 20);
    assert.ok(log.includes(`close ${NAME}.docx no`));
  });

  for (const hangs of ['names', 'lists', 'documents', 'windows', 'close', 'quit', 'save']) {
    it(`Word hangs at « ${hangs} »: the script ends before the caller ends it`, () => {
      const { result, seconds } = runWith({ running: false, hangs });
      assert.ok(seconds < 175);
      assert.match(result, /^openspecs (?:ok\nopenspecs left|error) -1712 /);
    });
  }

  it('says that the PDF is there before it closes anything, and only then', () => {
    assert.deepEqual(runWith({ running: false, hangs: 'quit' }).printed, ['openspecs ok\n']);
    assert.deepEqual(runWith({ running: false, hangs: 'save' }).printed, []);
  });

  it('a list that cannot be updated gives no PDF, and Word is left as it was', () => {
    const { result, log, open } = runWith({ running: true, docs: ['Document1'], fail: { at: 'update', error: -1708 } });
    assert.equal(result, 'openspecs error -1708 from Word');
    assert.equal(log.some((l) => l.startsWith('save')), false);
    assert.deepEqual(open, ['Document1']);
  });

  for (const running of [true, false]) {
    it(`refused by the system, Word running before: ${running}: nothing more is asked of Word`, () => {
      for (const at of ['open', 'save', 'close']) {
        const { result, log } = runWith({ running, fail: { at, error: -1743 } });
        assert.ok(result.includes('-1743 from Word'));
        assert.match(log.at(-1), new RegExp(`^${at}`));
      }
    });
  }
});
