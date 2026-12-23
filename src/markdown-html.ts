// Loaded only when a text contains tags. Everything outside GitHub's safe list is removed, so nothing can run.
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';

const attributes = defaultSchema.attributes!;
export const htmlPlugins = [rehypeRaw, [rehypeSanitize, {
  ...defaultSchema,
  attributes: { ...attributes, span: [['className', 'math-inline', 'math-display']], blockquote: [...attributes.blockquote, ['className', /^callout/]], p: [['className', 'callout-title']] },
  protocols: { ...defaultSchema.protocols, href: [...defaultSchema.protocols!.href!, 'file'] },
}]] as const;
