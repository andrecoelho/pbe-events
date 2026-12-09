// The docs sidebar (#79): sections in order, each a list of pages (files in site/docs/, `index` is /docs), shaped like
// Starlight's sidebar setting. A page's sidebar label is its title unless one is given.
export type DocsNavPage = string | { slug: string; label: string };

export const docsNav: { label: string; pages: DocsNavPage[] }[] = [
  { label: 'Getting started', pages: [{ slug: 'index', label: 'Overview' }] },
  { label: 'Writing questions', pages: ['question-types', 'event-file'] }
];
