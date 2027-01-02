// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the conformance cases cannot show: number format, open marks, gaps and block fields.
import { describe, expect, it } from 'vitest';
import { OpenMarkError, renderArticle } from '../src/render/article.ts';
import { openMarks } from '../src/render/document.ts';
import { formatNumber } from 'openspecs-core/render/format';
import { mdPlain, titleRuns } from 'openspecs-core/render/runs';
import { ArticleError } from 'openspecs-core/model/blocks';

const opts = { lang: 'fr', refs: new Map<string, string>(), articleId: 'cctb:1' };
const render = (body: string, o = opts) => renderArticle(`## Description {#scope}\n\n${body}\n`, o);
const gaps = (body: string) => render(body).gaps;

describe('formatNumber', () => {
  it.each<[string | number, string]>([
    ['1000', '1.000'], ['0.25', '0,25'], ['REI 60', 'REI 60'], ['1234567.50', '1.234.567,50'], ['-1000', '-1.000'],
    ['2.00', '2'], ['007', '7'], [' 12 ', '12'], ['1,5', '1,5'], ['', ''],
    ['1.000', '1.000'], ['1 000', '1.000'], ['1\u00a0000', '1.000'], ['1\u2009000', '1.000'], ['1\u202f000', '1.000'], ['1&nbsp;000', '1.000'],
    ['1.000.000', '1.000.000'], ['1234.567', '1.234,567'], ['1.234.567', '1.234.567'], ['00.035', '0,035'], ['1234.567.890', '1234.567.890'], ['1.5.000', '1.5.000'], ['00 035', '00 035'], ['2,5', '2,5'], ['2.5', '2,5'], ['1.25', '1,25'], ['1000,5', '1.000,5'], ['1.000,5', '1.000,5'],
    ['0.035', '0,035'], ['-0,035', '-0,035'], ['1,125', '1,125'], ['1.125', '1.125'], ['1.000,0', '1.000'], ['2,50', '2,50'],
    ['1.2.3', '1.2.3'], ['02.01.2027', '02.01.2027'], ['1,000.5', '1,000.5'], ['1,5.000', '1,5.000'], ['1.000 000', '1.000 000'],
    ['10 20', '10 20'], ['+5', '+5'], ['5.', '5.'], ['.5', '.5'], [1.125, '1,125'], [0.035, '0,035'], [1000, '1.000'], [0.25, '0,25'], [-2, '-2'],
    [1e-7, '0,0000001'], [1.5e21, '1.500.000.000.000.000.000.000'],
  ])('%j gives %j', (x, want) => expect(formatNumber(x)).toBe(want));
});

describe('titleRuns', () => {
  it('gives text, weight, script and address', () => {
    expect(titleRuns('**B<sub>fl</sub>** [x](https://a.be)')).toEqual([
      { text: 'B', bold: true, italic: false, script: '', address: '' },
      { text: 'fl', bold: true, italic: false, script: 'sub', address: '' },
      { text: ' ', bold: false, italic: false, script: '', address: '' },
      { text: 'x', bold: false, italic: false, script: '', address: 'https://a.be' },
    ]);
  });
  it('gives no run for an empty text', () => expect(titleRuns('')).toEqual([]));
});

describe('a bare address', () => {
  const read = (md: string) => titleRuns(md).map((r) => (r.address ? [r.text, r.address] : r.text));
  it.each<[string, (string | string[])[]]>([
    ['voir https://a.be&nbsp;: suite', ['voir ', ['https://a.be', 'https://a.be'], '\u00a0: suite']],
    ['https://a.be?a=1&b=2&amp;&quot;. x', [['https://a.be?a=1&b=2', 'https://a.be?a=1&b=2'], '&". x']],
    ['http://a.be/a&nbsp;b', [['http://a.be/a', 'http://a.be/a'], '\u00a0b']],
    ['http://a.be/a&eacute;b', [['http://a.be/aéb', 'http://a.be/aéb']]],
    ['http://&nbsp;x', ['http://\u00a0x']],
    ['https://a.be/\\{ref#k} x', [['https://a.be/{ref#k', 'https://a.be/{ref#k'], '} x']], // no construct opens
    ['https://a.be)\\%% x', [['https://a.be)%%', 'https://a.be)%%'], ' x']],
    ['https://a.be/%% c %% x', [['https://a.be/', 'https://a.be/'], ' x']],
  ])('%j', (md, want) => expect(read(md)).toEqual(want));
});

describe('blanks that are characters', () => {
  it('U+FEFF beside a sign is one, at the start of a file it is not printed', () => {
    expect(mdPlain("*'*\ufeff")).toBe("*'*\ufeff");
    expect(renderArticle('\ufeffabc', opts).blocks).toMatchObject([{ runs: [{ text: 'abc' }] }]);
    expect(renderArticle('\ufeff---\nid: a\n---\nabc', opts).blocks).toMatchObject([{ kind: 'para', runs: [{ text: 'abc' }] }]);
  });
  it('the title of a callout loses blanks and tabs only', () => {
    const title = (t: string) => (renderArticle(`> [!note]${t}\n> x`, opts).blocks[0] as { runs: { text: string }[] }).runs[0]!.text;
    expect(title(' \u00a0T\u00a0 \t')).toBe('\u00a0T\u00a0');
    expect(title(' a\u2028b')).toBe('a\u2028b');
  });
});

describe('open marks', () => {
  it('a heading between two rules at the start is Markdown, an empty block is front matter', () => {
    expect(renderArticle('---\n# T\n---\nx', opts).blocks.map((b) => b.kind)).toEqual(['rule', 'title', 'rule', 'para']);
    expect(renderArticle('---\n\n---\nx', opts).blocks.map((b) => b.kind)).toEqual(['para']);
  });
  it('stands behind a first block between lines that is no mapping', () => {
    expect(openMarks(new Map([['a/article.fr.md', '---\n{++x++} y\n---\n'], ['b/article.fr.md', '---\r\nid: a\r\n---\r\nx']])).map((m) => m.open)).toEqual([1]);
  });
  it.each([
    ['a mark', 'Le {++béton++} armé'],
    ['a mark with its author', 'Le {author="Editor"--béton--} armé'],
    ['a broken mark', 'Le {++béton armé'],
    ['a mark in a table', '| a | {>>vérifier<<} |'],
    ['a mark in a part that is not printed', ':::optional#x1 drop\n\n{==a==}\n\n:::'],
    ['a broken mark in a rubric that is not printed', 'a\n\n## Aide {#help}\n\n{~~a~~}'],
  ])('%s refuses the article', (_, body) => {
    expect(() => render(body)).toThrow(OpenMarkError);
  });
  it('is told before any other error of the text', () => {
    expect(() => renderArticle('Le {++béton++} armé', opts)).toThrow(OpenMarkError);
  });
  it('an escaped brace opens no mark, and front matter is no clause text', () => {
    const { blocks } = renderArticle('---\ntitle: "{++a++}"\n---\n\n## D {#scope}\n\na \\{++b++\\}\n', opts);
    expect(blocks[1]).toMatchObject({ runs: [{ text: 'a {++b++}' }] });
  });
});

describe('a text that cannot be read', () => {
  it.each(['{fill#f1: x', '{fill#f1}', '{ref#a b}'])('%s is refused, not printed', (body) => {
    expect(() => render(body)).toThrow(ArticleError);
  });
  it.each(['a } b', '{{x}}', '{note#n1: x}', '[[31.1'])('%s is ordinary text', (body) => {
    expect(render(body).blocks.slice(1)).toMatchObject([{ kind: 'para', runs: [{ text: body }] }]);
  });
  it('so are the attributes of a part', () => {
    expect(() => render(':::variant#v1 &\n\na\n\n:::')).toThrow(ArticleError);
  });
});

describe('gaps', () => {
  it('names the variants of a group with neither selection nor default', () => {
    expect(gaps(':::variant#v1\n\na\n\n:::\n\n:::variant#v2\n\nb\n\n:::')).toEqual([
      { code: 'VARIANT_UNSELECTED', article: 'cctb:1', detail: { rubric: 'scope', variants: 'v1, v2' } },
    ]);
  });
  it('reports each undecided choice, blank and property', () => {
    expect(gaps('{choice#c1: o1=a | o2=b} {fill#f1: x | unit=mm} {prop#p1: Masse | fill} {prop#p2: Classe | o1=A}')).toEqual(
      [['choice', 'c1'], ['fill', 'f1'], ['prop', 'p1'], ['prop', 'p2']]
        .map(([kind, id]) => ({ code: 'UNDECIDED', article: 'cctb:1', detail: { rubric: 'scope', kind, id } })),
    );
  });
  it('reports a property once when it is shown again, also when only the reference is printed', () => {
    expect(gaps('{prop#p1: Masse | fill} puis {prop#p1}').map((g) => g.detail.id)).toEqual(['p1']);
    expect(gaps('{prop#p1}\n\n## Aide {#help}\n\n{prop#p1: Masse | fill}')).toEqual([
      { code: 'UNDECIDED', article: 'cctb:1', detail: { rubric: 'scope', kind: 'prop', id: 'p1' } },
    ]);
  });
  it('tells once what prints as proposed: a default, or an optional part without an answer', () => {
    const body = '{choice#c1: o1=a* | o2=b} {choice#c2 sel=o2: o1=a* | o2=b} {prop#p1: Classe | o1=A*} {prop#p1}\n\n'
      + ':::variant#v1 default\n\n{choice#c3: o1=a*}\n\n:::\n\n:::variant#v2\n\n{choice#c4: o1=a*}\n\n:::\n\n'
      + ':::optional#x1\n\nb\n\n:::\n\n:::optional#x2 keep\n\nb\n\n:::\n\n:::optional#x4\n\n%% later %%\n\n:::\n\n:::optional#x3 drop\n\n{choice#c5: o1=a*}\n\n:::';
    const measure = '\n\n## Mesurage {#measure}\n\n- {measure#m1: a | unit=m2 | default}\n- {measure#m2: b | unit=m2}\n\n## Aide {#help}\n\n{choice#c6: o1=a*}';
    expect(gaps(body + measure)).toEqual([{ code: 'UNCONFIRMED', article: 'cctb:1', detail: { choice: 'c1, c3', prop: 'p1', variant: 'v1', optional: 'x1', measure: 'm1' } }]);
    expect(renderArticle(body, { ...opts, mode: 'base' }).gaps).toEqual([]);
  });
  it('says nothing of a decided value, a « … » of the text, nor of what is not printed', () => {
    expect(gaps('{choice#c1 sel=o1: o1=a* | o2=b} {fill#f1=0: x} {prop#p1: Masse | value=3} {choice#c2 sel=o1: o1=… | o2=b} …\n\n'
      + ':::optional#x1 drop\n\n{fill#f2: x}\n\n:::\n\n:::variant#v1 sel\n\na\n\n:::\n\n:::variant#v2\n\n{fill#f3: x}\n\n:::')).toEqual([]);
  });
});

describe('what is printed as code or as a key', () => {
  const codes = (body: string, refs = new Map<string, string>()) => render(body, { ...opts, refs }).gaps.map(({ code, detail }) => [code, Object.fromEntries(Object.entries(detail).filter(([k]) => k !== 'rubric'))]);
  const table = (cell: string) => `| Mur | ${cell} |\n| --- | --- |\n| a | b |`;

  const cell = (body: string, refs = new Map([['K', 'NBN 1']])) => {
    const { blocks, gaps } = render(table(body), { ...opts, refs });
    const [t] = blocks.slice(1);
    return [t?.kind === 'table' ? t.header[1]!.map((r) => r.text).join('') : t?.kind, gaps.length];
  };
  it.each([
    ['{choice#c2 sel=o1: o1=REI 60 \\| o2=REI 120}', 'REI 60'], ['{fill#f1=3: ép \\| unit=mm}', '3 mm'], ['{ref#K}', 'NBN 1'],
    ['[[CCTB 31.12#^b2]]', 'CCTB 31.12'], ['[[a\\|b]]', 'b'], ['\\{choice#c2: o1=a}', '{choice#c2: o1=a}'], ['{x}', '{x}'], ['[a](https://a.be)', 'a'],
  ])('in a table cell, %s prints %s', (source, want) => expect(cell(source)).toEqual([want, 0]));
  it('a construct that a bare pipe of a table cuts is refused', () => {
    expect(() => render(table('{choice#c2 sel=o1: o1=REI 60 | o2=REI 120}'))).toThrow(/in a table, write/);
  });

  it('a reference without a code, a property the article lacks', () => {
    expect(codes('{ref#NBN-ABSENT} {ref#K} {ref#E} {prop#zz}', new Map([['K', 'NBN 1'], ['E', '']]))).toEqual([
      ['REF_UNKNOWN', { key: 'NBN-ABSENT' }], ['REF_UNKNOWN', { key: 'E' }], ['PROP_UNKNOWN', { id: 'zz' }],
    ]);
  });
  it('a link to a note prints as its text, which is no gap', () => {
    const { blocks, gaps: none } = render('[[autre.fr#^b3]], [[CCTB 31.12.2^b2]], [[a#B#C]], [[#B]], [x](note.md), [y](<a b.md> "t"), [z](a b)');
    expect(blocks[1]).toMatchObject({ runs: [{ text: 'autre.fr, CCTB 31.12.2, a > B > C, B, x, y, [z](a b)' }] });
    expect(none).toEqual([]);
  });
  it('what cannot be printed is named, long text cut short', () => {
    expect(codes(`![[Note]]\n\nVoir ![[Note]] et $x^2$ <abbr>a</abbr>\n\n\`\`\`mermaid\ngraph\n\`\`\`\n\n$$\n${'x'.repeat(80)}\n$$`)).toEqual([
      ['NOT_PRINTED', { kind: 'embed', text: '![[Note]]' }], ['NOT_PRINTED', { kind: 'embed', text: '![[Note]]' }], ['NOT_PRINTED', { kind: 'math', text: '$x^2$' }],
      ['NOT_PRINTED', { kind: 'html', text: '<abbr>' }], ['NOT_PRINTED', { kind: 'code', text: 'mermaid' }], ['NOT_PRINTED', { kind: 'math', text: `$$ ${'x'.repeat(56)}…` }],
    ]);
  });
  it('nothing of what is not printed', () => {
    expect(codes(`:::optional#x1 drop\n\n{ref#A} {prop#zz} [[a]] ![a](b.png) c\n\n${table('{ref#A}')}\n\n:::`)).toEqual([]);
  });

  it.each([
    ['Texte ![a](../a.png) suite', ['../a.png']], ['![Plan [x]](a.png)', ['a.png']],
    ['- ![a](a.png) et ![b](b.png)', ['a.png', 'b.png']], [table('![a](a.png)'), ['a.png']], ['![a\nb](a.png)', ['a.png']],
  ])('an image printed as code is reported: %s', (body, files) => {
    expect(codes(body)).toEqual(files.map((src) => ['FIGURE_MISSING', { src, reason: 'inline' }]));
  });
  it.each(['![a](a.png)', '\\![a](a.png) x', '!\\[a](a.png) x', 'Attention ![1] et [x](https://a.be)', 'non![', '{fill#f1=1: voir ![a](a.png)}'])('%s is not', (body) => {
    expect(codes(body)).toEqual([]);
  });
});

describe('measurements in a project', () => {
  const line = (method: string) => `Code de mesurage : ${method}`;
  const printed = (md: string) => {
    const { blocks, gaps } = renderArticle(`## Mesurage {#measure}\n\n${md}\n`, opts);
    return [blocks.slice(1).map((b) => ('runs' in b ? b.runs.map((r) => r.text).join('') : b.kind)), gaps.map((g) => [g.code, g.detail.id])];
  };
  it('the one in use is one of those whose part prints', () => {
    const parts = (a: string) => `:::variant#v1\n\n- {measure#m1: A${a}}\n\n:::\n\n:::variant#v2 sel\n\n- {measure#m2: B}\n\n:::`;
    expect(printed(parts(' | default'))).toEqual([[line('B')], []]);
    expect(printed(parts(''))).toEqual([[line('B')], []]);
  });
  it('a default variant brings its measurement: a proposal', () => {
    const md = ':::variant#v1 default\n\nUn.\n\n:::\n\n:::variant#v2\n\nDeux.\n\n:::\n\n- {measure#m1: A | when=v2}\n- {measure#m2: B | when=v1}';
    expect(printed(md)).toEqual([['Un.', line('B')], [['UNCONFIRMED', undefined]]]);
  });
  it('what continues the item of one that is not in use goes with it, save the one in use', () => {
    expect(printed('- {measure#m1 sel: A}\n- {measure#m2: B}\n\n    Only for B\n\n    - too\n\nAll')).toEqual([[line('A'), 'All'], []]);
    expect(printed('- {measure#m1: A}\n    - {measure#m2 sel: B}')).toEqual([[line('B')], []]);
    expect(printed('- {measure#m1:}\n\n    Beside it')).toEqual([['Beside it'], []]);
  });
  it('two of one id: the first prints, and the gap says what is wrong', () => {
    expect(printed('- {measure#m1: A}\n- {measure#m1: B}')).toEqual([[line('A')], [['MEASURE_REPEATED', 'm1']]]);
  });
  const article = (...items: string[]) => renderArticle(`## Mesurage {#measure}\n\n${items.map((x) => `- ${x}`).join('\n')}\n`, opts).gaps.map((g) => [g.code, g.detail.kind, g.detail.id]);
  it('several, none selected nor proposed, are a decision left open', () => {
    expect(article('{measure#m1: a | unit=m2}', '{measure#m2: b}')).toEqual([['UNDECIDED', 'measure', 'm1']]);
    expect(article('{measure#m1: a}', '{measure#m2 sel: b}')).toEqual([]);
    expect(article('{measure#m1: a}', '{measure#m2: b | default}')).toEqual([['UNCONFIRMED', undefined, undefined]]);
    expect(article('{measure#m1: a}')).toEqual([]);
  });
});

describe('reading time', () => {
  it.each(['*', '_', '~~', '==', '[', '![', '[[', '](', '[a](', '[a](b "', '<', '<a ', '<!--', '<?', '`', '`a``', '$', '$a ', '$$', '&', '&amp', 'h', 'https://a', 'https://a)', '\\', '%%', '<sub>', '</sub>', '<b>', '</b>', '*a_', ' \n', 'a\n', '[^1]', '[a][', '|'])(
    'of %j over and over grows with the text', (sign) => {
      const start = performance.now();
      titleRuns(sign.repeat(200_000 / sign.length));
      expect(performance.now() - start).toBeLessThan(1500);
    });
  it('mdPlain keeps the text only', () => expect(mdPlain('*a* **b** `c` ==d== ~~e~~ &lt;')).toBe('a b c d e <'));
});

describe('blocks', () => {
  it('a heading holds its level and rubric', () => {
    expect(renderArticle('## A {#scope}\n\n### B {#scope.remarks}\n', opts).blocks).toMatchObject([
      { kind: 'heading', level: 2, rubric: 'scope' }, { kind: 'heading', level: 3, rubric: 'scope.remarks' },
    ]);
  });
  it('a block holds the lists and quotes around it, a quote one object for all its blocks', () => {
    const { blocks } = render('> [!warning] T\n> a\n>\n> 3) b\n>\n>    > c\n\nd');
    const [, head, a, b, c, d] = blocks;
    expect([head, a, b, c, d].map((x) => [x!.kind, x!.depth, x!.frames?.map((f) => f.callout)])).toEqual([
      ['callout', undefined, ['warning']], ['para', undefined, ['warning']], ['item', undefined, ['warning']], ['para', 1, ['warning', null]], ['para', undefined, undefined],
    ]);
    expect(b).toMatchObject({ label: '3)', task: null });
    expect(c!.frames![0]).toBe(a!.frames![0]);
  });
  it('the width of a figure is the one Obsidian reads', () => {
    expect(render('![Plan|300](a.png)\n\n![[b.png|200x100]]\n\n![[c.png|Coupe]]\n\n![300](d.png)\n\n![Plan 3](e (1).png)').blocks.slice(1)).toEqual([
      { kind: 'figure', src: 'a.png', alt: 'Plan', width: 300 }, { kind: 'figure', src: 'b.png', alt: '', width: 200 },
      { kind: 'figure', src: 'c.png', alt: 'Coupe' }, { kind: 'figure', src: 'd.png', alt: '', width: 300 }, { kind: 'para', runs: [expect.objectContaining({ text: '![Plan 3](e (1).png)' })] },
    ]);
  });
  it('reads CRLF as LF', () => {
    const md = '---\nid: a\n---\n\n## D {#scope}\n\na\nb ^b1\n\n| x |\n|---|\n| y |\n';
    expect(renderArticle(md.replaceAll('\n', '\r\n'), opts)).toEqual(renderArticle(md, opts));
  });
});

describe('rows of a table', () => {
  const rows = (md: string) => renderArticle(md, opts).blocks.flatMap((b) => (b.kind === 'table' ? [b.header, ...b.rows] : [])).map((r) => r.map((c) => c.map((x) => x.text).join('')));
  it('the delimiter row goes, a row of dashes is text', () => {
    expect(rows('| a | b |\n| - | - |\n| - | - |\n| | |\n| 1 | 2 |\n')).toEqual([['a', 'b'], ['-', '-'], ['1', '2']]);
    expect(rows('| --- | --- |\n| a | b |\n')).toEqual([['a', 'b']]);
    expect(rows('| - | - |\n| - | :-: |\n| a | b |\n')).toEqual([['-', '-'], ['a', 'b']]);
  });
});
