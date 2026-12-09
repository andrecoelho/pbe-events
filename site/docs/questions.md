---
title: Questions and slides
description: Write an event's questions in every language, add slides and pause slides between them, and paste from a spreadsheet.
---

The **Questions** page holds the whole event in order: every question with a row for each language, and the slides shown between them. It works like a spreadsheet: click a cell to change it, and changes save as you type.

![The questions page, with points, true/false and fill in the blank questions in English and Spanish](./images/questions-page.webp)

## Add questions

Choose **Add Question**. Each question has:

| Column      | What it holds                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **#**       | The question's number. Type another number to move it.                                                                        |
| **Type**    | Points, True/False or Fill in the blank: see [Question types](/docs/question-types).                                          |
| **Pts**     | What the question is worth. Fill in the blank questions are always 1 point for each blank.                                    |
| **Seconds** | How long teams have to answer once the question is open.                                                                      |
| **T/F**     | The answer to a true/false question, the same for every language.                                                             |
| **Prompt**  | The question, in each language.                                                                                               |
| **Answer**  | The answer key, in each language; judges see it while grading. For a true/false question, a clarification for judges instead. |

The number, type, points, seconds and true/false answer belong to the question; the prompt and answer have a row for each language. Judges see the answer key with its clarification next to every team's answer. A clarification for a points or fill in the blank question comes from the [event file](/docs/event-file)'s Clarification column.

Hover over a question to insert a question or slide above or below it, or to delete it.

### Move around like a spreadsheet

- <kbd>Tab</kbd> moves to the next cell, <kbd>Enter</kbd> finishes, <kbd>Esc</kbd> cancels. Tab past the last cell adds a new question.
- Drag across cells to select them, and copy them with <kbd>⌘</kbd> <kbd>C</kbd> (<kbd>Ctrl</kbd> <kbd>C</kbd> on Windows).
- Paste a block of cells from a spreadsheet into a cell, and it spreads across the cells from there, adding questions as needed.
- **Copy all** copies every question and slide, ready to paste into a spreadsheet.

To bring in a whole event at once, or to have an AI assistant write the questions, use an [event file](/docs/event-file) instead.

## Slides

Slides are shown between questions: a welcome, the rules, a word from the director. **Add Slide** adds one; its **#** is the number of the question it comes before, and its text goes on every screen.

To move a question or slide into a slide's place, type `s` and that slide's number in its **#**: `s3` puts it where slide S3 is, and S3 moves over one. This is how to put slides in order when several come before the same question.

### Pause slides

A pause slide is a break built into the event. **Add Pause Slide** adds one with the text "Break. We'll be back soon." Showing it pauses the event, and its **Seconds** set a countdown that starts when it is shown. Resuming the event moves on to the item after it.

You can also pause at any moment from the [Run page](/docs/run#pause-the-event), without a pause slide.

## Once the event has started

So that answers always match the question teams saw:

- **While the event is running**, questions and slides can't be added, deleted or moved. Their text can still be corrected.
- **Once teams have answered a question**, only its answer key can be corrected. Correcting it regrades the automatic grades. To change the rest, clear its answers with the button under its number.
- **Once a question is graded**, it is read-only. To correct its answer key, clear its grades first, then grade it again.

Under an answered question's number, the page shows who graded it and when.
