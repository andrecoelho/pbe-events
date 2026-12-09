---
title: Question types
description: Points, true/false and fill in the blank questions, and how each one is graded.
---

Every question in an event has one of three types. The type decides what teams see on their devices, how they answer, and whether judges grade the answer or Run PBE grades it for them.

| Type              | Teams answer with      | Points           | Graded by                    |
| ----------------- | ---------------------- | ---------------- | ---------------------------- |
| Points            | Free text              | You choose       | Judges                       |
| True/False        | A True or False button | You choose       | Run PBE, judges can override |
| Fill in the blank | One box for each blank | 1 for each blank | Run PBE, judges can override |

![The questions page, with points, true/false and fill in the blank questions in English and Spanish](./images/questions-page.webp)

## Points

The classic PBE question: teams type their answer, and judges award anything from zero to the question's points. Use the **clarification** to tell judges what counts, such as other acceptable names or how to split partial credit.

:::tip
Judges see the clarification next to every team's answer while grading, so a line like "Accept Belteshazzar" saves a discussion on the day.
:::

## True/False

Teams tap **True** or **False**. The correct answer belongs to the question, not to each language, so a statement translated into Spanish keeps the same answer as the English one.

## Fill in the blank

Mark each blank in the prompt with two or more underscores. The answer has one part for each blank, separated by commas (`defile, meat`). In the event file, put quotes around an answer with commas, as spreadsheets do:

```csv
[Questions]
#,Type,Points,Seconds,True/False,Language,Prompt,Answer,Clarification
3,Fill in the blank,2,30,,en,Daniel purposed not to ___ himself with the king's ___.,"defile, meat",
3,Fill in the blank,2,30,,es,"Daniel propuso no ___ con la ___ del rey.","contaminarse, comida",
```

A fill in the blank question is always worth 1 point for each blank, so the question above is worth 2 points. Run PBE sets the points itself.

:::tip[An answer with a comma in it]
With a single blank, the whole answer is that blank's, commas and all (`Shadrach, Meshach and Abednego`). When one of several blanks needs a comma, separate the parts with `|` instead: `Shadrach, Meshach and Abednego | Babylon`.
:::

:::caution[Every language needs the same blanks]
If the English prompt has two blanks, the Spanish one must have two as well. The questions page and the event file import both point out a translation that doesn't match.
:::

### How answers are matched

Run PBE grades true/false and fill in the blank answers as soon as teams submit them. Matching ignores:

- upper and lower case,
- accents (_Daniel_ matches _Dániel_),
- punctuation and extra spaces.

A judge's score always wins over the automatic one, and correcting the answer key regrades every answer already given.
