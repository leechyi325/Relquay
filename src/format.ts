const full = new Intl.NumberFormat('zh-CN');
/** 大数用万、亿，避免手机上一长串数字。 */
export function compactTokens(value: number): string {
  if (value >= 1e8) return (value / 1e8).toFixed(2) + ' 亿';
  if (value >= 1e4) return (value / 1e4).toFixed(value >= 1e6 ? 0 : 1) + ' 万';
  return full.format(Math.round(value));
}
export const exactTokens = (value: number) => full.format(value);
export function money(currency: string, value: number): string {
  if (value > 0 && value < 0.01) return `<${currency}0.01`;
  return currency + value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
