// Saves a screenshot as WebP. Playwright only captures PNG or JPEG, so a blank page of the same browser re-encodes the
// PNG with the canvas's WebP encoder: no image tool to install.
import type { Browser, Locator, Page } from '@playwright/test';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const QUALITY = 0.85;

// `path` is relative to the repository, e.g. 'site/docs/images/questions-page.webp'. Shoots the viewport, or only
// `target` when it's a locator.
export async function saveShot(browser: Browser, target: Page | Locator, path: string) {
  const png = await target.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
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
