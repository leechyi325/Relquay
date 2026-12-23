// Loaded with the first Mermaid block. The SVG is shown as an image, so nothing inside a diagram can run or touch the page.
import mermaid from 'mermaid';

export type Drawing = { src: string; width: number; height: number };
const palette = {
  light: { background: '#fffefa', primaryColor: '#f0e9df', primaryTextColor: '#293d50', primaryBorderColor: '#b45e3c', secondaryColor: '#e6ece1', secondaryTextColor: '#293d50', secondaryBorderColor: '#8fa583', tertiaryColor: '#f7f5ef', tertiaryTextColor: '#293d50', tertiaryBorderColor: '#cfd3c6', lineColor: '#75818a', textColor: '#293d50', edgeLabelBackground: '#fffefa', noteBkgColor: '#f6ecd8', noteTextColor: '#293d50', noteBorderColor: '#d9b777', rowOdd: '#fffefa', rowEven: '#f7f5ef', gridColor: '#d5d8cf', sectionBkgColor: '#f7f5ef', altSectionBkgColor: '#fffefa', sectionBkgColor2: '#eef1e8', actorLineColor: '#b9beb4', commitLabelColor: '#293d50', commitLabelBackground: '#f0e9df' },
  dark: { background: '#1a2025', primaryColor: '#2c353c', primaryTextColor: '#e4e8ea', primaryBorderColor: '#e08a63', secondaryColor: '#26332d', secondaryTextColor: '#e4e8ea', secondaryBorderColor: '#7fb394', tertiaryColor: '#20272c', tertiaryTextColor: '#e4e8ea', tertiaryBorderColor: '#46525a', lineColor: '#9aa7ae', textColor: '#e4e8ea', edgeLabelBackground: '#1a2025', noteBkgColor: '#33291a', noteTextColor: '#e4e8ea', noteBorderColor: '#8a6a38', rowOdd: '#1a2025', rowEven: '#242c32', gridColor: '#3a454c', sectionBkgColor: '#20272c', altSectionBkgColor: '#1a2025', sectionBkgColor2: '#26332d', actorLineColor: '#56626a', commitLabelColor: '#e4e8ea', commitLabelBackground: '#2c353c' },
};
// Series colours (pie, mind map, timeline, git, journey…): derived ones come out nearly black on the dark theme.
const series = { light: ['#e8b79c', '#b9d0ae', '#a9c6da', '#ecd08f', '#cdb8dc', '#a8d2c6', '#e6b0b0', '#c9cda0'], dark: ['#8f4f32', '#4a6b45', '#365f7d', '#80622a', '#664c7c', '#2f6b60', '#864646', '#5f6433'] };
function colors(dark: boolean) {
  const theme = dark ? 'dark' : 'light', base = palette[theme], values: Record<string, string> = { ...base, pieStrokeColor: base.background, pieOuterStrokeColor: base.background, pieSectionTextColor: base.textColor, pieTitleTextColor: base.textColor, pieLegendTextColor: base.textColor, pieOpacity: '1' };
  for (let i = 0; i < 12; i++) {
    const color = series[theme][i % 8];
    Object.assign(values, { ['pie' + (i + 1)]: color, ['cScale' + i]: color, ['cScaleLabel' + i]: base.textColor, ['cScalePeer' + i]: base.lineColor, ['cScaleInv' + i]: base.lineColor }, i < 8 && { ['git' + i]: color, ['gitBranchLabel' + i]: base.textColor, ['fillType' + i]: color });
  }
  return values;
}
const cache = new Map<string, Promise<Drawing>>();
let count = 0;

export function draw(source: string, dark: boolean, availableWidth: number): Promise<Drawing> {
  const key = [dark, availableWidth, source].join('\n'); let drawing = cache.get(key);
  if (!drawing) {
    drawing = mermaid.render('diagram-' + ++count, source, { availableWidth, config: { theme: 'base', darkMode: dark, securityLevel: 'strict', fontSize: 14, fontFamily: 'sans-serif', themeVariables: { ...colors(dark), fontSize: '14px', fontFamily: 'sans-serif' },
      gantt: { useWidth: 640, axisFormat: '%m-%d' } } }).then(({ svg, width, height }) => {
      // An image needs its own size; the page-fitting `width="100%"` has no meaning there.
      const sized = svg.replace(/^<svg\b([^>]*?)\swidth="[^"]*"/, `<svg$1 width="${width}" height="${height}"`);
      return { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized), width, height };
    });
    if (cache.size >= 60) cache.delete(cache.keys().next().value!);
    cache.set(key, drawing);
  }
  return drawing;
}
