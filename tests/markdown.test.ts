import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import { hasTags, headingSlug, remarkPlugins, type Mode } from '../src/markdown';
import { htmlPlugins } from '../src/markdown-html';
import { extractMath } from '../src/math';

const formulas = (source: string) => extractMath(source).items.map(item => (item.display ? 'D:' : 'I:') + item.tex);
function html(source: string, mode: Mode = 'reply') {
  const { text, items } = extractMath(source), tags = mode !== 'message' && hasTags(source);
  return renderToStaticMarkup(createElement(Markdown, { children: text, remarkPlugins: remarkPlugins(mode, items), rehypePlugins: tags ? [...htmlPlugins] as never : undefined, skipHtml: !tags }));
}

test('finds formulas in every common notation', () => {
  assert.deepEqual(formulas('有 $E=mc^2$ 与 \\(a_1\\)，$x$，$n$个'), ['I:E=mc^2', 'I:a_1', 'I:x', 'I:n']);
  assert.deepEqual(formulas('$$\na\n$$\n\n\\[\nb \\\\\nc\n\\]\n\n句中 $$d$$ 继续'), ['D:a', 'D:b \\\\\nc', 'D:d']);
  assert.deepEqual(formulas('\\begin{align}\na &= b\n\\end{align}'), ['D:\\begin{align}\na &= b\n\\end{align}']);
  assert.deepEqual(formulas('$$\na\n\nb\n$$'), ['D:a\n\nb']);
  assert.deepEqual(formulas('> $$\n> x\n> + y\n> $$'), ['D:x\n+ y']);
  assert.deepEqual(formulas('费用 \\$5，$\\text{花费 \\$5}$'), ['I:\\text{花费 \\$5}']);
});
test('prices, variables, escapes and code are not formulas', () => {
  for (const source of ['价格 $5 到 $10', '$5/$10', 'US$5 和 HK$6', '$HOME/bin:$PATH', '$HOME 和 $PATH', '${a}-${b}', '$(a)/$(b)', '\\$x\\$', '`$x$` 和 ``a`$y$``', '```sh\necho $a$\n```', '~~~\n$$x$$\n~~~', '- 项\n  ```\n  $x$\n  ```', '\\[WIP\\] 标题', '\\[文字\\](a.md)', '进程号 $$ 结束', '$$ 未完\n\n下一段 $$', '| $5 | 6$ |', '$a\n\nb$']) assert.deepEqual(formulas(source), [], source);
  assert.equal(extractMath('普通文字').text, '普通文字');
  assert.deepEqual(formulas('$5 起，见 $x_1$'), ['I:x_1']);
});
test('formulas keep their characters through Markdown', () => {
  assert.match(html('$a_1 * b_2 * c$'), /<span class="math-inline">a_1 \* b_2 \* c<\/span>/);
  assert.match(html('| a | b |\n| - | - |\n| $|x|$ | 2 |'), /<td><span class="math-inline">\|x\|<\/span><\/td><td>2<\/td>/);
  assert.match(html('**结论：$x$**后'), /<strong>结论：<span class="math-inline">x<\/span><\/strong>后/);
  assert.doesNotMatch(html('公式：\n$$x$$\n说明'), /<br/);
  assert.match(html('$x$<br>$y$'), /math-inline">x<\/span><br\/><span class="math-inline">y/);
  assert.match(html('    $x$ 缩进代码'), /<code>\$x\$ 缩进代码/); // indented code gets its text back
  assert.match(html('[a](https://e.com/$x$)'), /href="https:\/\/e\.com\/\$x\$"/);
});
test('emphasis next to Chinese text and line breaks', () => {
  assert.match(html('这是**重点：**后面'), /这是<strong>重点：<\/strong>后面/);
  assert.match(html('他说**“好”**了'), /<strong>“好”<\/strong>了/);
  assert.match(html('第一行\n第二行', 'message'), /第一行<br\/>\s*第二行/);
  assert.match(html('第一行\n第二行', 'document'), /第一行第二行/);
  assert.match(html('one\ntwo', 'document'), /one\ntwo/);
});
test('bare addresses stop before Chinese text', () => {
  assert.match(html('见 https://e.com/a?b=1，然后'), /<a href="https:\/\/e\.com\/a\?b=1">https:\/\/e\.com\/a\?b=1<\/a>，然后/);
  assert.match(html('https://e.com查看'), /<a href="https:\/\/e\.com">https:\/\/e\.com<\/a>查看/);
  assert.match(html('https://a.com，https://b.com。'), /a\.com<\/a>，<a href="https:\/\/b\.com">https:\/\/b\.com<\/a>。/);
  assert.match(html('www.e.com。'), /<a href="http:\/\/www\.e\.com">www\.e\.com<\/a>。/);
  assert.match(html('https://e.com/文档 后'), /文档<\/a> 后/);
  assert.match(html('[https://e.com，](https://e.com，)'), /<a href="[^"]*">https:\/\/e\.com，<\/a>/);
});
test('callouts, footnotes and safe tags', () => {
  assert.match(html('> [!WARNING]\n> 小心'), /<blockquote class="callout callout-warning">\s*<p class="callout-title">警告<\/p>\s*<p>小心<\/p>/);
  assert.match(html('> [!NOTE]\n> 看 H<sub>2</sub>O'), /callout callout-note[\s\S]*H<sub>2<\/sub>O/);
  assert.match(html('a<br>b'), /a<br\/>b/);
  assert.match(html('<details><summary>详情</summary>\n\n**内**\n\n</details>'), /<details><summary>详情<\/summary>[\s\S]*<strong>内<\/strong>/);
  assert.match(html('注[^1]\n\n[^1]: 脚注'), /data-footnote-ref/);
});
test('tags can never run, and unknown ones stay readable', () => {
  assert.match(html('用 <Button> 组件'), /用 &lt;Button&gt; 组件/);
  assert.match(html('<div class="a">\n粘贴</div>', 'message'), /&lt;div class=&quot;a&quot;&gt;<br\/>\s*粘贴&lt;\/div&gt;/);
  for (const mode of ['reply', 'message', 'document'] as const) {
    const output = html('<img src=x onerror=alert(1)>\n\n<a href="javascript:alert(1)">x</a>\n\n<script>alert(1)</script>\n\n<iframe src="https://e.com"></iframe>\n\n<p style="position:fixed" onclick="a()">y</p>', mode).replace(/&lt;[\s\S]*?&gt;/g, '');
    assert.doesNotMatch(output, /<script|<iframe|onerror=|onclick=|style=|href="javascript/, mode);
  }
});
test('heading anchors follow GitHub', () => { assert.equal(headingSlug('安装 与 Setup (v2)'), '安装-与-setup-v2'); });
