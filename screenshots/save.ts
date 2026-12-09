// Saves a screenshot as WebP. Playwright only captures PNG or JPEG, so a blank page of the same browser re-encodes the
// PNG with the canvas's WebP encoder: no image tool to install.
import type { Browser, Locator, Page } from '@playwright/test';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const QUALITY = 0.85;

// Sizes the window to `width` and just tall enough that nothing on the page scrolls: neither the page nor any of its
// scrolling areas (the docs show a whole page, nothing pushed out of sight). Set the width before the page lays itself
// out for it (the Run page opens its outline only on a wide window), then call this once the page shows what to shoot.
export async function fitHeight(page: Page, width: number, minHeight = 600) {
  let height = minHeight;

  await page.setViewportSize({ width, height });

  for (let i = 0; i < 5; i++) {
    const overflow = await page.evaluate(() => {
      let most = document.documentElement.scrollHeight - window.innerHeight;

      for (const element of document.querySelectorAll('*')) {
        const { overflowY } = getComputedStyle(element);

        if ((overflowY === 'auto' || overflowY === 'scroll') && element.clientHeight > 0) {
          most = Math.max(most, element.scrollHeight - element.clientHeight);
        }
      }

      return most;
    });

    if (overflow <= 0) return;
    height += overflow;
    await page.setViewportSize({ width, height });
  }
}

// `path` is relative to the repository, e.g. 'site/docs/images/questions-page.webp'. Shoots the viewport, or only
// `target` when it's a locator (a close-up), with `padding` CSS pixels of the page around it so its shadow and a little
// of what's beside it show.
export async function saveShot(browser: Browser, target: Page | Locator, path: string, { padding = 16 } = {}) {
  const options = { type: 'png', animations: 'disabled', caret: 'hide' } as const;
  let png: Buffer;

  // No hover tooltip left over from the last click.
  await ('goto' in target ? target : target.page()).mouse.move(0, 0);

  if ('goto' in target) {
    png = await target.screenshot(options);
  } else {
    await target.scrollIntoViewIfNeeded();

    const box = (await target.boundingBox())!;
    const viewport = target.page().viewportSize()!;
    const x = Math.max(0, box.x - padding);
    const y = Math.max(0, box.y - padding);

    png = await target.page().screenshot({
      ...options,
      clip: {
        x,
        y,
        width: Math.min(viewport.width, box.x + box.width + padding) - x,
        height: Math.min(viewport.height, box.y + box.height + padding) - y
      }
    });
  }

  const encoder = await browser.newPage();

  try {
    const dataUrl = await encoder.evaluate(
      async ({ base64, quality }) => {
        const image = new Image();

        image.src = `data:image/png;base64,${base64}`;
        await image.decode();

        const canvas = document.createElement('canvas');

        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext('2d')!.drawImage(image, 0, 0);

        return canvas.toDataURL('image/webp', quality);
      },
      { base64: png.toString('base64'), quality: QUALITY }
    );

    if (!dataUrl.startsWith('data:image/webp;')) throw new Error('This browser cannot encode WebP');

    const file = join(ROOT, path);

    mkdirSync(dirname(file), { recursive: true });
    // Written beside it, then renamed: a running dev server that bundles the image (the landing page) never reads a
    // half-written file.
    writeFileSync(`${file}.tmp`, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    renameSync(`${file}.tmp`, file);
  } finally {
    await encoder.close();
  }
}
