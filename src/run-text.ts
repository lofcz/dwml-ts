/**
 * The text of one run (`m:r`) as LaTeX that keeps its look: `m:nor` text stays text, letters keep
 * their style (`m:sty`, `m:scr`) and spaces keep their width. Used by the `exact` option.
 */
import { CHR, T } from './latex-dict';

/** What the run properties say about the letters of a run. */
export interface RunLook {
  /** `m:nor`: normal text, set upright and with its own spaces. */
  readonly text: boolean;
  /** `m:sty` (ST_Style): plain, bold, italic (default), bold italic. */
  readonly style: string;
  /** `m:scr` (ST_Script): roman, script, fraktur, double-struck, sans-serif, monospace. */
  readonly script: string;
  /** `w:b` and `w:i` of the run, which style normal text. */
  readonly bold: boolean;
  readonly italic: boolean;
  /** `w:color` as six hex digits. */
  readonly color?: string;
}

/** Function names LaTeX sets upright by itself. */
export const LATEX_FUNCTIONS: ReadonlySet<string> = new Set(
  (
    'arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd hom inf ker lg lim liminf ' +
    'limsup ln log max min Pr sec sin sinh sup tan tanh injlim projlim'
  ).split(' '),
);

const SCRIPTS: Record<string, string> = {
  'double-struck': '\\mathbb',
  script: '\\mathcal',
  fraktur: '\\mathfrak',
  'sans-serif': '\\mathsf',
  monospace: '\\mathtt',
};
const STYLES: Record<string, string> = { p: '\\mathrm', b: '\\mathbf', bi: '\\boldsymbol' };

/** Mathematical alphanumeric symbols: the first letter of each alphabet and what it stands for. */
const ALPHABETS: readonly (readonly [start: number, first: string, count: number, command: string])[] = [
  [0x1d400, 'A', 26, '\\mathbf'],
  [0x1d41a, 'a', 26, '\\mathbf'],
  [0x1d434, 'A', 26, ''],
  [0x1d44e, 'a', 26, ''],
  [0x1d468, 'A', 26, '\\boldsymbol'],
  [0x1d482, 'a', 26, '\\boldsymbol'],
  [0x1d49c, 'A', 26, '\\mathcal'],
  [0x1d4b6, 'a', 26, '\\mathcal'],
  [0x1d4d0, 'A', 26, '\\mathcal'],
  [0x1d4ea, 'a', 26, '\\mathcal'],
  [0x1d504, 'A', 26, '\\mathfrak'],
  [0x1d51e, 'a', 26, '\\mathfrak'],
  [0x1d538, 'A', 26, '\\mathbb'],
  [0x1d552, 'a', 26, '\\mathbb'],
  [0x1d56c, 'A', 26, '\\mathfrak'],
  [0x1d586, 'a', 26, '\\mathfrak'],
  [0x1d5a0, 'A', 26, '\\mathsf'],
  [0x1d5ba, 'a', 26, '\\mathsf'],
  [0x1d5d4, 'A', 26, '\\mathsf'],
  [0x1d5ee, 'a', 26, '\\mathsf'],
  [0x1d608, 'A', 26, '\\mathsf'],
  [0x1d622, 'a', 26, '\\mathsf'],
  [0x1d63c, 'A', 26, '\\mathsf'],
  [0x1d656, 'a', 26, '\\mathsf'],
  [0x1d670, 'A', 26, '\\mathtt'],
  [0x1d68a, 'a', 26, '\\mathtt'],
  [0x1d7ce, '0', 10, '\\mathbf'],
  [0x1d7d8, '0', 10, '\\mathbb'],
  [0x1d7e2, '0', 10, '\\mathsf'],
  [0x1d7ec, '0', 10, '\\mathsf'],
  [0x1d7f6, '0', 10, '\\mathtt'],
];
/** Letters of those alphabets that Unicode keeps in the letterlike block. */
const LETTERLIKE = new Map<string, readonly [command: string, letter: string]>();
for (const [command, letters] of [
  ['\\mathbb', 'ℂCℍHℕNℙPℚQℝRℤZ'],
  ['\\mathcal', 'ℬBℰEℱFℋHℐIℒLℳMℛRℯeℊgℴo'],
  ['\\mathfrak', 'ℭCℌHℑIℜRℨZ'],
  ['', 'ℎh'],
] as const) {
  const pairs = Array.from(letters);
  for (let index = 0; index < pairs.length; index += 2)
    LETTERLIKE.set(pairs[index]!, [command, pairs[index + 1]!]);
}

const GREEK_CAPITALS: Record<string, string> = {
  Γ: '\\Gamma ', Δ: '\\Delta ', Θ: '\\Theta ', Λ: '\\Lambda ', Ξ: '\\Xi ', Π: '\\Pi ',
  Σ: '\\Sigma ', Υ: '\\Upsilon ', Φ: '\\Phi ', Ψ: '\\Psi ', Ω: '\\Omega ',
};
/** Symbols the shared table leaves as their character; LaTeX has a command for each. */
const SYMBOLS: Record<string, string> = {
  '⟹': '\\Longrightarrow ', '⟸': '\\Longleftarrow ', '⟺': '\\Longleftrightarrow ', '⟶': '\\longrightarrow ',
  '⇌': '\\rightleftharpoons ', '⇄': '\\rightleftarrows ', '∠': '\\angle ', '△': '\\triangle ', '⊄': '\\not\\subset ',
  '∮': '\\oint ', '§': '\\S ',
};
/** Spaces by width; Word types them into runs. Marks without a drawing write nothing. */
const SPACES: Record<string, string> = {
  ' ': '\\ ', '\u00a0': '\\ ', '\u2002': '\\enspace ', '\u2003': '\\quad ', '\u2004': '\\;',
  '\u2005': '\\:', '\u205f': '\\:', '\u2006': '\\,', '\u2009': '\\,', '\u202f': '\\,', '\u200a': '',
  '\u200b': '', '\u2061': '', '\u2062': '', '\u2063': '', '\u2064': '',
};

function alphabetLetter(char: string): readonly [command: string, letter: string] | undefined {
  const known = LETTERLIKE.get(char);
  if (known) return known;
  const code = char.codePointAt(0)!;
  if (code < 0x1d400 || code > 0x1d7ff) return undefined;
  for (const [start, first, count, command] of ALPHABETS)
    if (code >= start && code < start + count)
      return [command, String.fromCodePoint(first.codePointAt(0)! + code - start)];
  return undefined;
}

const TEXT_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', $: '\\$', '%': '\\%', '&': '\\&', _: '\\_',
  '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
};
/** Text for `\text{…}`, with the characters LaTeX reads as markup escaped. */
export function escapeText(text: string): string {
  return Array.from(text.replace(/[\u200b\u2061-\u2064]/g, ''), (char) => TEXT_ESCAPES[char] ?? char).join('');
}

const MATH_ESCAPES: Record<string, string> = {
  '{': '\\{', '}': '\\}', '#': '\\#', $: '\\$', '%': '\\%', '&': '\\&', _: '\\_',
  '^': '\\hat{}', '~': '\\sim ', '\\': '\\backslash ',
};

export function exactRunText(source: string, look: RunLook): string {
  if (!source) return '';
  const colored = (latex: string) =>
    look.color && latex ? `\\textcolor{#${look.color}}{${latex}}` : latex;
  if (look.text) {
    const command = look.bold ? '\\textbf' : look.italic ? '\\textit' : '\\text';
    const text = escapeText(source);
    return text ? colored(`${command}{${text}}`) : '';
  }
  const command = SCRIPTS[look.script] ?? STYLES[look.style] ?? '';
  let out = '';
  let letters = '';
  let lettersCommand = '';
  const flush = () => {
    if (!letters) return;
    if (!lettersCommand) out += letters;
    else if (lettersCommand === '\\mathrm' && LATEX_FUNCTIONS.has(letters)) out += `\\${letters} `;
    // The math alphabets have no accented letters.
    else if (/[^\x20-\x7e]/.test(letters))
      out += `\\${/^\\(?:mathbf|boldsymbol)$/.test(lettersCommand) ? 'textbf' : 'text'}{${letters}}`;
    else out += `${lettersCommand}{${letters}}`;
    letters = '';
  };
  const chars = Array.from(source.normalize('NFC'));
  chars.forEach((char, index) => {
    const own = alphabetLetter(char);
    // Digits are upright in every style, so only bold and the other alphabets mark them.
    const styled = own?.[0] ?? (/\d/.test(char) && command === '\\mathrm' ? '' : command);
    const letter = own?.[1] ?? char;
    if (/^[A-Za-z\d]$/.test(letter) || (/^\p{Script=Latin}$/u.test(letter) && !own)) {
      if (letters && styled !== lettersCommand) flush();
      lettersCommand = styled;
      letters += letter;
      return;
    }
    flush();
    if (/^\p{M}$/u.test(char)) {
      // A mark in the text of a run belongs to the character before it.
      const mark = CHR[char];
      const previous = /(?:\\[A-Za-z]+(?:\{[^{}]*\})? ?|[^\\])$/u.exec(out)?.[0];
      if (mark && previous) {
        const base = previous.trim();
        out =
          out.slice(0, out.length - previous.length) +
          (char === '\u0338' ? `\\not${/^[A-Za-z]/.test(base) ? ' ' : ''}${base} ` : mark.replace(/\{\{\{0\}\}\}+$/, () => `{${base}}`));
      } else out += char;
      return;
    }
    // The bold alphabet has no Greek; LaTeX emboldens the symbol.
    if (/^\p{Script=Greek}$/u.test(char) && /^\\(?:mathbf|boldsymbol)$/.test(command)) {
      out += `\\boldsymbol{${(GREEK_CAPITALS[char] ?? T[char] ?? char).trim()}}`;
      return;
    }
    // A comma between digits is a decimal separator, not a list.
    if (char === ',' && /\d/.test(chars[index - 1] ?? '') && /\d/.test(chars[index + 1] ?? '')) out += '{,}';
    else if (char === '-' || char === '−') out += '-';
    else out += SPACES[char] ?? MATH_ESCAPES[char] ?? SYMBOLS[char] ?? GREEK_CAPITALS[char] ?? T[char] ?? char;
  });
  flush();
  return colored(out);
}
