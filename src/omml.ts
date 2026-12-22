/**
 * OMML (Office Math Markup Language) -> LaTeX converter.
 *
 * Port of the Python `dwml` library (Apache-2.0, (c) xiilei) to TypeScript,
 * with 100% output fidelity on the reference fixtures. Namespace handling is
 * prefix-agnostic (matches by local name), and unknown constructs degrade to
 * their concatenated text content instead of throwing.
 *
 * The conversion operates directly on txml `TNode`s (see https://github.com/TobiasNickel/tXml),
 * which PPTist already ships, so a caller can pass already-parsed nodes in
 * without a DOM and without re-parsing.
 */

import { decodeXML } from 'entities';
import type { TNode } from 'txml/txml';
import { unicodeToMathLatex } from './latex-encode';
import { LATEX_FUNCTIONS, exactRunText, type RunLook } from './run-text';
import {
  CHARS,
  CHR,
  CHR_BO,
  CHR_DEFAULT,
  POS,
  POS_DEFAULT,
  F,
  F_DEFAULT,
  F_SMALL,
  T,
  FUNC,
  D,
  D_DEFAULT,
  BORDER_BOX,
  PHANT,
  RAD,
  RAD_DEFAULT,
  ARR,
  LIM_FUNC,
  LIM_TO,
  LIM_UPP,
  M,
  BRK,
  BLANK,
  BACKSLASH,
  ALN,
  FUNC_PLACE,
} from './latex-dict';

/** Options accepted by the conversion entry points. */
export interface OmmlToLatexOptions {
  /** Called once per element local-name the converter had to degrade. */
  onUnsupported?: (localName: string) => void;
  /**
   * Write what the formula shows, for a formula that is edited or typeset again: normal text as
   * `\text{…}`, letter styles and alphabets (`\mathrm`, `\mathbf`, `\mathbb`, …), colors, spaces,
   * wide accents, and functions without parentheses of their own. Off by default, which keeps
   * the output of Python dwml.
   */
  exact?: boolean;
  /** The six hex digits of a theme color of a slide (`a:schemeClr`), such as `accent1`. For `exact`. */
  schemeColor?: (name: string) => string | undefined;
}

const VAL_SUFFIX = 'val';

/** Local name of a tag: strips any namespace prefix (`m:oMath` -> `oMath`). */
export function localName(tagName: string): string {
  const idx = tagName.indexOf(':');
  return idx === -1 ? tagName : tagName.slice(idx + 1);
}

function isElement(node: TNode | string): node is TNode {
  return typeof node !== 'string';
}

/**
 * Concatenated text content of a node (the "never throw" degradation target).
 */
export function textContent(node: TNode): string {
  let out = '';
  for (const child of node.children) {
    out += typeof child === 'string' ? decodeXML(child) : textContent(child);
  }
  return out;
}

/**
 * Python's `str.format`-style substitution for the small set of templates
 * used by dwml's latex_dict: `{0}` positional and `{name}` named, with `{{`
 * and `}}` escaped braces.
 */
function pyFormat(template: string, positional: string[] = [], named: Record<string, string> = {}): string {
  let out = '';
  let i = 0;
  const n = template.length;
  while (i < n) {
    const ch = template[i]!;
    if (ch === '{') {
      if (template[i + 1] === '{') {
        out += '{';
        i += 2;
        continue;
      }
      const close = template.indexOf('}', i + 1);
      if (close === -1) {
        out += ch;
        i += 1;
        continue;
      }
      const field = template.slice(i + 1, close);
      if (/^\d+$/.test(field)) {
        out += positional[Number(field)] ?? '';
      } else {
        out += named[field] ?? '';
      }
      i = close + 1;
      continue;
    }
    if (ch === '}' && template[i + 1] === '}') {
      out += '}';
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Escape LaTeX-special characters, matching dwml's `escape_latex`:
 * `\\` is first collapsed to `\`, then any CHARS member not preceded by a
 * backslash is prefixed with a backslash.
 */
export function escapeLatex(strs: string): string {
  const collapsed = strs.split('\\\\').join('\\');
  let out = '';
  let last: string | null = null;
  for (const c of collapsed) {
    if (CHARS.includes(c) && last !== BACKSLASH) {
      out += BACKSLASH + c;
    } else {
      out += c;
    }
    last = c;
  }
  return out;
}

/**
 * Lookup a key in a symbol store. `null`/`undefined` key returns `default`;
 * otherwise returns the store value if present, else the key itself
 * (mirrors dwml's `get_val`). An empty `store` means "no store" -> key.
 */
function getVal(
  key: string | undefined,
  def?: string,
  store?: Record<string, string>,
): string | undefined {
  if (key !== undefined) {
    if (!store) return key;
    return store[key] !== undefined ? store[key] : key;
  }
  return def;
}

/** `m:chr` of a group character that names none (ECMA-376 Part 1, 22.1.2.20). */
const DEFAULT_GROUP_CHARACTER = '\u23df';

type ProcessedChild = { stag: string; value: unknown; node: TNode };

/**
 * Interpret an ST_OnOff value (§7.1.3.9). OMML emits `on`/`off` or `1`/`0`.
 * `undefined` means "not specified" and returns `def`.
 */
function isOn(val: string | undefined, def = false): boolean {
  if (val === undefined) return def;
  const v = val.toLowerCase();
  return v === 'on' || v === '1' || v === 'true';
}

/** Value tags that contribute to a `*Pr` element's attribute dictionary. */
const PR_VAL_TAGS = new Set([
  'chr',
  'pos',
  'begChr',
  'endChr',
  'sepChr',
  'type',
  'show',
  'smallFrac',
  'limLoc',
  'intLim',
  'naryLim',
  'mcJc',
  'degHide',
  'vertJc',
  'subHide',
  'supHide',
  'zeroWid',
  'zeroAsc',
  'zeroDesc',
  'hideTop',
  'hideBot',
  'hideLeft',
  'hideRight',
  'strikeH',
  'strikeV',
  'strikeBLTR',
  'strikeTLBR',
  'cGpRule',
  'cGp',
]);
/** On/off properties: a bare element is on. */
const ON_OFF_TAGS = new Set([
  'show', 'smallFrac', 'degHide', 'subHide', 'supHide', 'zeroWid', 'zeroAsc', 'zeroDesc', 'hideTop',
  'hideBot', 'hideLeft', 'hideRight', 'strikeH', 'strikeV', 'strikeBLTR', 'strikeTLBR',
]);

/** Property element (`accPr`, `dPr`, `barPr`, ...) — attributes + inner text. */
class Pr {
  text = '';
  private attrs: Record<string, string | undefined> = {};

  constructor(elm: TNode, conv: Converter) {
    for (const child of elm.children) {
      if (!isElement(child)) continue;
      const stag = localName(child.tagName);
      if (stag === 'brk') {
        this.attrs['brk'] = BRK;
        this.text += BRK;
      } else if (PR_VAL_TAGS.has(stag)) {
        this.attrs[stag] = getAttr(child, VAL_SUFFIX) ?? (ON_OFF_TAGS.has(stag) ? '1' : undefined);
      }
    }
    void conv;
  }

  get(name: string): string | undefined {
    return this.attrs[name];
  }
}

/** Get an attribute by local name (`m:val` / `val` / any re-prefix). */
function getAttr(node: TNode, attrLocal: string): string | undefined {
  for (const key of Object.keys(node.attributes)) {
    if (localName(key) === attrLocal) {
      const v = node.attributes[key];
      return v === null || v === undefined ? undefined : v;
    }
  }
  return undefined;
}

/**
 * Depth-first search for the first descendant element with the given local
 * name, returning its `attrLocal` attribute value. Used for nested property
 * paths like mPr>mcs>mc>mcPr>mcJc that `Pr` (direct children only) can't reach.
 */
function findDescendantAttr(node: TNode, elemLocal: string, attrLocal: string): string | undefined {
  for (const child of node.children) {
    if (!isElement(child)) continue;
    if (localName(child.tagName) === elemLocal) {
      const v = getAttr(child, attrLocal);
      if (v !== undefined) return v;
    }
    const deep = findDescendantAttr(child, elemLocal, attrLocal);
    if (deep !== undefined) return deep;
  }
  return undefined;
}

/** One LaTeX token or group: a script after it takes all of it. */
function isOneToken(latex: string): boolean {
  if (/^(?:[^\\{}]|\\[A-Za-z]+ ?|\\[^A-Za-z])$/u.test(latex)) return true;
  if (/^\\left(?![A-Za-z])/.test(latex)) return closesAtEnd(latex);
  // One command with its arguments, or one group.
  const command = /^\\[A-Za-z]+(?=[{[])/.exec(latex);
  let index = command?.[0].length ?? 0;
  if (!command && latex[0] !== '{') return false;
  if (command?.[0] === '\\begin') return false;
  let groups = 0;
  while (index < latex.length) {
    const open = latex[index];
    if (open !== '{' && open !== '[') return false;
    if (!command && groups) return false;
    let depth = 0;
    for (; index < latex.length; index++) {
      if (latex[index] === '\\') index++;
      else if (latex[index] === '{' || latex[index] === '[') depth++;
      else if ((latex[index] === '}' || latex[index] === ']') && --depth === 0) break;
    }
    if (depth) return false;
    index++;
    groups++;
  }
  return groups > 0;
}

/** The `\left` at the start is closed by the `\right` at the end. */
function closesAtEnd(latex: string): boolean {
  let depth = 0;
  for (const match of latex.matchAll(/\\(left|right)(?![A-Za-z])/g)) {
    depth += match[1] === 'left' ? 1 : -1;
    if (depth === 0)
      return /^\\right(?:\\[A-Za-z]+ ?|\\.|.)$/u.test(latex.slice(match.index));
  }
  return false;
}

/**
 * The base of a script. A base of several tokens is grouped, so the script belongs to all of it.
 * A word or a number looks the same without the group, so only `exact` groups it.
 */
const scriptBase = (latex: string, exact?: boolean): string =>
  isOneToken(latex) || (!exact && /^[\p{L}\d]+$/u.test(latex)) ? latex : `{${latex}}`;

/** Accents over more than one letter: the wide forms that cover their base. */
const WIDE_ACCENTS: Record<string, string> = {
  '\u0302': '\\widehat',
  '\u0303': '\\widetilde',
  '\u030c': '\\widecheck',
  '\u0304': '\\overline',
  '\u20d7': '\\overrightarrow',
};
/** Accents that some writers name by their spacing form instead of the combining mark. */
const SPACING_ACCENTS: Record<string, string> = {
  '^': '\u0302', 'ˆ': '\u0302', '~': '\u0303', '˜': '\u0303', '´': '\u0301', 'ˊ': '\u0301',
  '`': '\u0300', 'ˋ': '\u0300', 'ˇ': '\u030c', '˘': '\u0306', '˙': '\u0307', '¨': '\u0308',
  '˚': '\u030a', '¯': '\u0305', 'ˉ': '\u0304', '‾': '\u0305', '→': '\u20d7', '←': '\u20d6',
};
/** Arrows that take text above and below. */
const X_ARROW = /^\\x[A-Za-z]+(?=\{)/;

const DIRECT_TAGS = new Set(['box', 'num', 'den', 'deg', 'e', 'oMath', 'oMathPara']);
class Converter {
  private unsupported = new Set<string>();

  constructor(private options: OmmlToLatexOptions = {}) {}

  convert(node: TNode): string {
    const out = this.oMath(node);
    for (const name of this.unsupported) {
      this.options.onUnsupported?.(name);
    }
    return out;
  }

  private noteUnsupported(stag: string): void {
    this.unsupported.add(stag);
  }

  /** Convert an `oMath` (or oMath-like) element's children to LaTeX. */
  oMath(elm: TNode): string {
    return this.processChildren(elm);
  }

  private processChildrenList(elm: TNode, include?: Set<string>): ProcessedChild[] {
    const out: ProcessedChild[] = [];
    for (const child of elm.children) {
      if (!isElement(child)) continue;
      const stag = localName(child.tagName);
      if (include && !include.has(stag)) continue;
      let value = this.dispatch(stag, child);
      if (value === null || value === undefined) {
        value = this.processUnknown(stag, child);
        if (value === null || value === undefined) continue;
      }
      out.push({ stag, value, node: child });
    }
    return out;
  }

  private processChildrenDict(elm: TNode, include?: Set<string>): Record<string, unknown> {
    const dict: Record<string, unknown> = {};
    for (const { stag, value } of this.processChildrenList(elm, include)) {
      dict[stag] = value;
    }
    return dict;
  }

  private processChildren(elm: TNode, include?: Set<string>): string {
    let out = '';
    for (const { value } of this.processChildrenList(elm, include)) {
      out += value instanceof Pr ? value.text : String(value);
    }
    return out;
  }

  /** Dispatch on local name; returns null when no handler exists. */
  private dispatch(stag: string, elm: TNode): unknown {
    switch (stag) {
      case 'acc': return this.doAcc(elm);
      case 'r': return this.doR(elm);
      case 'bar': return this.doBar(elm);
      case 'sub': return this.doSub(elm);
      case 'sup': return this.doSup(elm);
      case 'f': return this.doF(elm);
      case 'func': return this.doFunc(elm);
      case 'fName': return this.doFName(elm);
      case 'groupChr': return this.doGroupChr(elm);
      case 'd': return this.doD(elm);
      case 'rad': return this.doRad(elm);
      case 'eqArr': return this.doEqArr(elm);
      case 'limLow': return this.doLimLow(elm);
      case 'limUpp': return this.doLimUpp(elm);
      case 'lim': return this.doLim(elm);
      case 'm': return this.doM(elm);
      case 'mr': return this.doMr(elm);
      case 'nary': return this.doNary(elm);
      case 'borderBox': return this.doBorderBox(elm);
      case 'phant': return this.doPhant(elm);
      case 'sPre': return this.doSPre(elm);
      case 'sSub':
      case 'sSup':
      case 'sSubSup': return this.doScript(elm);
      default: return null;
    }
  }

  /**
   * Fallback for unhandled tags. Mirrors dwml's `process_unknow` (direct
   * passthrough tags, `*Pr` -> Pr), but degrades anything else to text
   * content instead of dropping it, so conversion never throws.
   */
  private processUnknown(stag: string, elm: TNode): unknown {
    if (DIRECT_TAGS.has(stag)) {
      return this.processChildren(elm);
    }
    if (stag.endsWith('Pr')) {
      return new Pr(elm, this);
    }
    this.noteUnsupported(stag);
    return textContent(elm);
  }

  private doAcc(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['accPr'] as Pr | undefined;
    const e = (c['e'] as string | undefined) ?? '';
    const own = pr?.get('chr');
    const chr = own === undefined ? undefined : (SPACING_ACCENTS[own] ?? own);
    // A mark LaTeX has no command for still stands over its base.
    if (chr && CHR[chr] === undefined) return `\\overset{${T[chr] ?? chr}}{${e}}`;
    const latexS = getVal(chr, CHR_DEFAULT['ACC_VAL'], CHR) ?? '';
    const wide = this.options.exact && !isOneToken(e) ? WIDE_ACCENTS[chr ?? '\u0302'] : undefined;
    if (wide) return `${wide}{${e}}`;
    return pyFormat(latexS, [e]);
  }

  private doBar(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['barPr'] as Pr | undefined;
    const latexS = getVal(pr?.get('pos'), POS_DEFAULT['BAR_VAL'], POS) ?? '';
    const e = (c['e'] as string | undefined) ?? '';
    return (pr?.text ?? '') + pyFormat(latexS, [e]);
  }

  private doD(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['dPr'] as Pr | undefined;
    const nullChar = D_DEFAULT['null']!;
    const sVal = getVal(pr?.get('begChr'), D_DEFAULT['left'], T);
    const eVal = getVal(pr?.get('endChr'), D_DEFAULT['right'], T);
    const sepVal = getVal(pr?.get('sepChr'), D_DEFAULT['sep'], T);
    // A delimiter may wrap several base arguments (m:e), joined by sepChr.
    const bases = this.processChildrenList(elm, new Set(['e'])).map((x) => String(x.value));
    // The relation signs with the same drawing are not delimiters in LaTeX.
    const fence = (value: string) => value.replace('∣', '|').replace('\\parallel ', '\\Vert ');
    const sep = sepVal ? escapeLatex(sepVal) : '';
    const text = bases.join(sep);
    if (this.options.exact && bases.length === 1) {
      const named = namedFence(sVal ? fence(sVal) : '', eVal ? fence(eVal) : '', text, onlyChild(elm));
      if (named) return (pr?.text ?? '') + named;
    }
    return (
      (pr?.text ?? '') +
      pyFormat(D, [], {
        left: !sVal ? nullChar : fence(escapeLatex(sVal)),
        text,
        right: !eVal ? nullChar : fence(escapeLatex(eVal)),
      })
    );
  }

  private doScript(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const part = (name: string) => (c[name] as string | undefined) ?? '';
    return scriptBase(part('e'), this.options.exact) + part('sub') + part('sup');
  }

  private doSub(elm: TNode): string {
    return pyFormat(SUB_TEMPLATE, [this.processChildren(elm)]);
  }

  private doSup(elm: TNode): string {
    return pyFormat(SUP_TEMPLATE, [this.processChildren(elm)]);
  }

  private doF(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['fPr'] as Pr | undefined;
    let latexS = getVal(pr?.get('type'), F_DEFAULT, F) ?? '';
    // smallFrac renders the (bar) fraction in inline/text style.
    if (latexS === F_DEFAULT && isOn(pr?.get('smallFrac'))) {
      latexS = F_SMALL;
    }
    const num = (c['num'] as string | undefined) ?? '';
    const den = (c['den'] as string | undefined) ?? '';
    return (pr?.text ?? '') + pyFormat(latexS, [], { num, den });
  }

  private doFunc(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const fName = (c['fName'] as string | undefined) ?? '';
    const e = (c['e'] as string | undefined) ?? '';
    // An argument that brings its own parentheses needs no second pair.
    const place = e.startsWith('\\left(') && closesAtEnd(e) ? /\(?\{fe\}\)?/g : /\{fe\}/g;
    return fName.replace(place, () => e);
  }

  private doFName(elm: TNode): string {
    const parts: string[] = [];
    for (const { stag, value } of this.processChildrenList(elm)) {
      if (this.options.exact) {
        parts.push(String(value));
      } else if (stag === 'r') {
        const key = String(value).trim();
        if (FUNC[key] !== undefined) {
          parts.push(FUNC[key]!);
        } else {
          // degrade: keep raw text (dwml would raise NotSupport)
          this.noteUnsupported('fName:' + key);
          parts.push(String(value));
        }
      } else {
        parts.push(String(value));
      }
    }
    const joined = parts.join(BLANK);
    if (this.options.exact) return `${exactFunctionName(joined)}${FUNC_PLACE}`;
    return joined.includes(FUNC_PLACE) ? joined : joined + FUNC_PLACE;
  }

  private doGroupChr(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['groupChrPr'] as Pr | undefined;
    const e = (c['e'] as string | undefined) ?? '';
    const chr = pr?.get('chr') ?? DEFAULT_GROUP_CHARACTER;
    const latexS = CHR[chr];
    if (latexS?.startsWith('\\x')) {
      // The arrow is on the baseline when both sides agree; its text is then beside it.
      const pos = pr?.get('pos') ?? 'bot';
      if (pos === (pr?.get('vertJc') ?? 'top'))
        return pos === 'top' ? `${X_ARROW.exec(latexS)![0]}[${e}]{}` : pyFormat(latexS, [e]);
      const arrow = T[chr] ?? chr;
      return pos === 'top' ? `\\overset{${arrow}}{${e}}` : `\\underset{${arrow}}{${e}}`;
    }
    if (latexS === undefined) {
      this.noteUnsupported(`groupChr:${chr}`);
      return pr?.get('pos') === 'top' ? `\\overset{${T[chr] ?? chr}}{${e}}` : `\\underset{${T[chr] ?? chr}}{${e}}`;
    }
    return (pr?.text ?? '') + pyFormat(latexS, [e]);
  }

  private doRad(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const text = (c['e'] as string | undefined) ?? '';
    const deg = c['deg'] as string | undefined;
    if (deg) {
      return pyFormat(RAD, [], { deg, text });
    }
    return pyFormat(RAD_DEFAULT, [], { text });
  }

  private doEqArr(elm: TNode): string {
    const rows = this.processChildrenList(elm, new Set(['e'])).map((c) => String(c.value));
    return pyFormat(ARR, [], { text: rows.join(BRK) });
  }

  private doLimLow(elm: TNode): string {
    const c = this.processChildrenDict(elm, new Set(['e', 'lim']));
    const e = (c['e'] as string | undefined) ?? '';
    const lim = (c['lim'] as string | undefined) ?? '';
    const latexS = LIM_FUNC[e.replace(/^\\([A-Za-z]+) ?$/, '$1')];
    if (latexS) return pyFormat(latexS, [], { lim });
    if (/^\\under(?:brace|bracket|paren)\{/.test(e)) return `${e}_{${lim}}`;
    const arrow = X_ARROW.exec(e);
    if (arrow) return `${arrow[0]}[${lim}]${e.slice(arrow[0].length)}`;
    return `\\underset{${lim}}{${e}}`;
  }

  private doLimUpp(elm: TNode): string {
    const c = this.processChildrenDict(elm, new Set(['e', 'lim']));
    const lim = (c['lim'] as string | undefined) ?? '';
    const text = (c['e'] as string | undefined) ?? '';
    if (/^\\over(?:brace|bracket|paren)\{/.test(text)) return `${text}^{${lim}}`;
    return pyFormat(LIM_UPP, [], { lim, text });
  }

  private doLim(elm: TNode): string {
    return this.processChildren(elm).split(LIM_TO[0]).join(LIM_TO[1]);
  }

  private doM(elm: TNode): string {
    const rows: string[] = [];
    let columns = '';
    let tight = false;
    for (const { stag, value, node } of this.processChildrenList(elm)) {
      if (stag === 'mPr') {
        columns = columnSpec(node);
        const pr = value as Pr;
        tight = pr.get('cGpRule') === '3' && (pr.get('cGp') ?? '0') === '0';
        continue;
      }
      if (stag === 'mr') rows.push(String(value));
    }
    const width = Math.max(
      1,
      ...elm.children.map((row) =>
        isElement(row) && localName(row.tagName) === 'mr'
          ? row.children.filter((cell) => isElement(cell) && localName(cell.tagName) === 'e').length
          : 0,
      ),
    );
    // LaTeX needs one letter per column. Columns without a justification are centered.
    const spec = columns.slice(0, width).padEnd(width, 'c');
    const text = rows.join(BRK);
    if (/^c+$/.test(spec)) return pyFormat(M, [], { text });
    if (this.options.exact && tight && /^(?:rl)*r?$/.test(spec) && width > 1)
      return `\\begin{aligned}${text}\\end{aligned}`;
    return `\\begin{array}{${spec}}${text}\\end{array}`;
  }

  private doMr(elm: TNode): string {
    return this.processChildrenList(elm, new Set(['e'])).map((c) => String(c.value)).join(ALN);
  }

  private doNary(elm: TNode): string {
    const res: string[] = [];
    let bo = '';
    let limLoc = '';
    for (const { stag, value } of this.processChildrenList(elm)) {
      // An empty limit draws nothing.
      if (value === '_{}' || value === '^{}') continue;
      if (stag === 'naryPr') {
        const pr = value as Pr;
        bo = getVal(pr.get('chr'), undefined, CHR_BO) ?? '';
        // naryLim (per-object) wins; intLim applies to integrals.
        limLoc = pr.get('naryLim') ?? pr.get('limLoc') ?? pr.get('intLim') ?? '';
      } else {
        res.push(String(value));
      }
    }
    // undOvr -> limits above/below the operator; subSup is the default side
    // placement already produced by the dispatched _{...}^{...} children.
    const limits = limLoc === 'undOvr' && /^[_^]/.test(res[0] ?? '') ? '\\limits' : '';
    const rest = limits + res.join(BLANK);
    // A letter right after the command would join its name.
    return bo + (/^[A-Za-z]/.test(rest) && /^\\[A-Za-z]+$/.test(bo) ? ' ' : '') + rest;
  }

  private doBorderBox(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const e = (c['e'] as string | undefined) ?? '';
    const pr = c['borderBoxPr'] as Pr | undefined;
    const on = (name: string) => isOn(pr?.get(name));
    // The usual strikes and single edges have commands of their own.
    const down = on('strikeTLBR');
    const up = on('strikeBLTR');
    const struck = down && up ? `\\xcancel{${e}}` : up ? `\\cancel{${e}}` : down ? `\\bcancel{${e}}` : e;
    const edges = ['hideTop', 'hideBot', 'hideLeft', 'hideRight'].filter((name) => !on(name));
    if (!edges.length) return struck;
    if (edges.length === 1 && edges[0] === 'hideTop') return `\\overline{${struck}}`;
    if (edges.length === 1 && edges[0] === 'hideBot') return `\\underline{${struck}}`;
    return pyFormat(BORDER_BOX, [struck]);
  }

  private doPhant(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const pr = c['phantPr'] as Pr | undefined;
    const e = (c['e'] as string | undefined) ?? '';
    // Default (show omitted) renders the base visibly; show=off hides it.
    const flat = isOn(pr?.get('zeroAsc')) && isOn(pr?.get('zeroDesc'));
    if (isOn(pr?.get('show'), true)) {
      return flat ? `\\smash{${e}}` : e;
    }
    if (flat) return `\\hphantom{${e}}`;
    if (isOn(pr?.get('zeroWid'))) return `\\vphantom{${e}}`;
    return pyFormat(PHANT, [e]);
  }

  private doSPre(elm: TNode): string {
    const c = this.processChildrenDict(elm);
    const e = (c['e'] as string | undefined) ?? '';
    // sub/sup arrive already wrapped as _{...} / ^{...} by doSub/doSup;
    // the prescript form places them against an empty base to the left.
    const sub = (c['sub'] as string | undefined) ?? '';
    const sup = (c['sup'] as string | undefined) ?? '';
    return `{}${sub}${sup}{${e}}`;
  }

  /**
   * Map a run's text to LaTeX. dwml's `T` dictionary is consulted first
   * (per Unicode code point) so Mathematical Alphanumeric Symbols and math
   * operators map to their clean ASCII / command forms; anything not in `T`
   * goes through the math-mode encoder, which keeps Unicode verbatim.
   */
  private processUnicode(s: string): string {
    let out = '';
    for (const ch of s.normalize('NFC')) {
      const mapped = T[ch];
      if (mapped !== undefined) {
        out += mapped;
      } else if (CHARS.includes(ch)) {
        // LaTeX-special char: pass through raw; escape_latex (in do_r)
        // will prefix it with a backslash.
        out += ch;
      } else {
        out += unicodeToMathLatex(ch);
      }
    }
    return out;
  }

  private doR(elm: TNode): string {
    if (this.options.exact) {
      let text = '';
      for (const child of elm.children)
        if (isElement(child) && localName(child.tagName) === 't') text += textContent(child);
      return exactRunText(text, runLook(elm, this.options.schemeColor));
    }
    const strs: string[] = [];
    const baseStrs: string[] = [];
    for (const child of elm.children) {
      if (!isElement(child)) continue;
      if (localName(child.tagName) !== 't') continue;
      const s = textContent(child);
      strs.push(this.processUnicode(s));
      baseStrs.push(s);
    }
    let procStr = escapeLatex(strs.join(BLANK));
    const baseProcStr = baseStrs.join(BLANK);

    if (!baseProcStr.includes('{') && procStr.includes('\\{')) {
      procStr = procStr.split('\\{').join('{');
    }
    if (!baseProcStr.includes('}') && procStr.includes('\\}')) {
      procStr = procStr.split('\\}').join('}');
    }
    return procStr;
  }
}

/**
 * The look of a run: math properties (`m:rPr`) and, for color and normal text, the properties of
 * Word (`w:rPr`) or of a slide (`a:rPr`, which states bold and italic as attributes).
 */
function runLook(run: TNode, schemeColor?: (name: string) => string | undefined): RunLook {
  const values: Record<string, string> = {};
  for (const properties of run.children)
    if (isElement(properties) && localName(properties.tagName) === 'rPr') {
      for (const name of ['b', 'i']) {
        const own = getAttr(properties, name);
        if (own !== undefined) values[name] = own;
      }
      for (const property of properties.children) {
        if (!isElement(property)) continue;
        const name = localName(property.tagName);
        if (name === 'solidFill') values['color'] = fillColor(property, schemeColor) ?? '';
        else values[name] = getAttr(property, VAL_SUFFIX) ?? '1';
      }
    }
  const color = values['color'];
  return {
    text: isOn(values['nor']),
    style: values['sty'] ?? 'i',
    script: values['scr'] ?? 'roman',
    bold: isOn(values['b']),
    italic: isOn(values['i']),
    ...(color && /^[0-9a-f]{6}$/i.test(color) ? { color } : {}),
  };
}

/** `a:solidFill`: a color of its own, the system color last used, or a theme color. */
function fillColor(fill: TNode, schemeColor?: (name: string) => string | undefined): string | undefined {
  for (const color of fill.children) {
    if (!isElement(color)) continue;
    const kind = localName(color.tagName);
    const value = getAttr(color, VAL_SUFFIX);
    if (kind === 'srgbClr') return value;
    if (kind === 'sysClr') return getAttr(color, 'lastClr');
    if (kind === 'schemeClr' && value) return schemeColor?.(value);
  }
  return undefined;
}

/** The one construct that fills the only base of a delimiter, or null. */
function onlyChild(delimiter: TNode): string | null {
  const base = delimiter.children.find((node) => isElement(node) && localName(node.tagName) === 'e');
  if (!base || !isElement(base)) return null;
  const inside = base.children.filter((node) => isElement(node) && !localName(node.tagName).endsWith('Pr'));
  const only = inside.length === 1 ? inside[0]! : null;
  return only && isElement(only) ? localName(only.tagName) : null;
}

const NAMED_MATRIX: Record<string, string> = {
  '()': 'pmatrix',
  '[]': 'bmatrix',
  '{}': 'Bmatrix',
  '||': 'vmatrix',
  '\\Vert \\Vert ': 'Vmatrix',
};
const MATRIX = /^\\begin\{matrix\}([\s\S]*)\\end\{matrix\}$/;
/** The second column of `cases` is left-aligned like the first. */
const CASES = /^\\begin\{array\}\{ll?\}([\s\S]*)\\end\{array\}$/;
const STACK = '\\genfrac{}{}{0pt}{}';

/**
 * LaTeX's own name for a delimiter around one matrix or one fraction without a bar: `pmatrix`,
 * `cases`, `\binom`. `only` is the element that fills the delimiter.
 */
function namedFence(left: string, right: string, text: string, only: string | null): string | null {
  if (only === 'm') {
    const matrix = MATRIX.exec(text);
    const name = matrix && NAMED_MATRIX[left + right];
    if (name) return `\\begin{${name}}${matrix[1]}\\end{${name}}`;
    const cases = left === '{' && right === '' ? CASES.exec(text) : null;
    if (cases) return `\\begin{cases}${cases[1]}\\end{cases}`;
  }
  if (only === 'f' && left === '(' && right === ')' && text.startsWith(STACK))
    return `\\binom${text.slice(STACK.length)}`;
  return null;
}

/** A function name for `exact`: LaTeX's own command, or an operator name. */
function exactFunctionName(latex: string): string {
  const name = /^(?:\\mathrm\{([A-Za-z]+)\}|\\([A-Za-z]+) ?|([A-Za-z]+))$/.exec(latex.trim());
  const word = name?.[1] ?? name?.[2] ?? name?.[3];
  if (word && LATEX_FUNCTIONS.has(word)) return `\\${word} `;
  return name?.[1] || name?.[3] ? `\\operatorname{${word}}` : latex;
}

/** The justification of every column from `mPr>mcs>mc>mcPr`, as LaTeX column letters. */
function columnSpec(properties: TNode): string {
  let spec = '';
  const visit = (node: TNode): void => {
    for (const child of node.children) {
      if (!isElement(child)) continue;
      if (localName(child.tagName) !== 'mcPr') {
        visit(child);
        continue;
      }
      const count = Math.min(255, Math.max(1, Number(findDescendantAttr(child, 'count', VAL_SUFFIX)) || 1));
      const side = findDescendantAttr(child, 'mcJc', VAL_SUFFIX);
      spec += (side === 'left' ? 'l' : side === 'right' ? 'r' : 'c').repeat(count);
    }
  };
  visit(properties);
  return spec;
}

const SUB_TEMPLATE = '_{{{0}}}';
const SUP_TEMPLATE = '^{{{0}}}';

function findLocal(node: TNode, name: string, acc: TNode[] = []): TNode[] {
  if (localName(node.tagName) === name) acc.push(node);
  for (const child of node.children) {
    if (typeof child !== 'string') findLocal(child, name, acc);
  }
  return acc;
}

/**
 * Convert an already-parsed `oMath` (or oMath-like) node to bare LaTeX.
 * Unwraps `oMathPara` / `a14:m` so display math is not flattened to concatenated
 * `m:t` text (`3/8` → `38`). Never throws on unknown constructs.
 */
export function ommlNodeToLatex(node: TNode, options: OmmlToLatexOptions = {}): string {
  const name = localName(node.tagName);
  if (name === 'oMathPara' || name === 'm') {
    const found = findLocal(node, 'oMath');
    if (found.length) {
      return found.map((omath) => new Converter(options).convert(omath)).join('').trim();
    }
  }
  return new Converter(options).convert(node);
}
