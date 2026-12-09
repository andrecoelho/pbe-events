---
title: Results
description: Each team's points and place, updated as judges grade, with point deductions for time away and adjustable place cutoffs.
---

The **Results** page totals every team's points as the judges grade, and places each team by its percentage of the event's points. Owners and admins see it; judges and teams don't.

Results update live, so you can watch them fill in while the last questions are graded.

![The Results page: twelve teams’ points on a chart and in a table, four teams in each of 1st, 2nd and 3rd place](./images/results-page.webp)

## The results table

Each team has a row, with its number, name and language, and:

| Column             | What it shows                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------- |
| **Rank**           | The team's rank by final points.                                                            |
| **Points**         | Every grade added up: a judge's points where there are some, otherwise the automatic grade. |
| **Time Away**      | How long the team's page was away, when [away detection](/docs/run#run-settings) is on.     |
| **Deduction**      | Points an organizer takes off, for example for time away. Type it in.                       |
| **Final**          | Points minus the deduction.                                                                 |
| **Max Points**     | What the event's questions are worth in all.                                                |
| **Max Percentage** | Final points as a percentage of the max points.                                             |
| **Placement**      | 1st, 2nd or 3rd place: see [Places](#places).                                               |

Click a column's heading to sort by it.

An answer nobody has graded yet, on a points question, counts as 0 until a judge grades it.

## Places

PBE places teams by percentage, not by rank: by default, 90% or more is 1st place, 80% or more 2nd, and the rest 3rd. The chart on the page shows each team's bar against those bands.

- **Move a cutoff**: drag the edge of the 1st or 2nd place band. The cutoffs are saved with the event.
- **Change what counts as 100%**: by default it is the event's max points. Some events instead count the best team's score as 100%: click that team's bar to use it, or type the points under **100% is**. A team above it is over 100%, still 1st place.

## Time away

With away detection on, the Run page counts the time each team's page was hidden or lost focus during the event, beyond the away grace period of each absence. Click a team's time away to see each absence, and when an organizer reset it.

Time away is a fact, not a penalty: Run PBE never deducts points on its own. Decide what it means for your event, then type a **Deduction** for the team. An empty deduction cell clears it. Teams never see their time away or deductions.

:::note
Away detection can't tell everything: a team that closes the page, or answers from a second device, isn't counted. Proctors in the room are still the best check.
:::
