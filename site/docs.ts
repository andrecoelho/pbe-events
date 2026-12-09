// The docs pages' script (#79): copy buttons on code examples, and "On this page" following the reader's scroll.

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', async () => {
    const code = button.closest('.doc-code')?.querySelector('code')?.textContent ?? '';

    await navigator.clipboard.writeText(code);
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 1500);
  });
}

const tocLinks = new Map(
  [...document.querySelectorAll<HTMLAnchorElement>('.doc-toc a')].map((link) => [link.hash.slice(1), link])
);
const headings = [...tocLinks.keys()]
  .map((id) => document.getElementById(id))
  .filter((heading): heading is HTMLElement => heading !== null);

function markCurrentHeading() {
  // The last heading above the top quarter of the window is the section being read.
  const line = window.innerHeight / 4;
  let current = headings[0];

  for (const heading of headings) {
    if (heading.getBoundingClientRect().top <= line) {
      current = heading;
    }
  }

  for (const [id, link] of tocLinks) {
    link.classList.toggle('doc-toc-current', id === current?.id);
  }
}

if (headings.length > 0) {
  markCurrentHeading();
  document.addEventListener('scroll', markCurrentHeading, { passive: true });
}
