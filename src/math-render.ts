// Loaded with the first formula.
import katex from 'katex';
import 'katex/contrib/mhchem';
import 'katex/contrib/copy-tex';
import 'katex/dist/katex.min.css';

const cache = new Map<string, string | null>();
/** Markup for a formula, or null when KaTeX cannot read it. Replies re-render while they stream, hence the cache. */
export function renderMath(tex: string, display: boolean) {
  const key = (display ? 'D' : 'I') + tex; let html = cache.get(key);
  if (html === undefined) {
    try { html = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: false, trust: false, maxExpand: 500, maxSize: 40 }); } catch { html = null; }
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(key, html);
  }
  return html;
}
