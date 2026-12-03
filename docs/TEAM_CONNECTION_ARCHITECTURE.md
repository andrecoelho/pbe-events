# Team connections

How a team's device connects to a live event, when it counts as online or offline, who may take a team over, and what
the team and the host see when the connection is slow or gone. The live protocol itself is in
`WEBSOCKET_ARCHITECTURE.md`.

Status: decided Dec 2, 2026; being built in #110. Until then the code still works as `WEBSOCKET_ARCHITECTURE.md`
describes (the lasting device lock, the 2-minute reconnecting state).

## The rule

A team's device holds the team **only while it has a live connection**. There is no lasting lock: once the
connection is gone (page closed, network dropped, host disconnected it), any device with the team's code can join.

Replaces #44's "the first device holds the team until the host releases it" and #48's 2-minute "reconnecting" state.

The event is run with people watching every team: proctors raise a hand when a team has trouble, and the host pauses,
restarts or removes the timer. The app shows the host what's going on and stays simple; it doesn't try to recover or
police everything itself.

## States

| Status      | Means                                               |
| ----------- | --------------------------------------------------- |
| **Online**  | A socket is open.                                   |
| **Offline** | No socket. While offline, a badge says why (below). |

There is no "reconnecting" state.

Offline reasons, from how the socket closed:

| Reason                       | How the server knows                                                                                                             | When                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Left the page**            | Close code 1001, sent by the browser                                                                                             | At once                                                                             |
| **Connection dropped**       | 1006: the connection was cut off, or went silent and Bun's `idleTimeout` (10 s) gave up on it                                    | At once if cut off; about 12–16 s if silent (measured: ping at 8 s, closed at 12 s) |
| **Connection dropped**       | 1005 (a close with no code): the page closed its own socket because the connection looked broken (see "The page's own timeouts") | At once                                                                             |
| **Disconnected by the host** | The host clicked Disconnect                                                                                                      | At once                                                                             |
| — (no badge)                 | No device has connected since the server started                                                                                 | —                                                                                   |

The badge goes as soon as the team is online again, whichever device it's on. Reasons are kept in memory, so after a
server restart a team that hasn't come back shows offline with no badge.

## Scenarios

| #   | What happens                                         | Run page                                                                                                                   | Another device enters the code              |
| --- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1   | Tab or window closed                                 | Offline, Left the page                                                                                                     | Joins                                       |
| 2   | Page reloaded                                        | Offline + Left the page for under a second, then online                                                                    | Joins only if it gets in during that second |
| 3   | Navigated to another site                            | Offline, Left the page                                                                                                     | Joins                                       |
| 4   | Switched tab or app, page still open                 | Online, away (if away detection is on)                                                                                     | Refused                                     |
| 5   | iPad/phone backgrounded or locked                    | **To measure.** Online + away while iOS keeps the socket; Connection dropped once it ends it                               | Refused while online, joins after           |
| 6   | Wi-Fi drops                                          | Connection dropped after about 12–16 s                                                                                     | Refused until then, joins after             |
| 7   | Device dies, browser crashes                         | Connection dropped after about 12–16 s                                                                                     | Same as 6                                   |
| 8   | Same device, second tab                              | Online (the new tab takes over, the old one says so)                                                                       | n/a                                         |
| 9   | Device comes back after another device took the team | Its page says the team was opened on another device, with the join-again button (refused while the other device is online) | n/a                                         |
| 10  | Host disconnects the device                          | Offline, Disconnected by the host                                                                                          | Joins                                       |
| 11  | Server restarts or deploys                           | Teams drop and reconnect on their own                                                                                      | Any team not back yet can be taken          |

A device that drops and comes back before the server notices (within the idle timeout) takes its own connection back,
as a reload does today: its cookie identifies it.

## Joining

- The team page remembers the team's code on the device, whether it came from a `/join/CODE` link or was typed, so
  joining again never asks for it.
- `/api/join` refuses only while the team has an open socket. Otherwise the new device gets a token, replacing the old
  one. One Bun process, so the check and the claim can't race; a second server would need a rethink.

## Host: Disconnect

- **Release device** becomes **Disconnect**, with no confirmation: on the Run page's team menu and the admin page.
- The team page stops, doesn't reconnect on its own, and goes back to the join screen with a button to join again (the
  remembered code, one click).
- If the team clicks it, it's back. That's fine: the host sees it and deals with it in the room (or uses **New code**).

## Answers while offline

The answer queue (#50) stays, and works as it does today:

- Only one answer per question is ever on its way. A newer answer waits until the server has answered the one on its
  way, then the latest is sent (answers in between are skipped). So a slow server isn't flooded with retries.
- An answer that couldn't be sent (connection down) waits and is sent once the connection is back, if the question is
  still open.
- Answers waiting on a device that loses the team to another device are gone; the new device shows what the server
  saved.

The team page's banners ("Your answers will be sent as soon as the connection is back") stay.

## The page's own timeouts

Today the page closes its own socket and reconnects in two cases (`WebSocketManager.ts`):

- A message's ACK doesn't arrive within **2 s** (`ACK_TIMEOUT_MS`).
- The browser reports it went offline and isn't back within **10 s** (`SERVER_TIMEOUT_MS`).

Either way the page closes with no code, which the server sees as **1005**: counted as Connection dropped (above). With
a 2 s limit, a slow but working connection on saturated Wi-Fi makes the team blink offline and online.

**Decided:**

- A late ACK doesn't close the socket at 2 s; it turns on the Saving indicator (below).
- The page hangs up and redials when an ACK hasn't come within **15 s**, the same as the server's idle timeout (12–16
  s): by then the server has given up on the connection too, so both sides agree it's dead.
- A **heartbeat**, only when the page is quiet: every message the page sends (an answer, an away report) gets an ACK,
  so it already checks the connection. A ping goes out only after 5 s in which the page sent nothing (today it pings
  only once a minute, for the clock). Either way, a page whose connection is dead finds out within 15 s and redials.
  The 5 s is how often a quiet page checks, not how long the team waits for feedback: that's the 2 s Saving indicator.
- The browser's offline signal stays as it is.
- These live in `WebSocketManager`, which every live page uses (team, Run, grading, presenter, results), so they change
  for all of them. On the host's and judges' pages a late ACK has no Saving indicator; they keep today's error toast
  when a message fails.

## Saving an answer: what the team sees

Teams have seconds to answer, so they need to know at once whether the server has their answer: if it doesn't, they
raise a hand and the host pauses or restarts the timer.

The page knows which answer the server last confirmed for the open question (from ACKs, and from the saved answer the
server sends after a reload or reconnect), and which answer is the latest. The indicator compares the two:

| State                     | When                                                                                           | Shown                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Saved**                 | The latest answer is confirmed                                                                 | Checkmark. Most of the time, all they see                   |
| **Saving**                | The latest answer was sent 2 s ago or more and isn't confirmed yet (on its way or queued)      | Loading indicator; back to the checkmark when the ACK comes |
| **Not saved**             | The question closed (or the server refused the answer) and **no** answer of theirs is saved    | Red: nothing was saved                                      |
| **Last change not saved** | The question closed (or the server refused) and an **earlier** answer is saved, not the latest | Warning: an earlier answer counts, not the last change      |

Under 2 s the indicator stays as it was, so a quick save never flickers.

## Away detection

Away is counted only while the team is connected and its page is away. The absence ends when the page comes back, the
page leaves, or the connection drops. Ways around it (closing the tab, switching devices, airplane mode) are left to the
proctors; the docs say what is and isn't detected.

Simpler than today: the server ends an absence itself when the socket closes, so the page no longer stores open or
unsent absences on the device, and `pagehide` no longer starts an absence (the page is closing, which ends it). For a silent drop the server notices 12–16 s late; it ends the absence at the last time
it heard from the device (Bun's `pong` handler), not when it noticed.

## Run page

- Team box: grey offline, coloured online. No pulsing "reconnecting" state.
- Offline reason: an icon badge in the box's **top-left** corner (answer badge stays top-right, challenged stays
  bottom-right). Hover: "Left the page 0:42 ago", "Connection dropped 1:10 ago", "Disconnected by the host 0:05 ago".
- The red "left page" text under the box goes; the away time under the box stays.
- Legend, the width of the settings panel:
  - **Team status**, one row: Offline, Online (a filled box each).
  - **Badges**, two columns: Answer, No answer, Challenged, Left the page, Connection dropped, Disconnected by the host
    (each on an empty outlined box, so the badge stands out).

## Other pages

- Teams page: no connection information. The Joined / No device column and the Release device button go; the host
  disconnects a team from the Run page, where its status is live.
- Admin page: Disconnect instead of Release.

## Changes

- Server: `/api/join` checks for an open socket; drop `RECONNECTING_MS`, the offline timers and the `reconnecting`
  status; keep each team's offline reason and send it in `TEAM_STATUS`; Disconnect closes with its own close code.
- Server: end absences on close, using the last pong.
- `WebSocketManager` (every live page): ACK timeout from 2 s to 15 s (redial), a ping after 5 s with nothing sent.
- Team page: the save indicator (Saved, Saving, Not saved, Last change not saved); ACK ids from a counter instead of `crypto.randomUUID()` (not available on plain-HTTP LAN
  addresses in Safari).
- Team page: remember the code; the disconnected and "opened on another device" screens with a join-again button; drop
  the absence storage (the answer queue stays).
- Run page: status colours, reason badge, legend. Teams page: drop the device column and Release button. Admin
  page: wording.
- Tests: WebSocket protocol tests and browser tests for joining, refusing, takeover, disconnect, reasons and away.
- Docs: `WEBSOCKET_ARCHITECTURE.md`, and the organizer docs on what away detection does and doesn't catch.

## To measure first (iPad, #110)

On a real iPad, against a dev server on the local Wi-Fi, with the server logging each close code and time:

- Safari backgrounded (home, app switcher), screen locked, another app opened: does the socket stay up, and for how
  long? How does it end (1001, cut off, or silent until the idle timeout)?
- Is `visibilitychange`/`pagehide` (AWAY_START) received before iOS suspends the page?
- Tab closed, page reloaded, navigated away: 1001 as expected?
- Wi-Fi turned off on the iPad: close time.
