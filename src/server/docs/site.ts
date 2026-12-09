// The docs site at /docs (#79): each Markdown page in site/docs/ rendered into the shared layout (site/layout.html,
// bundled by Bun with its CSS and script). In production the pages are rendered once; in development on every request,
// so an edited page shows on reload.
import { docsNav } from '../../../site/nav';
import { escapeHtml, renderDoc, type RenderedDoc } from '@/server/docs/markdown';
import { appUrl } from '@/server/email';
import { basename, join } from 'node:path';

const DOCS_DIR = join(import.meta.dir, '../../../site/docs');

export interface DocPage extends RenderedDoc {
  slug: string;
  path: string;
  section: string;
  label: string;
}

const pageUrl = (slug: string) => (slug === 'index' ? '/docs' : `/docs/${slug}`);

export async function loadPages() {
  const pages: DocPage[] = [];

  for (const section of docsNav) {
    for (const entry of section.pages) {
      const slug = typeof entry === 'string' ? entry : entry.slug;
      const doc = renderDoc(await Bun.file(join(DOCS_DIR, `${slug}.md`)).text());
      const label = typeof entry === 'string' ? doc.title : entry.label;

      pages.push({ ...doc, slug, label, path: pageUrl(slug), section: section.label });
    }
  }

  return pages;
}

function sidebar(pages: DocPage[], current: DocPage) {
  return docsNav
    .map((section) => {
      const links = pages
        .filter((page) => page.section === section.label)
        .map((page) => {
          const active = page.slug === current.slug ? ' class="doc-nav-current" aria-current="page"' : '';

          return `<li><a href="${page.path}"${active}>${escapeHtml(page.label)}</a></li>`;
        })
        .join('');

      return `<li class="doc-nav-section">${escapeHtml(section.label)}</li>${links}`;
    })
    .join('');
}

function onThisPage(page: DocPage) {
  if (page.headings.length === 0) {
    return '';
  }

  const links = page.headings
    .map(
      (heading) => `<li class="doc-toc-${heading.level}"><a href="#${heading.id}">${escapeHtml(heading.text)}</a></li>`
    )
    .join('');

  return `<h2 class="doc-toc-title">On this page</h2><ul>${links}</ul>`;
}

// `current` may be a copy of its page (servePage fills in the site's address), so pages are matched by slug.
function pagination(pages: DocPage[], current: DocPage) {
  const index = pages.findIndex((page) => page.slug === current.slug);
  const previous = pages[index - 1];
  const next = pages[index + 1];
  const card = (page: DocPage, label: string, end: boolean) =>
    `<a class="doc-pager${end ? ' doc-pager-next' : ''}" href="${page.path}">` +
    `<span class="doc-pager-label">${label}</span><span class="doc-pager-title">${escapeHtml(page.label)}</span></a>`;

  return (previous ? card(previous, 'Previous', false) : '<span></span>') + (next ? card(next, 'Next', true) : '');
}

function fill(layout: string, pages: DocPage[], page: DocPage) {
  const values: Record<string, string> = {
    title: escapeHtml(page.slug === 'index' ? 'Run PBE Docs' : `${page.title} · Run PBE Docs`),
    description: escapeHtml(page.description),
    heading: escapeHtml(page.title),
    lead: page.description ? `<p class="doc-lead">${escapeHtml(page.description)}</p>` : '',
    content: page.html,
    sidebar: sidebar(pages, page),
    toc: onThisPage(page),
    pagination: pagination(pages, page),
    path: page.path
  };

  return layout.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

// /llms.txt (#83, llmstxt.org): what Run PBE is and a link to each docs page as Markdown, so an AI assistant given the
// site can find the event file format and write files organizers can import.
export function llmsTxt(pages: DocPage[], origin: string) {
  const sections = docsNav.map((section) => {
    const links = pages
      .filter((page) => page.section === section.label)
      .map((page) => `- [${page.label}](${origin}/docs/${page.slug}.md): ${page.description}`);

    return `## ${section.label}\n\n${links.join('\n')}`;
  });

  return (
    [
      '# Run PBE',
      '> Run PBE runs Pathfinder Bible Experience quiz events: organizers write questions in several languages, a ' +
        'presenter screen shows them, teams answer from their own devices, and judges grade.',
      `To write questions or a whole event for an organizer, write an event file as described in [The event file](${origin}/docs/event-file.md). ` +
        'Write it as CSV, not TSV (tabs are easily lost), and reply with only the file so it can be saved and imported.',
      ...sections
    ].join('\n\n') + '\n'
  );
}

export function createDocsRoutes(fetchLayout: () => Promise<string>, isDevelopment: boolean) {
  let cached: Promise<{ layout: string; pages: DocPage[] }> | undefined;

  const load = () => {
    const loading = Promise.all([fetchLayout(), loadPages()]).then(([layout, pages]) => ({ layout, pages }));

    if (!isDevelopment) {
      cached ??= loading;
      return cached;
    }

    return loading;
  };

  // A page can write {{site}} for the site's own address (#83), so a link an organizer copies, like the AI prompt on
  // the event file page, points at the site they read it on.
  const servePage = async (slug: string, req: Request) => {
    const withSite = (text: string) => text.replaceAll('{{site}}', appUrl(req));
    const { layout, pages } = await load();
    const markdown = slug.endsWith('.md');
    const page = pages.find((p) => p.slug === (markdown ? slug.slice(0, -3) : slug));

    if (!page) {
      return new Response('Not Found', { status: 404 });
    }

    // The page as Markdown, for AI tools (#83).
    if (markdown) {
      return new Response(withSite(await Bun.file(join(DOCS_DIR, `${page.slug}.md`)).text()), {
        headers: { 'content-type': 'text/markdown; charset=utf-8' }
      });
    }

    return new Response(fill(layout, pages, { ...page, html: withSite(page.html) }), {
      headers: { 'content-type': 'text/html; charset=utf-8' }
    });
  };

  return {
    '/llms.txt': {
      GET: async (req: Request) =>
        new Response(llmsTxt((await load()).pages, appUrl(req)), {
          headers: { 'content-type': 'text/plain; charset=utf-8' }
        })
    },
    '/docs': { GET: (req: Request) => servePage('index', req) },
    '/docs/:slug': { GET: (req: Bun.BunRequest<'/docs/:slug'>) => servePage(req.params.slug, req) },
    '/docs/images/:file': {
      GET: async (req: Bun.BunRequest<'/docs/images/:file'>) => {
        const file = Bun.file(join(DOCS_DIR, 'images', basename(req.params.file)));

        return (await file.exists()) ? new Response(file) : new Response('Not Found', { status: 404 });
      }
    }
  };
}
