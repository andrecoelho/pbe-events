# Browser support (#22)

Support the browsers most users have, without spending time on rare ones. If a real user turns up on a browser
outside the targets, look at that case then.

## Targets: fully supported and tested

- **Chrome, last 3 versions.** Also covers Edge, Brave, Opera and Arc (Chrome's engine, same release train).
- **Firefox, last 3 versions.**
- **Safari on macOS, iOS and iPadOS: the current major version and the one before it** (one major a year). On iPhone
  and iPad every browser, Chrome included, uses Safari's engine, so this target covers team iPads.

## Below the targets

- **Floor:** what Tailwind CSS 4 needs, about Safari 16.4, Chrome 111, Firefox 128. Below it the styling breaks, and
  every page shows the out-of-date notice.
- **Between the floor and the targets:** best effort; it usually works, and no extra code is written for it. One
  exception: the team page's connection must work down to the floor, since iPads that can't update land there
  (`withResolvers` in `src/frontend/utils/withResolvers.ts` stands in for `Promise.withResolvers`, Safari 17.4).
- **Other browsers** (e.g. Samsung Internet): not targeted; evaluated if someone reports a problem.

## The out-of-date notice

`src/frontend/browserCheck.ts` checks for `color-mix()` and `CSS.registerProperty` (Tailwind's floor;
`outdatedBrowser.ts`, with its unit test) and, below the floor, shows a dismissible banner: "This browser is older than
PBE Events supports; some things may not work. Please update it." Dismissing it lasts until the browser is closed
(`sessionStorage`).

The server builds it on first use and serves it at `/browser-check.js`; each HTML route (login, app, team, presenter)
loads it with a small inline script, outside the app bundle, so it still runs when an old browser can't run the app.
The banner is styled inline, since Tailwind is what's broken on those browsers.

## New code

Use web features that are Baseline "widely available". If one isn't, ask before using it whether to add a fallback.
Check MDN's compatibility table or the `web-features` data.

Checked in December 2026, when the targets were Chrome 156–158, Firefox 159–161 and Safari 26–27: everything the app
uses is in all the targets. CSS anchor positioning (the menus) needs Safari 26 and Firefox 147, so no fallback.

## Testing

- **CI:** Chromium only, every test, to keep CI at about 2 minutes.
- **Before each release to production:** `bun run test:e2e:smoke` on the Mac (first time:
  `bunx playwright install webkit firefox`): WebKit and Firefox run the smoke subset, the team-page tests (`@team`) and
  the Grade page (`@grade`), about 3–4 minutes. Not in CI: on GitHub's Linux runners WebKit is a different build from
  Safari and failed 15 of the 17 tests that pass on the Mac (and took 4½ minutes), and Firefox took 3 (Dec 7).
- The save-indicator test runs in Chromium only: Playwright's offline mode doesn't close open WebSockets in WebKit and
  Firefox.
- WebKit runs without traces: recording one makes the run tests fail there.

## Before an event season: one pass on a real iPad

On an iPad with the current iPadOS, in Safari, against staging:

1. Open the team page and join with a team's code.
2. Run a few questions from a laptop: one Points, one True/False, one Fill in the blank. Answer each on the iPad; the
   save indicator says Saved, and the host sees the answer count go up.
3. Turn Wi-Fi off while a question is open: the page says the internet is down. Turn it back on: it reconnects by
   itself and the answer is saved.
4. Lock the iPad for a minute, unlock it: the page catches up with the run.
5. Rotate it: the answer screen stays usable in both orientations.
6. On the laptop, grade the answers in Safari: the question list sits beside the grading panel, not over it.
