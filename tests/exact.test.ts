import { describe, expect, it } from '@rstest/core';
import { ommlToLatex } from '../src/index';

const wrap = (inner: string) =>
  `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${inner}</m:oMath>`;
const run = (text: string, properties = '') => `<m:r>${properties}<m:t xml:space="preserve">${text}</m:t></m:r>`;
const style = (value: string) => `<m:rPr><m:sty m:val="${value}"/></m:rPr>`;
const normal = '<m:rPr><m:nor/></m:rPr>';
const exact = (inner: string) => ommlToLatex(wrap(inner), { exact: true });
const plain = (inner: string) => ommlToLatex(wrap(inner));

describe('exact output', () => {
  it.each([
    ['normal text keeps its spaces', run('10') + run(' cm', normal), '10\\text{ cm}'],
    ['characters with a meaning in LaTeX', run('50 % & {a}_b', normal), '\\text{50 \\% \\& \\{a\\}\\_b}'],
    ['upright letters', run('Mg', style('p')), '\\mathrm{Mg}'],
    ['a function name', run('sin', style('p')) + run('x'), '\\sin x'],
    ['bold and bold italic', run('v', style('b')) + run('F', style('bi')), '\\mathbf{v}\\boldsymbol{F}'],
    ['an alphabet by property', run('R', '<m:rPr><m:scr m:val="double-struck"/></m:rPr>'), '\\mathbb{R}'],
    ['an alphabet by character', run('ℝ𝕀𝒜𝐱'), '\\mathbb{RI}\\mathcal{A}\\mathbf{x}'],
    ['upright accented letters', run('č', style('p')), '\\text{č}'],
    ['bold accented letters', run('ý', style('b')), '\\textbf{ý}'],
    ['a decimal comma, a list comma', run('3,14') + run('a,b'), '3{,}14a,b'],
    ['spaces by width', run('a\u2009b\u2003c d'), 'a\\,b\\quad c\\ d'],
    ['a color', run('x', '<w:rPr><w:color w:val="C00000"/></w:rPr>'), '\\textcolor{#C00000}{x}'],
    ['bold Greek', run('α', style('bi')) + run('Δ', style('b')), '\\boldsymbol{\\alpha}\\boldsymbol{\\Delta}'],
    [
      'text of a slide',
      run('t', '<m:rPr><m:nor/></m:rPr><a:rPr b="1"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:rPr>'),
      '\\textcolor{#C00000}{\\textbf{t}}',
    ],
    ['arrows and signs with a command', run('A⇌B⟹∠C'), 'A\\rightleftharpoons B\\Longrightarrow \\angle C'],
    ['a struck relation', run('⊥\u0338'), '\\not\\perp'],
    ['a script on a word', `<m:sSup><m:e>${run('cm', normal)}</m:e><m:sup>${run('3')}</m:sup></m:sSup>`, '\\text{cm}^{3}'],
    ['a script on a number', `<m:sSup><m:e>${run('12')}</m:e><m:sup>${run('2')}</m:sup></m:sSup>`, '{12}^{2}'],
    ['a function applied', `<m:func><m:fName>${run('cos', style('p'))}</m:fName><m:e>${run('x')}</m:e></m:func>`, '\\cos x'],
    ['another function name', `<m:func><m:fName>${run('tg', style('p'))}</m:fName><m:e>${run('x')}</m:e></m:func>`, '\\operatorname{tg}x'],
    ['a wide accent', `<m:acc><m:accPr><m:chr m:val="\u20d7"/></m:accPr><m:e>${run('AB')}</m:e></m:acc>`, '\\overrightarrow{AB}'],
    [
      'an aligned pair of columns',
      '<m:m><m:mPr><m:cGpRule m:val="3"/><m:cGp m:val="0"/><m:mcs><m:mc><m:mcPr><m:mcJc m:val="right"/></m:mcPr></m:mc><m:mc><m:mcPr><m:mcJc m:val="left"/></m:mcPr></m:mc></m:mcs></m:mPr>' +
        `<m:mr><m:e>${run('a')}</m:e><m:e>${run('=b')}</m:e></m:mr></m:m>`,
      '\\begin{aligned}a&=b\\end{aligned}',
    ],
  ])('%s', (_name, omml, latex) => {
    expect(exact(omml)).toBe(latex);
  });
});

it('asks for the theme colors of a slide', () => {
  const colored = wrap(run('x', '<a:rPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr>'));
  expect(ommlToLatex(colored, { exact: true, schemeColor: (name) => (name === 'accent1' ? '4472C4' : undefined) })).toBe(
    '\\textcolor{#4472C4}{x}',
  );
  expect(ommlToLatex(colored, { exact: true })).toBe('x');
});

describe('fences with a name of their own', () => {
  const matrix = (justification: string, rows: string[][]) =>
    `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${rows[0]!.length}"/><m:mcJc m:val="${justification}"/></m:mcPr></m:mc></m:mcs></m:mPr>${rows
      .map((row) => `<m:mr>${row.map((cell) => `<m:e>${run(cell)}</m:e>`).join('')}</m:mr>`)
      .join('')}</m:m>`;
  const fenced = (left: string, right: string, content: string) =>
    `<m:d><m:dPr><m:begChr m:val="${left}"/><m:endChr m:val="${right}"/></m:dPr><m:e>${content}</m:e></m:d>`;
  const square = matrix('center', [['a', 'b'], ['c', 'd']]);
  const stack = `<m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num>${run('n')}</m:num><m:den>${run('k')}</m:den></m:f>`;

  it.each([
    ['cases with one column', fenced('{', '', matrix('left', [['a'], ['b']])), '\\begin{cases}a\\\\b\\end{cases}'],
    ['cases with conditions', fenced('{', '', matrix('left', [['a', 'b'], ['c', 'd']])), '\\begin{cases}a&b\\\\c&d\\end{cases}'],
    ['round', fenced('(', ')', square), '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}'],
    ['square', fenced('[', ']', square), '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}'],
    ['bars', fenced('|', '|', square), '\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}'],
    ['double bars', fenced('‖', '‖', square), '\\begin{Vmatrix}a&b\\\\c&d\\end{Vmatrix}'],
    ['a binomial', fenced('(', ')', stack), '\\binom{n}{k}'],
  ])('%s', (_name, omml, latex) => {
    expect(exact(omml)).toBe(latex);
  });

  it('only when the matrix fills the fence', () => {
    expect(exact(fenced('(', ')', square + run('x')))).toBe('\\left(\\begin{matrix}a&b\\\\c&d\\end{matrix}x\\right)');
    expect(exact(fenced('{', '', matrix('left', [['a', 'b', 'c']])))).toBe('\\left\\{\\begin{array}{lll}a&b&c\\end{array}\\right.');
  });

  it('not without `exact`', () => {
    expect(plain(fenced('(', ')', square))).toContain('\\left(');
  });
});

describe('structures', () => {
  const accent = (mark: string) => `<m:acc><m:accPr><m:chr m:val="${mark}"/></m:accPr><m:e>${run('x')}</m:e></m:acc>`;
  const group = (chr: string, pos: string, justification: string) =>
    `<m:groupChr><m:groupChrPr><m:chr m:val="${chr}"/><m:pos m:val="${pos}"/><m:vertJc m:val="${justification}"/></m:groupChrPr><m:e>${run('t')}</m:e></m:groupChr>`;
  it.each([
    ['caron', accent('\u030c'), '\\check{x}'],
    ['ring', accent('\u030a'), '\\mathring{x}'],
    ['an accent named by its spacing form', accent('ˊ'), '\\acute{x}'],
    ['a mark without a command', accent('☆'), '\\overset{☆}{x}'],
    ['epsilon and phi forms', run('εϵφϕ'), '\\varepsilon \\epsilon \\varphi \\phi'],
    ['text over an arrow', group('→', 'bot', 'bot'), '\\xrightarrow{t}'],
    ['text under an arrow', group('→', 'top', 'top'), '\\xrightarrow[t]{}'],
    ['an arrow over text', group('→', 'top', 'bot'), '\\overset{\\rightarrow }{t}'],
    ['signs of divisibility as delimiters', `<m:d><m:dPr><m:begChr m:val="∣"/><m:endChr m:val="∥"/></m:dPr><m:e>${run('x')}</m:e></m:d>`, '\\left|x\\right\\Vert'],
    ['the default group character', `<m:groupChr><m:e>${run('t')}</m:e></m:groupChr>`, '\\underbrace{t}'],
    [
      'text under a brace',
      `<m:limLow><m:e><m:groupChr><m:e>${run('t')}</m:e></m:groupChr></m:e><m:lim>${run('n')}</m:lim></m:limLow>`,
      '\\underbrace{t}_{n}',
    ],
    [
      'text under and over an arrow',
      `<m:limLow><m:e>${group('→', 'bot', 'bot')}</m:e><m:lim>${run('p')}</m:lim></m:limLow>`,
      '\\xrightarrow[p]{t}',
    ],
    ['a limit under another base', `<m:limLow><m:e>${run('A')}</m:e><m:lim>${run('n')}</m:lim></m:limLow>`, '\\underset{n}{A}'],
    [
      'a function with its own parentheses',
      `<m:func><m:fName>${run('sin')}</m:fName><m:e><m:d><m:e>${run('x')}</m:e></m:d></m:e></m:func>`,
      '\\sin\\left(x\\right)',
    ],
    [
      'a script on a scripted base',
      `<m:sSup><m:e><m:sSub><m:e>${run('x')}</m:e><m:sub>${run('1')}</m:sub></m:sSub></m:e><m:sup>${run('2')}</m:sup></m:sSup>`,
      '{x_{1}}^{2}',
    ],
    [
      'columns with their own justification',
      '<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="2"/><m:mcJc m:val="right"/></m:mcPr></m:mc><m:mc><m:mcPr><m:mcJc m:val="left"/></m:mcPr></m:mc></m:mcs></m:mPr>' +
        `<m:mr><m:e>${run('1')}</m:e><m:e>${run('2')}</m:e><m:e>${run('3')}</m:e></m:mr></m:m>`,
      '\\begin{array}{rrl}1&2&3\\end{array}',
    ],
    ['a strike', `<m:borderBox><m:borderBoxPr><m:hideTop/><m:hideBot/><m:hideLeft/><m:hideRight/><m:strikeBLTR/></m:borderBoxPr><m:e>${run('x')}</m:e></m:borderBox>`, '\\cancel{x}'],
    ['a phantom without width', `<m:phant><m:phantPr><m:show m:val="0"/><m:zeroWid/></m:phantPr><m:e>${run('x')}</m:e></m:phant>`, '\\vphantom{x}'],
    ['a sum without limits', `<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/><m:subHide/><m:supHide/></m:naryPr><m:sub/><m:sup/><m:e>${run('x')}</m:e></m:nary>`, '\\sum x'],
  ])('%s', (_name, omml, latex) => {
    expect(plain(omml)).toBe(latex);
  });
});
