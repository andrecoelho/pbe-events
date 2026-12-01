# Phase 4 replan

Status: **applied Nov 30, 2026.** New tickets are #95–#106 on the PBE 2027 project; #21, #23, #24, #28 and #93 were updated and #12 commented; `PBE_2027_PLAN.md` lists the new order. The issues are the source of truth from here on; this file records how the replan was decided.

Source: the ideas list from Nov 30, 2026, and the answers that followed.

---

## 1. Summary

| #   | Idea                                                                   | Where it goes                                                        |
| --- | ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | Remove footers except on Run (and Grade)                               | New ticket **#103** (Phase 6)                                        |
| 2   | Top navigation that can auto-hide                                      | New ticket **#104** (Phase 6)                                        |
| 3   | Admin: the sessions a user is signed in on                             | New ticket **#98** (Phase 3)                                         |
| 4   | Admin: location of each session and each connection                    | New ticket **#99** (Phase 3)                                         |
| 5   | Remove Roles from the Connections page                                 | New ticket **#100** (Phase 3)                                        |
| 6   | Release a team device from the Connections page                        | **Already exists**, no ticket                                        |
| 7   | Remove the "not open in memory" banner                                 | **#100**                                                             |
| 8   | A "remove event from memory" button                                    | **#100**: Disconnect everyone, screens wait for a click to reconnect |
| 9   | Answered questions can't be edited; the rest can be, even during a run | New ticket **#95** (Phase 4); replaces #12's rule                    |
| 10  | Clear one question's answers (Run and Questions pages), and its grades | New ticket **#96** (Phase 4)                                         |
| 11  | Judge coverage gaps                                                    | Added to **#28**                                                     |
| 12  | Dropdowns in grid tables (question type, role)                         | New ticket **#101** (Phase 5)                                        |
| 13  | Insert a question in between                                           | New ticket **#102** (Phase 5)                                        |
| 14  | Reorder teams                                                          | New ticket **#105** (Phase 5)                                        |
| 15  | Away detection                                                         | New ticket **#97** (Phase 4)                                         |
| —   | Run page shows and changes every setting                               | **#23** rewritten                                                    |

---

## 2. Phase 4 — Running an event (new order)

### #95. Freeze questions once a run starts; edit only unanswered ones (new)

Replaces the rule #12 shipped (every question edit refused while the run is in progress or paused).

Goal: once a run has started, the question set is frozen so answers and results stay trustworthy, with just enough room to fix mistakes in questions nobody has answered yet.

- A question is **answered** when it has any row in `answers` (any team, even a blank answer). Answered questions can't be edited: prompt, type, points, timer, clarification and translations' prompts are locked.
- **Answer-key corrections** are the one exception. On an answered question, the answer key can be corrected at any time, in any run status, as long as the question isn't graded:
  - The key is the True/False answer, the Fill in the blank answer parts, and a Points question's answer text, in every language.
  - A correction regrades the saved answers automatically (`auto_points_awarded`, #64).
  - **Graded** = any answer to the question has a grader (#106). Automatic points alone don't count.
  - To correct the key of a graded question: clear its grades (#96), correct the key, then judges grade again.
- Questions with no answers stay fully editable in every run status, including in progress and paused.
- **Who:** editing questions, correcting keys and clearing answers or grades is for owners and admins. Judges only grade.
- **Adding, deleting and moving questions** is allowed only when the run is not started **and** the event has no answers. That's the same rule the event file import already uses (`importLock` in `services/runs.ts`), so both share it. "Back to start" keeps answers, so it isn't enough on its own; Erase all answers (or clearing each answered question, #96) is what reopens it.
- The Questions page shows the frozen state with a banner (why, and how to reopen it), hides Add/Insert/Delete when they're not allowed, and shows answered rows read-only.
- **Languages stay locked** while the run is in progress or paused: adding or removing a language changes what teams see and which language each team uses.
- The server refuses edits to answered questions (not only the page), with a clear message. The Questions page shows answered rows as read-only, with a hint saying why and pointing to #96 (clearing the answers makes it editable again).
- **Screens always show the question from the database.** Today the host's Run page builds the live item from the questions it loaded when it opened and sends the whole thing to the server, which saves it in `runs.active_item`. That has to change:
  - The host sends only _which_ item (question id, or slide number, or title) and which step (reading / open / answer).
  - The server builds the item from the database and broadcasts it.
  - When a question that's on screen (or open on any host's Run page) is edited, the server rebuilds it and sends it again, so the presenter, teams and Run pages update without a reload.
  - The Run page's question list refreshes when a question is edited (a "question changed" message). Questions can't be added, deleted or moved during a run, so the list itself never changes under it.
- Event file import (#91) keeps its current rule (blocked while a run is in progress or the event has answers). No change.
- Update `docs/WEBSOCKET_ARCHITECTURE.md`.

This is the foundation for #24 (the navigator needs a server-owned question list anyway), so it goes first.

### #96. Clear one question's answers, or its grades (new)

**Clear grades** (for correcting a graded question's key, #95):

- Removes judges' points (`points_awarded`) and the graders (#106) on every answer to that question. Answers and automatic points stay.
- On the Grade page (owners and admins only; judges don't see it) and the Questions page (graded rows, next to the locked key).
- Confirm first ("Judges will need to grade question 12 again"). Results update; open Grade screens update.
- With #28's per-judge marks, it clears every judge's mark on that question.

**Clear answers:**

- A **Clear answers** action for one question, on the Run page (the live question and, with #24, any question in the navigator) and on the Questions page (answered rows).
- Confirm first, saying how many teams' answers are deleted and that grades for them go too.
- Deletes the question's rows in `answers` (judges' and automatic points with them). The question becomes editable again (#95).
- The server sends updated results (`RESULTS_CHANGED`) and tells open Grade screens; team screens drop their saved answer for it.
- Owner and admin only; logged like the existing reset actions.
- Pairs with #26's Erase all answers (already shipped), which does the same for every question.

### #106. Record who graded each answer (new)

Today a question's graded mark is a plain `questions.graded` true/false, and a team's points (`answers.points_awarded`) don't record who gave them. Nothing says who graded what, or when.

**The mark is per answer, not per question.**

- `answers.graded_by` (user) and `answers.graded_at`, set when a person (judge, admin or owner):
  - gives or changes that team's points, or
  - clicks **Mark graded** on a question: that records them on every answer to it they were shown (their teams, with #28) that has no grader yet, including automatically graded answers they accepted as they were.
- Automatic points alone leave the answer ungraded (shown as "auto" until a person confirms it).
- A question is **fully graded** when every answer to it has a grader. `questions.graded` goes away (a migration carries existing marks over as answers graded by "unknown").
- **Results** say whether they're final: "Not final: 3 questions still being graded" until every answer is graded.

**Where it shows:**

- **"My grading" on the Grade page, always visible**, so a judge sees at a glance whether their job is done:
  - Progress over the questions they're responsible for: "34 of 40 questions done", with the remaining ones listed or highlighted (click to jump).
  - When it's all done: a clear **"All your questions are graded"** state.
  - Their responsibility is every question until #28 adds assignments; then it's their assigned questions × their assigned teams.
  - A question is done for them when every answer in their part has a grader (them or anyone else).
- **Each question** on the Grade page shows who graded it: "Graded by Maria, 10:42", or with a team split "Maria (10 teams) · 10 teams left", then "Maria, Joe" when complete.
- **Each team's points:** hovering shows who graded that answer and when.
- **Questions page:** graded rows show who graded them and when (next to the locked key, #95).

**Clearing and auditing:**

- Clear grades (#96) clears the graders and judges' points on that question's answers; the audit log records who cleared them.
- This replaces #28's "marks per judge" idea. It still works when assignments change mid-event (a judge added on the day, teams moved between judges), because nothing depends on the assignments at the time someone graded.

### #23. The Run page shows every setting, and changes them in place (rewritten)

The Run page becomes a dashboard: a glance tells the host the run's state _and_ how it's set up.

- Every setting is **visible on the Run page with its current value**, and **changeable right there** (toggles, number inputs), grouped in one compact settings area next to the live state. A modal is used only if some setting doesn't fit; the default is in-page.
- Settings:
  - **Auto-lock questions** (on by default). Off: questions stay unlocked until the host locks them. Judges can only grade locked questions, so Complete locks every question and/or the Grade page offers to lock an unlocked one.
  - **Question timers** (on by default). Off: questions open with no time limit.
  - **Allow Next before time is up** (off by default).
  - **Grace period** (seconds), moved from today's inline input.
  - **Auto-advance when the grace period ends** (from #21, off by default).
  - **Away detection** on/off and its **away grace period** (from #97).
- Stored in one `runs.settings` JSONB column, validated with Zod, so later settings don't need a migration. `runs.grace_period` moves into it.
- Changes take effect for the next question opened; changing them mid-question doesn't change a running timer.
- Only the controlling host can change settings (#93); observers see them read-only.

### #97. Away detection (new)

Shows when a team's device leaves the event page, and keeps a fair count of the time away.

- **Away** = the team page's tab is hidden or its window loses focus. **Back** = visible and focused again. The team page reports both to the server.
- **Host sees it immediately.** The moment a team goes away, its row on the Run page shows "away" with a live "away for 0:12". No grace period for this.
- **The grace period applies to every absence**, not just the first. For each absence, only the time _beyond_ the grace period is added to the team's total. Example with a 5 s grace period: away 3 s → adds 0; away 20 s → adds 15 s.
- **Host sees each team's total** time away since the run started (counted time only), next to its connection status.
- **Team screen shows it too:**
  - After coming back from an absence that went over the grace period, a notice: "You were away 20 s; 15 s counted (5 s grace)."
  - The team's running total is always visible on their screen (small, not alarming), so the host's number is never a surprise.
- **Host can reset a team's away counter** (e.g. after a technical problem), with a confirm. The team's screen updates to match.
- "Back to start" and "Erase all answers" reset every team's counter.
- **Settings** (in #23): on/off (off hides everything on host and team screens) and the grace period in seconds.
- Totals are stored in the database (per team per run), so they survive a server restart and Reset in memory.
- A disconnected team (closed laptop, lost network) already shows as offline (#48); time offline counts as away only if it was away when it disconnected. Decide while building whether offline time should count.

### Existing Phase 4 tickets

- **#24 Navigator:** builds on #95 (the server owns the question list and builds each item). Navigator rows also show answered/can't-edit, and update live when questions change. Clear answers (#96) is available on any row.
- **#93 One controlling host:** also covers settings (#23) and away-counter resets (#97): only the controller can change them.
- **#21 Grace period:** countdown on Run and presenter, restart the timer at a custom value. Its auto-advance setting moves to #23.
- **#25 Pause:** unchanged.
- **#94 Results screen:** unchanged.
- **#28 Judge grouping:** assignments by questions, teams and languages, per-judge views, admin views and coverage gaps (below).
- **#17 Keyboard shortcuts:** unchanged.
- **#8 Language colors:** unchanged.

**#28 additions:**

- **Assignments have three dimensions**, combined (a judge grades an answer only if it matches all three); a dimension left empty means "all":
  - **Questions:** any mix of ranges and single questions ("1–10, 15, 22–25").
  - **Teams:** any set of teams.
  - **Languages:** one or more of the event's languages. For judges who only speak one language: assigning Spanish is easier than picking every Spanish team, and it follows the teams if a team's language changes.
  - Each dimension is set separately; a judge can have any combination of them. Example: Maria = questions 1–20, language Spanish → every Spanish-language team's answers to questions 1–20.
  - One assignment per judge (these three dimensions together).
- **Editing assignments on the Permissions page**, all in the same grid:
  - Each judge's row has an **Assignments** button that opens a detail row under the judge's name with three columns: **Questions**, **Teams**, **Languages**.
  - **Questions:** typed text ("1–10, 15, 22–25"), validated as you type: every number and range must be questions that exist; an invalid entry is flagged on the cell and not saved.
  - **Teams:** a multi-select. When the cell gets focus, a list opens under it showing each team's number and name (admins see names here; judges never do); tick teams with the mouse or keyboard (arrows to move, Space to tick, typing filters, Escape/Tab to close).
  - **Languages:** the same multi-select, showing each language's code and name.
  - Once the edit is done (detail row closed), the judge's row shows a summary under the name, so assignments are easy to read at a glance:
    - Questions on one line: "Questions 1–10, 15".
    - Teams one per line, number and name: "3 · Eagles".
    - Languages as code badges, all on one line: `ES` `FR`.
    - No summary = grades everything.
  - Needs #101's dropdown cell, extended to multi-select, so **#28 comes after #101**.
- **Judges never see team names**, as today: their views, the popover and gap messages show team numbers only, and the server doesn't send names to judge connections. Admins and owners see names.
- **Coverage gaps:** once judges have assignments, the Permissions page lists the question × team × language combinations no judge covers (e.g. "Questions 31–40, teams 7–9: no judge"; "Question 12, French teams: no judge"), and the Grade page notes it. Question ranges are by number, so inserting a question (#102) shifts what a range covers; the gap check catches that.
- **A judge's view** shows only the answers their assignment matches (questions × teams × languages). Unassigned questions and teams don't appear at all, whether the judge is looking or an admin is looking at that judge's view. A judge with no assignments sees everything (e.g. one added on the day).
- **"Graded" in a judge's view is about their part only, whoever graded it** (#106's per-answer graders). Example: Maria has questions 1–10 × teams 1–10.
  - An admin grades question 2 for teams 1–10. Maria sees question 2 as **graded**, even though teams 11–20 aren't graded yet. The admin sees question 2 as **partially graded**.
  - If the admin had graded only team 2 on question 2, Maria would still see question 2 as **missing grades** (team 1 and teams 3–10).
  - #106's "My grading" progress counts the same way.
- **Admin views on the Grade page** (owners and admins):
  - **All:** every question and team. Each question shows fully, partially or not graded ("12 of 20 teams graded").
  - **Per judge:** exactly what that judge sees (their questions × teams, graded as described above), so the admin can see what's left for that judge and grade it for them if needed.
  - **Judges popover:** a button opens a list of judges with a one-line summary each ("Maria: 8 of 10 questions done", "Joe: all done"). Clicking a judge's row switches to that judge's view; an "All" entry switches back.
  - Admins can grade in any view.
- Judges have only their own view; they can't switch to All or to another judge.

### Suggested order

1. #95 Freeze questions once a run starts
2. #106 Record who graded
3. #96 Clear one question's answers or grades
4. #23 Settings on the Run page
5. #97 Away detection
6. #24 Navigator
7. #93 One controlling host
8. #21 Grace period
9. #25 Pause
10. #94 Results screen
11. #28 Judge grouping + gaps
12. #17 Keyboard shortcuts
13. #8 Language colors

#98–#105 are independent (#106 is not: #96 and #28 build on it) and can go in between whenever convenient.

---

## 3. Phase 3 — Admin (new tickets)

### #98. The sessions a user is signed in on

- On the admin user page: one row per session with device/browser (from the user agent), IP, location (#99), signed in, last active, and **Sign out** for that one session (next to the existing Sign out everywhere).
- Migration: `sessions.ip`, `sessions.user_agent`, `sessions.location` (text), recorded when the session is created and refreshed when it's renewed if the IP changed.
- Client IP from Railway's forwarded headers (the same source `rateLimit()` uses; check while building).
- Maybe later: users see their own sessions on their profile.

### #99. Location for sessions and live connections

- Each session (#98), each host/presenter/judge/results connection, and each team device on the Connections page shows a city-level location ("Sacramento, CA").
- Looked up once per IP when the session is created or the socket connects, cached by IP in memory, stored on the session row. A failed or slow lookup never blocks sign-in or connecting; the location just shows "—".
- **Source: a geolocation service** (decided; section 6). Tentatively **IPLocate**, with ipgeolocation.io as the fallback.
- **First step of the ticket:** read the chosen provider's terms and confirm (1) the free key may be used in production by this app, (2) calls from a server are allowed, (3) HTTPS on the free tier, (4) the current free limit. If any fails, use the fallback.
- The lookup is one small function (`lookupLocation(ip)`) behind a `GEOLOCATION_API_KEY` Railway variable, so switching providers is a one-file change. Without the key (local dev, CI), locations show "—".
- Skip lookups for private and local IPs.

### #100. Connections page cleanup

- Remove the **Roles** section. It was added with the per-event connections page (#56/#89) to show who's on the event, but it repeats the Permissions page.
- Replace the "This event isn't open in the server's memory" banner with a small **Not open** badge in the header, where the run status badge goes.
- Replace **Reset in memory** with **Disconnect everyone** (below).
- (Release device is already on each team row, shown when the team has joined on a device. No change.)

**Disconnect everyone.** For when a live event gets into a bad state (e.g. a race condition): kick every screen out, then bring everyone back deliberately, together.

- Shown on the Connections page (admin and the event's tab) while the event is open in memory. Owner, admin or super admin; confirm first; logged in the audit log.
- If the run is in progress, it is **paused first**, so a running timer's time left is saved and nobody loses time while they're out. The host resumes once everyone is back. (Usually it's used between questions, but this covers the case where a question is open.)
- The server drops the event from memory and closes every connection (host, presenter, judges, results, teams) with a "disconnected by an admin" close code.
- Every screen stops reconnecting and shows a full-screen message: "Disconnected by an organizer. Wait for the go-ahead, then click Reconnect." with a **Reconnect** button.
- Reconnect **reloads the page** (so it also picks up a new deploy) and connects again. The first screen back sets the event up from the database. Team devices keep their device token, so teams come back without their join code.
- Until someone clicks Reconnect, nothing reconnects on its own, so the room can be told "everybody go back now".
- Away detection (#97) doesn't count time while a team is disconnected this way.
- The host's Run page shows the same message and button. The admin who pressed it stays on the Connections page, which shows the event as Not open until screens come back.
- Update `docs/WEBSOCKET_ARCHITECTURE.md` with the close code.

---

## 4. Phase 5 — Questions & data entry (new tickets)

### #101. Dropdowns in grid tables

Help people know what to enter in cells with fixed choices: question type (Points / True-False / Fill in the blank) and role (Admin / Judge).

- A select cell for `GridTable`: as soon as the cell gets focus (click or Tab), its options open in a list under it.
- Arrow keys move, Enter or Tab picks (Tab also moves to the next cell), Escape closes without changing, typing filters ("t" → True/False).
- Pasting from a spreadsheet still works (accepts the codes `P`/`TF`/`FB` and the labels).
- Replaces today's click-to-change behavior in those cells.
- Built so #28 can reuse it as a **multi-select** (ticked items, Space to tick, the cell shows the picked items), for judges' teams and languages. The multi-select variant can ship with #28 or here.

### #102. Insert a question in between

- An **Insert above** (or below) action on each row adds an empty question there and renumbers the ones after it.
- Follows #95's rule for adding questions: only when the run is not started and the event has no answers. So numbers never shift under a run or under saved answers.
- Renumbering hits `UNIQUE (event_id, number)`, so it's a two-step update in one transaction (shared with #105).

### #105. Reorder teams

- Move a team up or down (or drag its row) to change its number; the teams after it renumber.
- Join codes, devices, answers and away totals follow the team, not its number.
- **Not allowed while the run is in progress or paused**: a team's number is how the host, presenter and judges refer to it during the event, so it can't change under them. The server refuses it, and the Teams page hides the move controls with a note, like the languages lock. Allowed when the run hasn't started or is completed.
- Judge assignments by team (#28) follow the team; if they're stored as number ranges, the coverage-gap check flags what moved.
- Same two-step renumbering as #102.

---

## 5. Phase 6 — Dashboard & navigation (new tickets)

### #103. Remove footers except on Run and Grade

- Permissions, Slides, Languages and Results lose their footers. Their buttons move to the **top of the grid, next to Copy all**, at the same small size as Copy all, keeping their colors (e.g. a primary Add stays primary).
- **Run and Grade keep their footers**: they hold controls used constantly during the event.
- Check every page for footers when building (the five found today: Permissions, Grade, Slides, Languages, Results).

### #104. Top navigation that can auto-hide

- An **icon in the navigation bar** turns auto-hide on.
- With auto-hide on, the bar slides up out of view and leaves a **small handle** behind (design TBD: e.g. a thin strip along the top edge or a small tab with a chevron).
- **Hovering the handle** slides the navigation back down. **Clicking anything in the navigation** (a link, a menu) does its job and the bar hides again. Moving the mouse away also hides it.
- The same icon in the revealed bar turns auto-hide off.
- Tablets have no hover: tapping the handle reveals the bar. Keyboard focus on the handle reveals it too.
- The choice is remembered per browser (local storage).
- The announcement banner stays visible (or shows on the handle) so announcements aren't hidden.

---

## 6. Decisions and background

### "Reset in memory" → Disconnect everyone (decided)

Decided: replace Reset in memory with **Disconnect everyone** (#100), where screens wait for a click to reconnect. Background on why a plain "remove from memory" wouldn't work:

- When the first screen of an event connects (Run, presenter, Grade, Results, or a team), the server sets the event up **in memory**: the run status, what's on screen, the timer, and a list of every connected screen. It's read from the database.
- While any screen is open, the server works from that in-memory copy and writes changes to the database as they happen (answers, grades, locks, what's on screen, the timer's deadline).
- When the **last screen closes**, the server drops the event from memory by itself. That's what "isn't open in the server's memory" means: no screens are open right now.
- **Reset in memory** drops the event from memory _now_ and closes every screen's connection. Every screen reconnects on its own within a second or two, and the first one to reconnect sets the event up again from the database. A running timer keeps its deadline (it's saved). Answers and grades are untouched. It's the "turn it off and on again" for a live event whose state looks wrong.

So a plain "remove from memory" button would do exactly what Reset does: as long as any screen is open, it reconnects and the event is back in memory a second later. And with no screens open, the event is already out of memory.

Disconnect everyone fixes that by telling screens not to reconnect until a person clicks Reconnect.

### Auto-hiding navigation (#104, decided)

Handle that you tap on tablets, keyboard-reachable, choice remembered per browser, and moving the mouse away hides the bar: all agreed.

### Where locations come from (#99) — decided: a service

Decided: a geolocation service with a generous free tier. Tentative pick **IPLocate**: about 1,000 lookups a day with city-level data on the free tier, updated daily. **ipgeolocation.io** (about 1,000 a day) is the fallback. No independent accuracy comparison of these providers turned up, so the pick rests on the free-tier terms. BigDataCloud publishes a daily accuracy report, but its free-tier figures conflict between sources, and its well-known free API is meant for browsers looking up their own IP, not for calls from a server. Terms are checked as the ticket's first step (#99). The options as weighed:

Accuracy, in general: IP location is reliable for country and usually right for the region; **city is approximate**. It works well for fixed connections (a church's or school's Wi-Fi, home internet). **Phones on mobile data** often show the carrier's gateway city, which can be a big city hours away, not where the phone is. VPNs and corporate networks show the VPN's or company's location. So: good for "this team device is on the venue's Wi-Fi in Fresno", unreliable for "this phone is in Fresno".

**Option A: download a city database and look up locally.**

- DB-IP Lite City (CC BY 4.0, no account; credit "IP data by DB-IP" on pages that show locations) or MaxMind GeoLite2 City (free account and license key).
- Downloaded during the Railway build into the app's image, **not the volume**, so the avatars volume isn't affected. Each deploy gets a fresh copy; no separate refresh job.
- Cost: roughly 100 MB+ of file and, with the usual reader, about that much **memory** in the running server, on Railway's smallest plan. Private: no IPs leave the server.

**Option B: call a geolocation service.**

- Free tiers with city data (vendor claims, to verify before building): IPLocate (about 1,000 requests/day), BigDataCloud (about 10,000/month), ipgeolocation.io (about 1,000/day). IPinfo's free tier is country-only now; city needs its paid plan.
- Lookups happen once per new session and per socket connection, cached by IP, so an event day with ~30 team devices plus organizers stays far below these limits.
- Cost: no memory, an API key in Railway variables, and users' IPs are sent to that service.

Recommendation: **B** (an API service, cached), since lookups are rare and it keeps the server lean. Choose A if sending IPs to a third party is a concern.

---

## 7. Changes to `PBE_2027_PLAN.md` once agreed

- **Phase 3:** add #98, #99, #100.
- **Phase 4:** add #95, #96, #97; rewrite #23 as above; note #21's auto-advance moved to #23; add coverage gaps to #28; replace the order with section 2's.
- **Phase 3:** also reword the "Reset an event in memory" line to Disconnect everyone (#100).
- **Phase 5:** replace the "#12 Lock question editing during an event" line with #95's rule (marked as superseded); add #101, #102 and #105.
- **Phase 6:** add #103 and #104.

## 8. Changes to GitHub issues once agreed

- Create #95–#106 with phase labels, on the PBE 2027 project, in Todo.
- **#23:** rewrite its body as above (title: "Run page: show and change every setting").
- **#24:** depends on #95; answered state and live updates in rows; Clear answers on rows.
- **#28:** add coverage gaps.
- **#21:** auto-advance moved to #23.
- **#93:** settings and away resets are controller-only.
- **#12 (closed):** comment that #95 replaces its rule.
