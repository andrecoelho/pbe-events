---
title: The Run page
description: Run an event live: move through the questions, control the timer, pause, watch the teams' connections, and complete the event.
---

The **Run** page is where the host runs the event. What it puts on screen goes to the [presenter screen](/docs/presenter) on the projector and to every [team's device](/docs/team-devices) at the same moment.

![The Run page during question 1: the event outline, the question in English and Spanish with its timer, the teams and the run settings](./images/run-page.webp)

## Start and move through the event

Choose **Start** to put the first item on every screen. Then **Next** (<kbd>→</kbd> or <kbd>Space</kbd>) and **Previous** (<kbd>←</kbd>) move through the event: slides, pause slides and questions, in the order of the [Questions page](/docs/questions).

![The buttons at the bottom left of the Run page: Pause, Complete, Previous, Next, Lock Question and Clear Answers](./images/run-buttons.webp)

Each question takes three steps:

| Step        | Teams see                                                     | The presenter screen shows           |
| ----------- | ------------------------------------------------------------- | ------------------------------------ |
| **Reading** | The question in their language, without an answer box         | The question in every language       |
| **Open**    | An answer box, or True/False buttons, and the timer           | The question and the timer           |
| **Answer**  | The correct answer next to theirs, and **Challenge Question** | The correct answer in every language |

Teams can answer only while the question is open: until its time is up, plus a short grace period for answers already on their way. Once teams have moved on, the question is locked, so judges can grade it.

## The outline

**Show the outline** (<kbd>O</kbd>) lists every item in the event. The live item is marked **Live**, and each question shows whether it is locked, answered or graded.

![The event outline: three slides and five questions, with question 4 live and questions 1 and 3 answered and locked](./images/run-outline.webp)

Click any item in the outline to look at it on the Run page without changing what teams see: the page says **Not live** and what teams are seeing instead. Then:

- **Show this** (<kbd>Enter</kbd>) puts it on every screen. A question that is already locked stays locked, so teams see it without a timer and can't answer again.
- **Back to live** (<kbd>Esc</kbd>) returns to what teams are seeing.

While browsing, Previous and Next also move without changing what teams see. The **Reading**, **Open** and **Answer** buttons in the outline choose which steps of a question they stop at.

**Go to question** jumps to a question by its number.

## The timer

A question's timer starts when it opens, with the question's **Seconds**. The timer controls under the question:

- **Pause Timer** / **Resume Timer** (<kbd>T</kbd>): stops the countdown, for example while a team's device restarts. Teams can still answer.
- **Restart Timer** (<kbd>R</kbd>): starts the full time again. The arrow beside it starts a custom time instead.
- **End Timer**: ends the time now. No more answers are taken.
- **Remove Timer**: takes the time limit away; the question stays open until you move on.

![The timer controls at the bottom right of the Run page: Remove Timer, End Timer, Pause Timer and Restart Timer](./images/run-timer.webp)

## Lock a question

**Lock Question** (<kbd>L</kbd>) stops a question taking answers, so judges can grade it. With auto-lock on (the default), moving on from a question locks it for you. **Unlock Question** lets teams answer it again, for example when a team lost its connection while it was open.

**Clear Answers** removes every answer to the question on screen and their grades, so it can be asked again.

## Pause the event

**Pause** puts the pause message on every screen, such as for a break or a problem in the room. Under it you can:

- edit the **Pause message**,
- start a **Countdown**, such as `10:00`, and pause or remove it,

and **Resume** continues where the event was.

![The pause message on screen, with a 10:00 countdown running](./images/run-pause.webp)

A [pause slide](/docs/questions#pause-slides) pauses the event on its own when it is shown, with its own countdown. **Replace with pause message** swaps it for the pause message, if you need to say something else.

Pausing the event pauses the question timer too, and resuming resumes it.

## Complete the event

**Complete** ends the event: it locks the question on screen and every answered question, and every screen shows the completion message. Edit the message under **Completion message**, or turn it off to leave the last slide on screen.

### Reset

After completing, or before starting again, **Reset** offers:

- **Back to start**: the event goes back to before **Start**. Answers and locked questions stay as they are.
- **Unlock all questions**: every question can be answered again, for example to run the same event for another group of teams. Answers already given are kept with their grades; a team that answers again replaces its answer.
- **Erase all answers**: removes every answer and grade, and unlocks every question. Use it after a practice run. It can't be undone.

## Teams

The **Teams** panel shows a badge for every team: online or offline, and on each question whether it has answered or challenged. An offline team's badge says why, such as **Left the page**, **Connection dropped** or **Disconnected by an organizer**.

![The Teams panel: three teams online, two of them answered](./images/run-teams.webp)

Click a team for its join code and:

- **Copy join link**, to send it again.
- **New code**: the old code and link stop working. A connected device stays connected.
- **Disconnect**: sends the team's device back to the join screen. Use it when the team needs to switch devices and the old one is still connected.
- **Reset time away**, when [away detection](#run-settings) is on.

[Team devices](/docs/team-devices#when-something-goes-wrong) explains what each problem looks like from the team's side.

## Run settings

**Settings** on the Run page change how the event runs. Changes apply from the next question opened.

![The run settings panel, with each setting at its default](./images/run-settings.webp)

| Setting                          | Default   | What it does                                                                                                                                           |
| -------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auto-lock questions**          | On        | Moving on from a question's answer locks it. Off: lock each question yourself; **Complete** locks every answered one.                                  |
| **Question timers**              | On        | Questions open with their time limit. Off: no time limit; **Restart Timer** still starts one.                                                          |
| **Allow Next before time is up** | Off       | Lets you show the answer while teams still have time.                                                                                                  |
| **Grace period**                 | 2 seconds | Answers are still taken this long after the time is up, for answers sent at the last moment.                                                           |
| **Auto-advance when it ends**    | Off       | Shows the answer as soon as the grace period ends.                                                                                                     |
| **Away detection**               | Off       | Counts the time a team's page is hidden or loses focus, such as when they switch to another app. The [Results](/docs/results#time-away) page shows it. |
| **Away grace period**            | 5 seconds | Only the time beyond this, for each absence, counts.                                                                                                   |

## Run control

Several organizers can have the Run page open, but only one device controls the run. The others observe: they follow along and can browse, but their buttons don't change the run. **Take control** on an observing device makes it the one in control, for example when the host's laptop runs out of battery.

## Connections

The event's **Connections** page lists every screen connected to the event: the Run page, presenter screens, judges and results, and each team's device. **Disconnect everyone** pauses the run and disconnects every screen until each one clicks **Reconnect**, for example to get everyone onto a new Wi-Fi network.
