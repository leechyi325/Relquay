// Finds TeX in Markdown source before Markdown sees it, so `\(`, `_`, `*` and `|` inside a formula keep their meaning.
// Each formula is replaced by a private-use token that `mathNodes` in markdown.ts turns into an element, or back into
// the original text when the token ended up in code or a link address.
export type MathItem = { tex: string; display: boolean; raw: string };
export const mathToken = /\uE000(\d+)\uE001/g;

const fence = /^((?:\s|>|[-*+]\s|\d{1,9}[.)]\s)*)(`{3,}|~{3,})(.*)$/, quote = /^[ \t]*(?:>[ \t]?)+/;
const environment = /^\\begin\{((?:equation|align|alignat|gather|multline|eqnarray|CD)\*?)\}/;
const texLike = /[\\^_={}+<>]/;

/** Index just after the closing delimiter, skipping escaped characters; -1 when a blank line comes first. */
function closing(text: string, from: number, close: string, blank: boolean) {
  for (let i = from; i < text.length; i++) {
    if (text.startsWith(close, i)) return i + close.length;
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '\n' && !blank && /^[ \t>]*(?:\n|$)/.test(text.slice(i + 1, i + 200))) return -1;
  }
  return -1;
}
/** A single `$` pair. Prices (`$5 到 $10`) and shell variables (`$HOME 和 $PATH`) must stay text. */
function dollar(text: string, at: number) {
  if (/[\w$]/.test(text[at - 1] ?? '') || /[\s$]/.test(text[at + 1] ?? ' ')) return -1;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '`') return -1;
    if (text[i] === '\n' && /^[ \t>]*(?:\n|$)/.test(text.slice(i + 1, i + 200))) return -1;
    if (text[i] !== '$') continue;
    const body = text.slice(at + 1, i), next = text[i + 1] ?? '';
    if (/\s$/.test(body) || /[\w{$]/.test(next) || (body.startsWith('(') && next === '(')) return -1;
    if (/[\n|]/.test(body) && !texLike.test(body) && !/^\|[^|\n]+\|$/.test(body)) return -1;
    return i + 1;
  }
  return -1;
}

export function extractMath(source: string): { text: string; items: MathItem[] } {
  const items: MathItem[] = [];
  if (!/\$|\\[([]|\\begin\{/.test(source) || source.includes('\uE000')) return { text: source, items };
  const keep = (raw: string, tex: string, display: boolean) => { items.push({ raw, tex: tex.trim(), display }); return `\uE000${items.length - 1}\uE001`; };

  function scan(text: string) {
    let out = '', i = 0;
    while (i < text.length) {
      const char = text[i];
      if (char === '`') {
        const run = /^`+/.exec(text.slice(i))![0]; let end = i + run.length;
        for (;;) { // the matching run of the same length closes the code span
          const next = text.indexOf(run, end); if (next < 0 || /\n[ \t>]*\n/.test(text.slice(i, next))) { end = -1; break; }
          let after = next; while (text[after] === '`') after++;
          if (after - next === run.length) { end = after; break; }
          end = after;
        }
        const stop = end < 0 ? i + run.length : end; out += text.slice(i, stop); i = stop; continue;
      }
      if (char !== '$' && char !== '\\') { out += char; i++; continue; }
      const lineStart = text.lastIndexOf('\n', i - 1) + 1, prefix = text.slice(lineStart, i);
      const opensLine = /^(?:\s|>|[-*+]\s|\d{1,9}[.)]\s)*$/.test(prefix), aloneOnLine = (length: number) => opensLine && /^[ \t]*(?:\n|$)/.test(text.slice(i + length));
      const body = (from: number, to: number) => { const value = text.slice(from, to); return prefix.includes('>') ? value.split('\n').map((line, index) => index ? line.replace(quote, '') : line).join('\n') : value; };
      const take = (end: number, open: number, close: number, display: boolean) => { out += keep(text.slice(i, end), body(i + open, end - close), display); i = end; };
      let end = -1;
      if (text.startsWith('$$', i)) {
        end = closing(text, i + 2, '$$', aloneOnLine(2));
        if (end > 0 && text.slice(i + 2, end - 2).trim()) { take(end, 2, 2, true); continue; }
        out += '$$'; i += 2; continue;
      }
      if (char === '$') { end = dollar(text, i); if (end > 0) { take(end, 1, 1, false); continue; } out += char; i++; continue; }
      if (text[i + 1] === '(') { end = closing(text, i + 2, '\\)', false); if (end > 0 && text.slice(i + 2, end - 2).trim()) { take(end, 2, 2, false); continue; } }
      else if (text[i + 1] === '[') {
        end = closing(text, i + 2, '\\]', aloneOnLine(2));
        const inner = end > 0 ? text.slice(i + 2, end - 2) : ''; // `\[WIP\]` is an escaped bracket, not a formula
        if (inner.trim() && text[end] !== '(' && (texLike.test(inner) || aloneOnLine(2))) { take(end, 2, 2, true); continue; }
      } else if (opensLine) {
        const name = environment.exec(text.slice(i, i + 40))?.[1];
        if (name) { end = closing(text, i + 1, `\\end{${name}}`, true); if (end > 0) { take(end, 0, 0, true); continue; } }
      }
      out += text.slice(i, i + 2); i += 2;
    }
    return out;
  }

  // Fenced code is copied through untouched.
  let out = '', prose: string[] = [], open = '';
  const flush = () => { if (prose.length) out += scan(prose.join('')); prose = []; };
  for (const line of source.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const match = fence.exec(line.replace(/\r?\n$/, ''));
    if (open) { out += line; if (match && match[2][0] === open[0] && match[2].length >= open.length && !match[3].trim()) open = ''; }
    else if (match && !(match[2][0] === '`' && match[3].includes('`'))) { flush(); open = match[2]; out += line; }
    else prose.push(line);
  }
  flush();
  return { text: out, items };
}
