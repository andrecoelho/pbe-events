// Docs pages (#79): Markdown from site/docs/ to HTML with Bun.markdown. The Markdown stays what Starlight reads, so the
// docs could move there unchanged: only `title`/`description` front matter, Starlight's asides (`:::tip`), and heading
// anchors made from the heading text the way Starlight makes them (github-slugger).

export interface DocHeading {
  level: number;
  id: string;
  text: string;
}

export interface RenderedDoc {
  title: string;
  description: string;
  html: string;
  /** The page's h2 and h3, for "On this page". */
  headings: DocHeading[];
}

const ASIDE_LABELS: Record<string, string> = { note: 'Note', tip: 'Tip', caution: 'Caution', danger: 'Danger' };

export function parseFrontMatter(source: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  const meta: Record<string, string> = {};

  if (!match) {
    return { meta, body: source };
  }

  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^(\w+):\s*(.*)$/.exec(line);

    if (pair) {
      meta[pair[1]!] = pair[2]!.replace(/^(['"])(.*)\1$/, '$2');
    }
  }

  return { meta, body: source.slice(match[0].length) };
}

/** Slugs as github-slugger makes them (what Starlight uses): lower case, punctuation dropped, spaces to hyphens. */
export function createSlugger() {
  const seen = new Map<string, number>();

  return (text: string) => {
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-');
    const count = seen.get(base) ?? 0;

    seen.set(base, count + 1);

    return count === 0 ? base : `${base}-${count}`;
  };
}

export function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function decodeHtml(html: string) {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Starlight's asides (`:::tip` or `:::tip[Title]` … `:::`) become <aside> blocks; fenced code is left alone. */
function expandAsides(body: string) {
  let fence: string | undefined;

  return body
    .split('\n')
    .map((line) => {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);

      if (fenceMatch) {
        if (!fence) {
          fence = fenceMatch[1];
        } else if (fenceMatch[1]!.startsWith(fence)) {
          fence = undefined;
        }

        return line;
      }

      if (fence) {
        return line;
      }

      const open = /^:::(note|tip|caution|danger)(?:\[(.*)\])?\s*$/.exec(line);

      if (open) {
        const type = open[1]!;
        const title = escapeHtml(open[2] || ASIDE_LABELS[type]!);

        return `<aside class="doc-aside doc-aside-${type}" aria-label="${title}">\n<p class="doc-aside-title">${title}</p>\n`;
      }

      return /^:::\s*$/.test(line) ? '\n</aside>' : line;
    })
    .join('\n');
}

/** CSV examples get their section markers, header rows and quoted cells picked out. */
function highlightCsv(code: string) {
  let afterMarker = false;

  return code
    .split('\n')
    .map((line) => {
      if (/^\[[^\]]+\]/.test(line)) {
        afterMarker = true;
        return `<span class="tok-section">${escapeHtml(line)}</span>`;
      }

      if (afterMarker && line.trim() !== '') {
        afterMarker = false;
        return `<span class="tok-header">${escapeHtml(line)}</span>`;
      }

      return line
        .split(/("(?:[^"]|"")*"?)/)
        .map((part, index) =>
          index % 2 === 1
            ? `<span class="tok-string">${escapeHtml(part)}</span>`
            : escapeHtml(part).replace(/,/g, '<span class="tok-punct">,</span>')
        )
        .join('');
    })
    .join('\n');
}

const LANGUAGE_LABELS: Record<string, string> = { csv: 'CSV', tsv: 'TSV', json: 'JSON', ts: 'TypeScript', sh: 'Shell' };

function decorateCodeBlocks(html: string) {
  return html.replace(
    /<pre><code(?: class="language-([\w-]+)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_, language: string | undefined, escaped: string) => {
      const code = decodeHtml(escaped).replace(/\n$/, '');
      const body = language === 'csv' ? highlightCsv(code) : escapeHtml(code);
      const label = language ? (LANGUAGE_LABELS[language] ?? language) : '';

      return (
        `<div class="doc-code"><div class="doc-code-bar"><span>${label}</span>` +
        `<button type="button" class="doc-copy" data-copy>Copy</button></div>` +
        `<pre><code${language ? ` class="language-${language}"` : ''}>${body}</code></pre></div>`
      );
    }
  );
}

function linkHeadings(html: string, headings: DocHeading[]) {
  const slug = createSlugger();

  return html.replace(/<h([2-4])>([\s\S]*?)<\/h\1>/g, (_, level: string, inner: string) => {
    const text = decodeHtml(inner).trim();
    const id = slug(text);

    if (level !== '4') {
      headings.push({ level: Number(level), id, text });
    }

    // The anchor sits next to the heading, not in it, so screen readers don't read "#" as part of its name.
    return (
      `<div class="doc-heading doc-h${level}"><h${level} id="${id}">${inner}</h${level}>` +
      `<a class="doc-anchor" href="#${id}" aria-label="Link to ${escapeHtml(text)}">#</a></div>`
    );
  });
}

function wrapTables(html: string) {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, '<div class="doc-table"><table>$1</table></div>');
}

// Images sit in site/docs/images/; links are relative to the Markdown file, as Starlight reads them. The screenshots
// are taken at twice the size (`bun run screenshots`), so they show at half their pixels: their size on screen. A
// close-up (a file named `*.closeup.webp`) is a small picture of the part a passage talks about: out of its paragraph,
// beside the text that follows it, which wraps around it.
function placeImages(html: string) {
  return html
    .replace(/<p>(<img [^>]*src="[^"]*\.closeup\.\w+"[^>]*>)<\/p>/g, '$1')
    .replace(/<img src="(?:\.\/)?images\/([^"]+)"/g, (_, file: string) => {
      const src = `/docs/images/${file}`;
      const closeUp = /\.closeup\.\w+$/.test(file) ? ' class="doc-closeup"' : '';

      return `<img loading="lazy"${closeUp} src="${src}" srcset="${src} 2x"`;
    });
}

export function renderDoc(source: string): RenderedDoc {
  const { meta, body } = parseFrontMatter(source);
  const headings: DocHeading[] = [];
  let html = Bun.markdown.html(expandAsides(body), { headings: false, autolinks: { url: true } });

  html = linkHeadings(html, headings);
  html = decorateCodeBlocks(html);
  html = wrapTables(html);
  html = placeImages(html);

  return { title: meta.title ?? '', description: meta.description ?? '', html, headings };
}
