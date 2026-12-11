---
title: The event file
description: One CSV file that holds a whole event, so you can write it in a spreadsheet or ask an AI assistant to write it, then import it.
---

An event file holds a whole event in one spreadsheet file: its name, languages, teams, questions with the slides between them, and who can judge. Export one from any event to see your own, or write one from scratch and import it.

Because it is plain text in a fixed layout, any AI assistant can write one for you. Give it this page and your questions, and import what it writes.

Join codes, answers and results are never in the file, so sharing it never lets anyone join your event as a team. The Permissions section does hold people's email addresses.

## Ask an AI assistant to write it

1. Ask for an event file, with a prompt like the one below. It links to this page, so an assistant that reads web pages finds the format on its own. If yours can't, save [this page as Markdown](/docs/event-file.md) and attach it.
2. Paste or attach your questions, in any form: a document, a list, a scan of last year's questions.
3. Save the reply as a `.csv` file, then import it with **Import event** on the Events page.

```text
Write a Run PBE event file in CSV, following the format at {{site}}/docs/event-file.md
Languages: English (en) and Spanish (es).
Use the questions below. Every question needs an English row and a Spanish row.
Use Points questions worth 2 points with 30 seconds, unless a question says otherwise.
Put a pause slide with a 10:00 break after question 20.
Reply with only the CSV, in one code block.
```

:::tip[Ask for CSV, not TSV]
The file can be CSV or TSV, but AI assistants often turn tabs into spaces, and a TSV file without its tabs doesn't import. CSV survives being copied and pasted.
:::

If the import finds a problem, it names the section and row, like `Questions, row 14 (“Who interpreted…”): Seconds must be a positive number.` Paste that message back to the assistant and ask it to fix the file.

## A complete example

Every section, two languages, and each kind of question and slide. Copy it into a file named `event.csv` and import it as a new event.

```csv
[PBE Event],1

[Event]
Field,Value
Name,Regional 2027

[Languages]
Code,Name,Color
en,English,#406dce
es,Español,#fbf06f

[Teams]
Name,Language
Eagles,en
Águilas,es

[Questions]
#,Type,Points,Seconds,True/False,Language,Prompt,Answer,Clarification
S1,Slide,,,,,"PATHFINDER BIBLE EXPERIENCE

Daniel 1–6",,
1,Points,2,30,,en,Who interpreted the king's dream?,Daniel,Accept Belteshazzar
1,Points,2,30,,es,¿Quién interpretó el sueño del rey?,Daniel,Acepte Beltsasar
2,True/False,1,10,True,en,Daniel was taken to Babylon.,,
2,True/False,1,10,True,es,Daniel fue llevado a Babilonia.,,
3,Points,4,60,,en,"Name the four young men from Judah
who were trained in Babylon.","Daniel, Hananiah, Mishael, Azariah",1 point each; accept their Babylonian names
3,Points,4,60,,es,"Nombra a los cuatro jóvenes de Judá
que fueron instruidos en Babilonia.","Daniel, Ananías, Misael, Azarías",1 punto cada uno; acepte sus nombres babilónicos
S2,Pause,,10:00,,,"Break / Descanso

We'll be back in ten minutes.",,
S3,Slide,,,,,Get ready / Prepárense,,
4,Fill in the blank,2,30,,en,Daniel purposed not to ___ himself with the king's ___.,"defile, meat",
4,Fill in the blank,2,30,,es,Daniel propuso no ___ con la ___ del rey.,"contaminarse, comida",

[Permissions]
Email,Role
judge@example.com,judge
```

## How the file is laid out

- **The first row** is `[PBE Event]` and the format version, `1`.
- Then come **sections**, in any order, each at most once, and each one optional. A section is a marker row (`[Questions]`), a header row naming its columns, and its data rows.
- **CSV or TSV**: a tab in the first row makes the file TSV; otherwise it is CSV, with commas (or semicolons, as some spreadsheets save CSV).
- A cell holding a comma, a line break or a quote is **quoted**, with its quotes doubled: `"He said ""yes"""`. A quoted cell can span several lines.
- Blank rows are ignored, as are the empty cells spreadsheets add at the ends of rows. Header names are matched without case. A column a section doesn't know is ignored, with a warning.

| Section         | Columns                                                                                         | Notes                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `[Event]`       | `Field`, `Value`                                                                                | One row, `Name`. The header row is optional.                                       |
| `[Languages]`   | `Code`, `Name`, `Color`                                                                         | Codes are matched without case. Color is optional.                                 |
| `[Teams]`       | `Name`, `Language`                                                                              | Language is a language code. It can be empty when the event has one language.      |
| `[Questions]`   | `#`, `Type`, `Points`, `Seconds`, `True/False`, `Language`, `Prompt`, `Answer`, `Clarification` | One row for each question in each language, and one for each slide.                |
| `[Permissions]` | `Email`, `Role`                                                                                 | Role is `owner`, `admin` or `judge`. Emails without a Run PBE account are skipped. |

A language's **Color** is the color its code has on the Grade page, written `#rrggbb`. Leave it empty and Run PBE picks one that stands apart from the event's other languages.

## Questions

Each question has **one row for each language**. Rows with the same `#` are one question, and every question needs a row in every language of the event.

- `Type`, `Points`, `Seconds` and `True/False` belong to the question, so they are the same on each of its rows. A cell left empty takes the value from the question's other rows.
- `#` only groups the rows. Imported questions keep the file's order and are numbered after the event's existing questions.
- `Points` and `Seconds` are positive numbers.
- `Clarification` is optional: notes that judges see while grading.

| Type              | Answer                                                        | True/False                               | Points                  |
| ----------------- | ------------------------------------------------------------- | ---------------------------------------- | ----------------------- |
| Points            | The answer in that row's language.                            | Empty                                    | Required                |
| True/False        | Empty                                                         | `True` or `False`, the same on every row | Required                |
| Fill in the blank | One part for each blank, separated by `\|` (`defile \| meat`) | Empty                                    | Always 1 for each blank |

`Type` can also be written short: `P`, `TF` or `FB`. A **blank** is two or more underscores in the prompt, and every language needs the same number of blanks. See [Question types](/docs/question-types) for how each type is answered and graded.

A question that isn't finished yet still imports, with a warning, just as the Questions page keeps it while you write: an empty prompt or answer, or a fill in the blank answer that doesn't have one part for each blank. That way an exported event always imports back.

### Slides

Slides sit between the questions. Each slide is a single row with `Type` set to `Slide` or `Pause`, and it shows before the question below it; slides after the last question show at the end.

- `Prompt` holds the slide's text, with every language in it. A slide with no text imports as an empty screen, with a warning.
- A **pause** slide pauses the event while it's shown. `Seconds` is its countdown as minutes and seconds, like `5:00` (up to `99:59`), or empty for none. A regular slide right after it, like "Get ready", gives teams a moment before the next question.
- `#` can be anything (an export writes `S1`, `S2`, …), and the other columns stay empty.

## Just the questions

A file doesn't need every section. This one adds two questions to an event that already has English and Spanish. Import it from the event's page or the Questions page:

```csv
[PBE Event],1

[Questions]
#,Type,Points,Seconds,True/False,Language,Prompt,Answer,Clarification
1,P,2,30,,en,What did King Nebuchadnezzar's statue have for a head?,Gold,
1,P,2,30,,es,¿De qué era la cabeza de la estatua del rey Nabucodonosor?,De oro,
2,TF,1,10,False,en,Daniel's friends bowed to the golden image.,,They refused to bow
2,TF,1,10,False,es,Los amigos de Daniel se inclinaron ante la estatua de oro.,,Se negaron a inclinarse
```

## Importing

**Import event** on the Events page makes a new event from the file, with you as its owner. **Import** on an event's page or its Questions page adds to that event:

- **Languages** match by code. Existing ones stay as they are; new ones are added.
- **Teams** match by name. Teams the event already has are skipped; new teams get their own join codes.
- **Questions** and their slides are added after the event's existing questions.
- **Permissions** match accounts by email. Emails without an account are skipped and listed, and nobody becomes the owner.
- **Event** renames the event.

Choose **Replace all** to replace what the chosen sections hold instead of adding to it.

The import checks the whole file before it saves anything, so a file with a problem changes nothing. You can't import while the event is running or once it has answers; reset the answers from the import dialog first.

To see your own event as a file, use **Export** on the event's page.
