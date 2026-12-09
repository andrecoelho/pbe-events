// The docs sidebar (#79): sections in order, each a list of pages (files in site/docs/, `index` is /docs), shaped like
// Starlight's sidebar setting. A page's sidebar label is its title unless one is given.
export type DocsNavPage = string | { slug: string; label: string };

export const docsNav: { label: string; pages: DocsNavPage[] }[] = [
  { label: 'Getting started', pages: [{ slug: 'index', label: 'Overview' }, 'run-an-event'] },
  { label: 'Setting up', pages: ['events', 'languages', 'questions', 'teams', 'permissions'] },
  { label: 'On the day', pages: ['run', 'presenter', 'team-devices'] },
  { label: 'After the event', pages: ['grading', 'results'] },
  { label: 'Reference', pages: ['question-types', 'event-file', 'roles', 'keyboard-shortcuts'] }
];
