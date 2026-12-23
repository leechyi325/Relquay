// The Markdown dialect used for replies, messages and documents: GFM plus formulas, callouts and Chinese-friendly
// emphasis, links and line breaks. No DOM here, so tests can run it in Node.
import type { ComponentProps } from 'react';
import type Markdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';
import { mathToken, type MathItem } from './math';

type Plugins = NonNullable<ComponentProps<typeof Markdown>['remarkPlugins']>;
type Node = { type: string; value?: string; url?: string; title?: string | null; alt?: string | null; lang?: string | null; meta?: string | null; checked?: boolean | null; children?: Node[]; data?: Record<string, unknown>; position?: { start: { offset?: number }; end: { offset?: number } } };
export type Mode = 'reply' | 'message' | 'document';

const wide = '\\u3000-\\u303f\\uff01-\\uff65\\u2018-\\u201d\\u2026\\u2014', ideograph = '\\u3400-\\u9fff\\uf900-\\ufaff\\u3040-\\u30ff';
const softWrap = new RegExp(`([${ideograph}${wide}])\\n(?=[${ideograph}${wide}])`, 'g');
// A bare address ends at Chinese punctuation, or at a Chinese character directly after the host name.
const addressEnd = new RegExp(`[${wide}]|(?<=^(?:https?://)?[^/?#]*)[${ideograph}]`, 'i');
const address = /(?:https?:\/\/|www\.)[a-z0-9][^\s<]*/i;

function walk(node: Node, change: (node: Node, parent: Node) => Node[] | undefined) {
  if (!node.children) return;
  node.children = node.children.flatMap(child => { const next = change(child, node); if (next) return next; walk(child, change); return [child]; });
}
const text = (value: string): Node => ({ type: 'text', value });

/** GFM lets a bare address run on until a space, so Chinese text after it became part of the link. */
function linkEnds() {
  const split = (value: string): Node[] => {
    const cut = addressEnd.exec(value)?.index ?? value.length, own = value.slice(0, cut), rest = value.slice(cut);
    const next = address.exec(rest), link: Node = { type: 'link', url: /^www\./i.test(own) ? 'http://' + own : own, children: [text(own)] };
    return [link, ...(rest ? next ? [text(rest.slice(0, next.index)), ...split(rest.slice(next.index))] : [text(rest)] : [])];
  };
  return (tree: Node) => walk(tree, node => {
    const label = node.children?.length === 1 ? node.children[0].value : undefined;
    if (node.type !== 'link' || !label || !/^(?:https?:\/\/|www\.)/i.test(label) || (node.url !== label && node.url !== 'http://' + label)) return;
    const { start, end } = node.position ?? {}; // `[…](…)` and `<…>` are longer than the address itself
    if (start?.offset === undefined || end?.offset === undefined || end.offset - start.offset !== label.length || !addressEnd.test(label)) return;
    return split(label);
  });
}
/** Wrapped Chinese lines join without the space a line break normally becomes. */
function joinLines() { return (tree: Node) => walk(tree, node => { if (node.type === 'text' && node.value?.includes('\n')) node.value = node.value.replace(softWrap, '$1'); return undefined; }); }

const alerts: Record<string, string> = { note: '说明', tip: '提示', important: '重要', warning: '警告', caution: '注意' };
/** GitHub callouts: `> [!NOTE]`. */
function callouts() {
  return (tree: Node) => walk(tree, node => {
    const first = node.children?.[0], lead = first?.type === 'paragraph' ? first.children?.[0] : undefined;
    const kind = node.type === 'blockquote' && lead?.type === 'text' ? /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(lead.value!) : null;
    if (!kind) return;
    const name = kind[1].toLowerCase(); lead!.value = lead!.value!.slice(kind[0].length);
    if (!lead!.value) first!.children!.shift();
    if (first!.children![0]?.type === 'break') first!.children!.shift();
    if (!first!.children!.length) node.children!.shift();
    node.data = { hProperties: { className: ['callout', 'callout-' + name] } };
    node.children!.unshift({ type: 'paragraph', data: { hProperties: { className: ['callout-title'] } }, children: [text(alerts[name])] });
    return undefined;
  });
}

const known = new Set('a b blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i img ins kbd li ol p picture pre q rp rt ruby s samp section source span strike strong sub summary sup table tbody td tfoot th thead tr tt ul var'.split(' '));
/** Tags outside the safe set (`<Component>`, a pasted page) are shown as typed instead of vanishing. */
function literalTags({ all }: { all: boolean }) {
  return (tree: Node) => walk(tree, (node, parent) => {
    if (node.type !== 'html') return;
    const names = [...node.value!.replace(/<!--[\s\S]*?(?:-->|$)/g, '').matchAll(/<\/?([a-z][\w:.-]*)/gi)].map(match => match[1]);
    if (!all && names.every(name => known.has(name))) return;
    const lines = node.value!.split('\n').flatMap((line, index) => index ? [{ type: 'break' }, text(line)] : [text(line)]);
    return ['root', 'blockquote', 'listItem', 'footnoteDefinition'].includes(parent.type) ? [{ type: 'paragraph', children: lines }] : lines;
  });
}

function mathNodes(items: MathItem[]) {
  const restore = (value: string) => value.replace(mathToken, (_, index) => items[Number(index)].raw);
  const element = ({ tex, display }: MathItem): Node => ({ type: 'math', data: { hName: 'span', hProperties: { className: [display ? 'math-display' : 'math-inline'] }, hChildren: [text(tex)] } });
  const isDisplay = (node?: Node) => node?.type === 'math' && !!(node.data!.hProperties as { className: string[] }).className.includes('math-display');
  return (tree: Node) => {
    walk(tree, node => {
      for (const key of ['url', 'title', 'alt', 'lang', 'meta'] as const) if (node[key]) node[key] = restore(node[key]!);
      if (node.value === undefined) return;
      if (node.type !== 'text') { node.value = restore(node.value); return; }
      const parts = node.value.split(mathToken); if (parts.length === 1) return;
      return parts.flatMap((part, index) => index % 2 ? [element(items[Number(part)])] : part ? [text(part)] : []);
    });
    // A display formula already sits on its own line.
    const tidy = (node: Node) => {
      const list = node.children; if (!list) return;
      node.children = list.filter((child, index) => !(child.type === 'break' && (isDisplay(list[index - 1]) || isDisplay(list[index + 1]))));
      node.children.forEach(tidy);
    };
    tidy(tree);
  };
}

export function remarkPlugins(mode: Mode, items: MathItem[]): Plugins {
  return [[remarkGfm, { singleTilde: false }], remarkCjkFriendly, linkEnds, ...(mode === 'document' ? [joinLines] : [[literalTags, { all: mode === 'message' }], remarkBreaks]), callouts, ...(items.length ? [[mathNodes, items]] : [])] as Plugins;
}
/** Whether the source has tags worth loading the HTML parser for. */
export const hasTags = (source: string) => /<\/?[a-z][^<>]*>/i.test(source);

/** GitHub's heading anchors, for tables of contents inside a document. */
export const headingSlug = (title: string) => title.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
