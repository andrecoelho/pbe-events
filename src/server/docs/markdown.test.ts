import { docsNav } from '../../../site/nav';
import { createSlugger, parseFrontMatter, renderDoc } from '@/server/docs/markdown';
import { createDocsRoutes, llmsTxt, loadPages } from '@/server/docs/site';
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

describe('createSlugger', () => {
  // What github-slugger (Starlight's heading anchors) gives for the same headings.
  test.each([
    ['Fill in the blank', 'fill-in-the-blank'],
    ["What's new?", 'whats-new'],
    ['Points (P) & T/F', 'points-p--tf'],
    ['Preguntas en Español', 'preguntas-en-español'],
    ['  Spaces  ', '--spaces--'],
    ['snake_case and-hyphens', 'snake_case-and-hyphens']
  ])('%p → %p', (text, slug) => {
    expect(createSlugger()(text)).toBe(slug);
  });

  test('repeated headings get -1, -2', () => {
    const slug = createSlugger();

    expect([slug('Example'), slug('Example'), slug('Example')]).toEqual(['example', 'example-1', 'example-2']);
  });
});

describe('parseFrontMatter', () => {
  test('reads title and description, quoted or not', () => {
    const { meta, body } = parseFrontMatter('---\ntitle: "Question types"\ndescription: How it works\n---\n\nText');

    expect(meta).toEqual({ title: 'Question types', description: 'How it works' });
    expect(body).toBe('\nText');
  });

  test('a page without front matter is all body', () => {
    expect(parseFrontMatter('# Hi')).toEqual({ meta: {}, body: '# Hi' });
  });
});

describe('renderDoc', () => {
  test('headings get anchors beside them, and h2/h3 go to "On this page"', () => {
    const doc = renderDoc('## Fill in the *blank*\n\n### How answers are matched\n\n#### Details');

    expect(doc.html).toContain(
      '<div class="doc-heading doc-h2"><h2 id="fill-in-the-blank">Fill in the <em>blank</em></h2>' +
        '<a class="doc-anchor" href="#fill-in-the-blank" aria-label="Link to Fill in the blank">#</a></div>'
    );
    expect(doc.html).toContain('<h4 id="details">');
    expect(doc.headings).toEqual([
      { level: 2, id: 'fill-in-the-blank', text: 'Fill in the blank' },
      { level: 3, id: 'how-answers-are-matched', text: 'How answers are matched' }
    ]);
  });

  test("Starlight's asides, with their default or own title, Markdown inside", () => {
    const { html } = renderDoc(':::tip\nUse **CSV**.\n:::\n\n:::caution[Same blanks]\nCheck it.\n:::');

    expect(html).toContain('<aside class="doc-aside doc-aside-tip" aria-label="Tip">');
    expect(html).toContain('<p class="doc-aside-title">Tip</p>');
    expect(html).toContain('<strong>CSV</strong>');
    expect(html).toContain('<p class="doc-aside-title">Same blanks</p>');
    expect(html).not.toContain(':::');
  });

  test('asides inside a code example stay as written', () => {
    const { html } = renderDoc('```md\n:::tip\nHi\n:::\n```');

    expect(html).toContain(':::tip');
    expect(html).not.toContain('<aside');
  });

  test('CSV examples are coloured and escaped, with a copy button', () => {
    const { html } = renderDoc('```csv\n[Teams]\nName,Language\n"<b>A, B</b>",en\n```');

    expect(html).toContain('<button type="button" class="doc-copy" data-copy>Copy</button>');
    expect(html).toContain('<span class="tok-section">[Teams]</span>');
    expect(html).toContain('<span class="tok-header">Name,Language</span>');
    expect(html).toContain('<span class="tok-string">&quot;&lt;b&gt;A, B&lt;/b&gt;&quot;</span>');
    expect(html).not.toContain('<b>');
  });

  test('tables scroll on their own, images load from /docs/images/ at their size on screen', () => {
    const { html } = renderDoc('| a | b |\n| - | - |\n| 1 | 2 |\n\n![Alt](./images/shot.png)');

    expect(html).toContain('<div class="doc-table"><table>');
    expect(html).toContain(
      '<p><img loading="lazy" src="/docs/images/shot.png" srcset="/docs/images/shot.png 2x" alt="Alt"'
    );
  });

  test('a close-up leaves its paragraph, to float beside the text after it', () => {
    const { html } = renderDoc('![Timer](./images/timer.closeup.webp)\n\nThe timer starts.');

    expect(html).toStartWith(
      '<img loading="lazy" class="doc-closeup" src="/docs/images/timer.closeup.webp" ' +
        'srcset="/docs/images/timer.closeup.webp 2x" alt="Timer"'
    );
    expect(html).toContain('<p>The timer starts.</p>');
  });
});

test('every page in the sidebar exists and has a title and description', async () => {
  for (const section of docsNav) {
    for (const entry of section.pages) {
      const slug = typeof entry === 'string' ? entry : entry.slug;
      const doc = renderDoc(await Bun.file(join(import.meta.dir, '../../../site/docs', `${slug}.md`)).text());

      expect(doc.title, slug).not.toBe('');
      expect(doc.description, slug).not.toBe('');
    }
  }
});

test('llms.txt links every docs page as Markdown, and the event file page first in its instructions (#83)', async () => {
  const text = llmsTxt(await loadPages(), 'https://example.com');

  expect(text.startsWith('# Run PBE\n\n> ')).toBe(true);
  expect(text).toContain('[The event file](https://example.com/docs/event-file.md)');

  for (const section of docsNav) {
    expect(text).toContain(`## ${section.label}\n`);

    for (const entry of section.pages) {
      expect(text).toContain(`(https://example.com/docs/${typeof entry === 'string' ? entry : entry.slug}.md): `);
    }
  }
});

test('the sidebar marks the page being read, and the pager links its neighbours', async () => {
  const routes = createDocsRoutes(async () => '<nav>{{sidebar}}</nav><footer>{{pagination}}</footer>', false);
  const req = Object.assign(new Request('http://pbe.test/docs/languages'), { params: { slug: 'languages' } });
  const html = await (await routes['/docs/:slug'].GET(req as Bun.BunRequest<'/docs/:slug'>)).text();

  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toContain('<a href="/docs/languages" class="doc-nav-current" aria-current="page">');
  expect(html).toContain('href="/docs/events"><span class="doc-pager-label">Previous</span>');
  expect(html).toContain('href="/docs/questions"><span class="doc-pager-label">Next</span>');
});

test("the event file page's AI prompt links to the site it is served from, as HTML and as Markdown (#83)", async () => {
  const routes = createDocsRoutes(async () => '<main>{{content}}</main>', false);
  const get = async (slug: string) => {
    const req = Object.assign(new Request(`http://pbe.test/docs/${slug}`), { params: { slug } });

    return (await routes['/docs/:slug'].GET(req as Bun.BunRequest<'/docs/:slug'>)).text();
  };

  for (const text of [await get('event-file'), await get('event-file.md')]) {
    expect(text).toContain('following the format at http://pbe.test/docs/event-file.md');
    expect(text).not.toContain('{{site}}');
  }
});

test('every link between docs pages goes to a page in the sidebar, and to a heading it has (#82)', async () => {
  const pages = await loadPages();
  const anchors = new Map(pages.map((page) => [page.path, new Set(page.headings.map((heading) => heading.id))]));

  for (const page of pages) {
    for (const [, href = ''] of page.html.matchAll(/<a href="([^"]+)"/g)) {
      const [path = '', anchor] = href.startsWith('#') ? [page.path, href.slice(1)] : href.split('#');

      if (!path.startsWith('/docs') || path.endsWith('.md') || path.startsWith('/docs/images/')) {
        continue;
      }

      expect(anchors.has(path), `${page.slug}: ${href}`).toBe(true);

      if (anchor) {
        expect(anchors.get(path)?.has(anchor), `${page.slug}: ${href}`).toBe(true);
      }
    }
  }
});

test("the app's links into the docs go to a page and a heading it has (#84)", async () => {
  const pages = await loadPages();
  const anchors = new Map(pages.map((page) => [page.path, new Set(page.headings.map((heading) => heading.id))]));
  const frontend = join(import.meta.dir, '../../frontend');
  let links = 0;

  for await (const file of new Bun.Glob('**/*.tsx').scan(frontend)) {
    const source = await Bun.file(join(frontend, file)).text();

    for (const [, href = ''] of source.matchAll(/href='(\/docs[^']*)'/g)) {
      const [path = '', anchor] = href.split('#');

      links++;
      expect(anchors.has(path), `${file}: ${href}`).toBe(true);

      if (anchor) {
        expect(anchors.get(path)?.has(anchor), `${file}: ${href}`).toBe(true);
      }
    }
  }

  expect(links).toBeGreaterThan(4);
});
