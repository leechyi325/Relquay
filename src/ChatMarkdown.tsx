import { Children, createContext, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { highlighted, highlighterReady, languageOf, loadHighlighter } from './highlight';
import Markdown from 'react-markdown';
import { Check, Code, Copy, Workflow, X } from 'lucide-react';
import { openExternal } from './api';
import type { Drawing } from './diagram';
import { hasTags, headingSlug, remarkPlugins, type Mode } from './markdown';
import { extractMath } from './math';
import { codePath, fileLine, linkPath, urlTransform } from './file-links';

export type OpenPath = (path: string, line?: number) => void;

const InBlock = createContext(false), InLink = createContext(false);

/** A module fetched on first use. Undefined until it has arrived; a failed download is tried again by the next user. */
function lazyModule<T>(load: () => Promise<T>) {
  let value: T | undefined, pending: Promise<void> | undefined; const listeners = new Set<() => void>();
  const start = () => { pending ??= load().then(result => { value = result; listeners.forEach(notify => notify()); }).catch(() => { pending = undefined; }); };
  const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  return function useModule(needed: boolean) {
    useEffect(() => { if (needed && !value) start(); }, [needed]);
    const current = useSyncExternalStore(subscribe, () => value);
    return needed ? current : undefined;
  };
}
const useMathRenderer = lazyModule(() => import('./math-render')), useHtml = lazyModule(() => import('./markdown-html'));
function watchTheme(notify: () => void) {
  const observer = new MutationObserver(notify); observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
const useDark = () => useSyncExternalStore(watchTheme, () => document.documentElement.dataset.theme === 'dark');

function textOf(node: ReactNode): string {
  return Children.toArray(node).map(value => typeof value === 'string' || typeof value === 'number' ? String(value) : isValidElement<{ children?: ReactNode }>(value) ? textOf(value.props.children) : '').join('');
}
/** Copies text and shows a short confirmation; the clipboard can refuse (no permission), which is reported instead of ignored. */
export function CopyButton({ text, label, className, plain }: { text: string | (() => string); label: string; className?: string; plain?: boolean }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle'), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    let next: 'done' | 'failed' = 'done';
    try { await navigator.clipboard.writeText(typeof text === 'function' ? text() : text); } catch { next = 'failed'; }
    setState(next); clearTimeout(timer.current); timer.current = setTimeout(() => setState('idle'), 1600);
  }
  return <button type="button" className={className} aria-label={label} onClick={() => void copy()}>{state === 'done' ? <Check size={14}/> : <Copy size={14}/>}{!plain && (state === 'done' ? ' 已复制' : state === 'failed' ? ' 复制失败' : ' ' + label)}</button>;
}
/** Full-screen view of a picture; tapping the picture zooms in and it can be dragged around. */
function Lightbox({ src, alt, className, close }: { src: string; alt: string; className?: string; close: () => void }) {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [close]);
  return createPortal(<div className={'img-zoom' + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label="图片预览" onClick={close}>
    <button type="button" className="img-zoom-close" aria-label="关闭图片预览" onClick={close}><X size={22}/></button>
    <div className={'img-zoom-stage' + (zoomed ? ' zoomed' : '')}><img src={src} alt={alt} onClick={event => { event.stopPropagation(); setZoomed(value => !value); }}/></div>
  </div>, document.body);
}
function ZoomImage({ src, alt, width }: { src: string; alt: string; width?: string | number }) {
  const [open, setOpen] = useState(false), [failed, setFailed] = useState(false), linked = useContext(InLink);
  if (failed) return <span className="doc-missing-image">[图片未能加载：{alt || src}]</span>;
  const image = <img src={src} alt={alt} width={width} loading="lazy" onError={() => setFailed(true)}/>;
  if (linked) return image; // a badge or banner inside a link follows the link
  return <>
    <button type="button" className="img-open" aria-label={'放大图片' + (alt ? '：' + alt : '')} onClick={() => setOpen(true)}>{image}</button>
    {open && <Lightbox src={src} alt={alt} close={() => setOpen(false)}/>}
  </>;
}
function MathView({ tex, display }: { tex: string; display: boolean }) {
  const renderer = useMathRenderer(true), html = renderer?.renderMath(tex, display);
  const className = display ? 'math-display' : 'math-inline';
  // Until KaTeX has loaded, and for TeX it cannot read, the source is shown.
  return html ? <span className={className} dangerouslySetInnerHTML={{ __html: html }}/> : <span className={className}><code className="math-source">{tex}</code></span>;
}
const loadDiagrams = () => import('./diagram');
/** A Mermaid block: the drawing once it can be drawn, otherwise (still streaming, or a syntax error) its source. */
function Diagram({ source }: { source: string }) {
  const box = useRef<HTMLDivElement>(null), dark = useDark();
  const [drawing, setDrawing] = useState<Drawing>(), [failed, setFailed] = useState(false), [showSource, setShowSource] = useState(false), [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true, report: ReturnType<typeof setTimeout> | undefined; setFailed(false);
    const width = Math.max(240, Math.round((box.current?.clientWidth ?? 360) / 40) * 40 - 24);
    // Short pause: while a reply streams in, the source changes with every piece.
    const timer = setTimeout(() => void loadDiagrams().then(module => module.draw(source, dark, width)).then(value => { if (live) setDrawing(value); }).catch(() => { if (live) { setDrawing(undefined); report = setTimeout(() => setFailed(true), 1500); } }), 250);
    return () => { live = false; clearTimeout(timer); clearTimeout(report); };
  }, [source, dark]);
  const picture = drawing && !showSource;
  return <div className="chat-code diagram" ref={box}>
    <div className="code-heading"><span>mermaid{failed && ' · 未能绘制'}</span>
      {drawing && <button type="button" aria-label={showSource ? '查看图表' : '查看源码'} onClick={() => setShowSource(!showSource)}>{showSource ? <Workflow size={14}/> : <Code size={14}/>}{showSource ? '图表' : '源码'}</button>}
      <CopyButton label="复制" text={source}/></div>
    {picture ? <button type="button" className="diagram-view" aria-label="放大图表" onClick={() => setOpen(true)}><img src={drawing.src} alt="Mermaid 图表" width={drawing.width} style={{ minWidth: Math.round(drawing.width * .7) }}/></button> : <pre><code>{source}</code></pre>}
    {open && drawing && <Lightbox src={drawing.src} alt="Mermaid 图表" className="paper" close={() => setOpen(false)}/>}
  </div>;
}
function TableBlock({ children }: { children?: ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  const cellText = (cell: HTMLTableCellElement) => {
    const copy = cell.cloneNode(true) as HTMLElement; // formulas copy as TeX, not as their glyphs twice over
    for (const node of copy.querySelectorAll('.katex')) node.replaceWith('$' + (node.querySelector('annotation')?.textContent ?? '') + '$');
    for (const node of copy.querySelectorAll('br')) node.replaceWith(' ');
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  const tsv = () => [...(table.current?.rows ?? [])].map(row => [...row.cells].map(cellText).join('\t')).join('\n');
  return <div className="table-block"><div className="table-tools"><CopyButton text={tsv} label="复制表格"/></div><div className="table-scroll"><table ref={table}>{children}</table></div></div>;
}
function PreBlock({ children }: { children?: ReactNode }) {
  const code = Children.toArray(children).find(isValidElement), language = isValidElement<{ className?: string }>(code) ? /language-(\S+)/.exec(code.props.className ?? '')?.[1].toLowerCase() : undefined;
  if (language === 'mermaid' || language === 'mmd') return <Diagram source={textOf(children).trim()}/>;
  if (language === 'math') return <MathView tex={textOf(children).trim()} display/>;
  return <CodeBlock>{children}</CodeBlock>;
}
function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState<string>(), [error, setError] = useState(false);
  const code = Children.toArray(children).find(isValidElement);
  const language = isValidElement<{ className?: string }>(code) ? code.props.className?.replace('language-', '') : '';
  const source = textOf(children).replace(/\n$/, ''), isCopied = copied === source;
  const known = !!languageOf(language), [, loaded] = useState(highlighterReady());
  useEffect(() => { if (known && !highlighterReady()) void loadHighlighter().then(() => loaded(true)).catch(() => {}); }, [known]);
  const html = known ? highlighted(source, language) : undefined;
  async function copy() { try { await navigator.clipboard.writeText(source); setCopied(source); setError(false); } catch { setError(true); } }
  return <div className="chat-code"><div className="code-heading"><span>{language || '代码'}</span><button aria-label="复制代码" onClick={() => void copy()}>{isCopied ? <Check size={14}/> : <Copy size={14}/>} {isCopied ? '已复制' : '复制'}</button></div><InBlock.Provider value={true}>{html !== undefined ? <pre><code className={'hljs language-' + language} dangerouslySetInnerHTML={{ __html: html }}/></pre> : <pre>{children}</pre>}</InBlock.Provider>{error && <span role="status">复制未成功，请长按代码选择复制。</span>}</div>;
}
// 文件预览用：相对路径的图片经文件预览票据加载；开头的 YAML 元数据折叠显示。
function assetUrl(base: string, src: string) {
  if (/^https:\/\//i.test(src)) return src;
  if (!base || /^[a-z][a-z0-9+.-]*:|^\/\/|^\//i.test(src)) return '';
  return base + src.split(/[?#]/)[0].split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
}
function InlineCode({ children, className, open }: { children?: ReactNode; className?: string; open?: OpenPath }) {
  const block = useContext(InBlock), path = !block && open && typeof children === 'string' ? codePath(children) : null;
  return path ? <button type="button" className="file-link code" title={'打开 ' + path} onClick={() => open!(path, fileLine(children as string))}><code>{children}</code></button> : <code className={className}>{children}</code>;
}
/** Jumps to a footnote or, in a document, to a heading named by its anchor. */
function jump(event: MouseEvent<HTMLElement>, href: string) {
  event.preventDefault();
  let name = href.slice(1); try { name = decodeURIComponent(name); } catch { /* keep it as written */ }
  const root = event.currentTarget.closest('.markdown'); if (!root || !name) return;
  const target = [...root.querySelectorAll<HTMLElement>('[id]')].find(node => node.id === name || node.id.replace(/^(?:user-content-)+/, '') === name.replace(/^(?:user-content-)+/, ''))
    ?? [...root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].find(node => headingSlug(node.textContent ?? '') === name.toLowerCase());
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
/** Re-parsing Markdown is the costliest part of a chat render, so unchanged messages skip it. `typed` marks the user's own words: tags in them are text. */
export const ChatMarkdown = memo(function ChatMarkdown({ content, assetBase, document, typed, openPath }: { content: string; assetBase?: string; document?: boolean; typed?: boolean; openPath?: OpenPath }) {
  const meta = document ? /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content) : null, body = meta ? content.slice(meta[0].length) : content;
  const mode: Mode = document ? 'document' : typed ? 'message' : 'reply', html = useHtml(mode !== 'message' && hasTags(body));
  const { text, plugins } = useMemo(() => { const math = extractMath(body); return { text: math.text, plugins: remarkPlugins(mode, math.items) }; }, [body, mode]);
  return <div className={'markdown' + (document ? ' doc' : '')}>{meta && <details className="doc-meta"><summary>文档元数据</summary><pre>{meta[1]}</pre></details>}<Markdown remarkPlugins={plugins} rehypePlugins={html ? [...html.htmlPlugins] as never : undefined} remarkRehypeOptions={{ footnoteLabel: '脚注', footnoteBackLabel: '返回正文' }} skipHtml={!html} urlTransform={urlTransform} components={{
    pre: PreBlock,
    table: TableBlock,
    span: ({ className, children }) => /^math-(inline|display)$/.test(className ?? '') ? <MathView tex={textOf(children)} display={className === 'math-display'}/> : <span className={className}>{children}</span>,
    code: ({ children, className }) => <InlineCode className={className} open={openPath}>{children}</InlineCode>,
    img: ({ src, alt, width }) => { const address = typeof src === 'string' ? assetUrl(assetBase ?? '', src) : ''; return address ? <ZoomImage src={address} alt={alt ?? ''} width={width}/> : <span className="doc-missing-image">[图片：{alt || src}]</span>; },
    a: ({ href, children }) => {
      if (href?.startsWith('#')) return <a href={href} onClick={event => jump(event, href)}>{children}</a>;
      if (href && /^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer" onClick={event => { event.preventDefault(); void openExternal(href); }}><InLink.Provider value={true}>{children}</InLink.Provider></a>;
      const path = href && openPath && !document ? linkPath(href) : null;
      return path ? <button type="button" className="file-link" title={'打开 ' + path} onClick={() => openPath!(path, fileLine(href!))}>{children}</button> : <span>{children}</span>;
    }
  }}>{text}</Markdown></div>;
});
