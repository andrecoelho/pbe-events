# The event file: import and export

One CSV or TSV file can hold a whole event: its name, languages, teams, questions with the slides among them, and permissions. It is the same layout the questions table copies and pastes, so it opens in any spreadsheet, and an AI assistant can write one. [`event-example.csv`](event-example.csv) is a complete example.

The organizers' version of this page, with examples an AI assistant can follow, is the docs page [`site/docs/event-file.md`](../site/docs/event-file.md) (`/docs/event-file`, #83); `/llms.txt` points AI assistants to it. Its CSV examples are imported by a test, so they must stay valid files.

Join codes, device tokens, answers, runs and results are never in the file, so sharing it never lets anyone join as a team. The Permissions section does hold people's email addresses.

## Format

- **Row 1** is `[PBE Event]` and the format version, `1`.
- Then come **sections**, in any order and each at most once. A section is a marker row (`[Questions]`), a header row naming its columns, and data rows.
- **CSV or TSV**: a tab in the first row means TSV; otherwise it's CSV (comma, or semicolon as some spreadsheets save it). Prefer CSV when an AI writes the file: models often turn tabs into spaces.
- Cells holding the delimiter, a line break or a quote are **quoted**, with quotes doubled (`"He said ""yes"""`). Quoted cells can span lines.
- Blank rows are ignored, as are the empty cells spreadsheets pad rows with. Header names are matched without case. A column a section doesn't know is ignored, with a warning.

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
S2,Pause,,10:00,,,"Break / Descanso",,
S3,Slide,,,,,"Get ready / Prepárense",,
3,Fill in the blank,2,30,,en,Daniel purposed not to ___ himself with the king's ___.,"defile, meat",
3,Fill in the blank,2,30,,es,Daniel propuso no ___ con la ___ del rey.,"contaminarse, comida",

[Permissions]
Email,Role
judge@example.com,judge
```

### Sections

| Section         | Columns                                                                                         | Notes                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `[Event]`       | `Field`, `Value`                                                                                | Row `Name`. The header row is optional.                                       |
| `[Languages]`   | `Code`, `Name`, `Color`                                                                         | Codes are matched without case. Color is optional (see below).                |
| `[Teams]`       | `Name`, `Language`                                                                              | Language is a language code. It may be empty when the event has one language. |
| `[Questions]`   | `#`, `Type`, `Points`, `Seconds`, `True/False`, `Language`, `Prompt`, `Answer`, `Clarification` | One row per question per language, one per slide. See below.                  |
| `[Permissions]` | `Email`, `Role`                                                                                 | Role is `owner`, `admin` or `judge`.                                          |

A language's **Color** (#8) is `#rrggbb` (or `#rgb`), the color its code has on the Grade page. Export always writes it. A language without one gets the one of the app's colors (`src/languageColors.ts`) that looks most different from the colors the event's other languages have.

### Questions

- **One row per question per language.** Rows with the same `#` are one question. A row with an empty `#` belongs to the question above, unless that question already has its language.
- The question's own columns (`Type`, `Points`, `Seconds`, `True/False`) are the same on each of its rows; an empty cell takes the other rows' value.
- Questions are added in the order they appear and numbered after the event's existing ones; the file's `#` only groups rows.
- **Every question needs a row for every language**: the file's `[Languages]` when they're imported, otherwise the event's. An export writes a row with an empty `Prompt` for a language the question isn't written in yet.
- `Type` is `Points` (`P`; the old `PG` and `PS` read as Points), `True/False` (`TF`) or `Fill in the blank` (`FB`).
- `Points` and `Seconds` are positive numbers.

| Type              | Answer                                                                                                 | True/False                                    | Points                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------- | --------------------------------------------------------------- |
| Points            | Each language's answer. Judges grade it.                                                               | Empty                                         | Required                                                        |
| True/False        | Empty                                                                                                  | `True` or `False`, the same in every language | Required                                                        |
| Fill in the blank | One part per blank, separated by commas (`"beginning, heavens"`; `\|` instead when a part has a comma) | Empty                                         | Ignored: 1 point per blank (a different number gives a warning) |

- A **blank** is 2 or more underscores in the prompt. Every language has the same number of blanks.
- A question still being written imports as it is, with a warning, the way the questions page saves it: an empty `Prompt` or `Answer`, or a fill in the blank question whose answer parts don't match its blanks or whose languages have different numbers of blanks. So an exported event always imports back.
- `Clarification` is optional for every type: grading notes for judges.
- For a True/False question, an `Answer` cell is read as the clarification (the questions table's "Copy all" puts it there), or as the answer when it says True or False and `True/False` is empty.

### Slides

Slides sit among the questions: each is one row of `Type` `Slide` or `Pause`, shown before the question that follows it (rows after the last question are shown at the end). Slides are numbered apart from the questions; an export writes `S1`, `S2`, … in `#`, which an import ignores.

- `Prompt` holds the slide's text, every language in it. An empty one (events from before slides sat among the questions can have one) imports as an empty slide, with a warning.
- A **pause slide** pauses the event when it's shown, and resuming goes on to the next item. `Seconds` is its countdown as minutes and seconds (`5:00`, up to `99:59`; plain seconds work too), or empty for none. A regular slide right after it (“Get ready”) gives teams a moment before the next question.
- The other columns stay empty.

## Importing

Importing **adds** to the event by default:

- **Languages** match by code. Existing ones are kept as they are (name and color); new ones are created.
- **Teams** match by name, without case. Existing names are skipped. New teams get new join codes.
- **Questions** and their slides are added after the existing questions (slides the event had after its last question stay before the added ones).
- **Permissions** match existing accounts by email. Emails without an account are skipped and listed. Each change follows the permissions page's rules: nobody becomes owner, and the owner's role doesn't change. The importer's own role never changes.
- **Event** sets the event's name.

**Replace all** replaces what the checked sections hold instead: the event's teams, questions (with their slides) or permissions are deleted first (the owner and the importer keep theirs). Replacing languages keeps the ones whose codes are in the file (taking the file's names, and its colors where it gives them), adds new ones and deletes the rest, with their translations. Teams on a deleted language need a new one (`teamLanguages`), unless the teams are replaced too. Replacing teams deletes their join codes and signs their devices out.

Teams and Questions need their languages: with Languages not imported, every language code they use must already be in the event.

The import is all or nothing. It is **locked** while the event's run is in progress or paused, and while the event has any recorded answers; erase them with `POST /api/events/:eventId/answers/reset` (the import dialog's "Reset answers").

## API

Importing into an event and exporting need a signed-in `owner` or `admin` of the event. Importing as a new event needs only a signed-in user.

### `POST /api/events/import`

Creates an event from the file, with the signed-in user as its **owner** (the events list's "Import"). Creating the event and importing into it are one transaction: a file that fails to import leaves no event behind. Otherwise it imports as below, into the empty event, so `replace` and `teamLanguages` don't apply and nothing is locked. The Permissions section adds the file's other accounts by the same rules; a row making someone else owner is skipped.

`multipart/form-data`:

- `file`, `sections` and `dryRun`: as below.
- `name`: the new event's name, up to 200 characters. Defaults to the file's Event name; it wins over that name when the Event section is imported. A dry run doesn't need one.

A `200` answers like the import below, plus `fileEventName` (the file's Event name, or `""`) and `event` (`{ id, name, roleId: "owner" }`, or `null` for a dry run). A `400` also covers a missing name.

```bash
curl -b cookies.txt -F file=@event.csv -F name="Spring Regional" http://localhost:3000/api/events/import
```

### `POST /api/events/:eventId/import`

`multipart/form-data`:

- `file`: the event file (`.csv`, `.tsv` or `.txt`, up to 5 MB).
- `sections` (optional): the sections to import, comma-separated (`languages,questions`). Every section by default; sections the file doesn't have are ignored.
- `replace` (optional): `true` to replace the checked sections instead of adding.
- `teamLanguages` (optional): JSON object of team id to language code, for teams whose language a replace deletes (#88).
- `dryRun` (optional): `true` to get the summary without saving anything.

A `200` answers:

```json
{
  "found": [
    { "name": "languages", "count": 2 },
    { "name": "questions", "count": 3 }
  ],
  "warnings": ["Questions, row 12 (“…”): 2 points, not 3, since fill in the blank is 1 point per blank."],
  "summary": {
    "saved": true,
    "sections": ["languages", "questions"],
    "replace": false,
    "languages": {
      "added": [{ "code": "es", "name": "Español" }],
      "kept": [{ "code": "en", "name": "English" }],
      "removed": []
    },
    "questions": { "added": 3, "removed": 0, "firstNumber": 8, "slidesAdded": 3, "slidesRemoved": 0 },
    "missingLanguages": [],
    "languageChoices": [
      { "code": "en", "name": "English" },
      { "code": "es", "name": "Español" }
    ],
    "lock": { "runInProgress": false, "answerCount": 0 }
  }
}
```

`summary` also has `event` (`changes`), `teams` (`added`, `skipped` names, `removed` count) and `permissions` (`added`, `changed`, `unchanged`, `skipped` with a `reason`, `removed`) for the sections imported. A dry run answers the same with `saved: false`, and reports a lock or teams needing a language instead of refusing.

Errors are `{ "error": message }`:

- `400`: the file has a problem, with its section and row (`Questions, row 14 (“…”): Seconds must be a positive number.`), or doesn't fit the event (a language code it doesn't have).
- `409`: a replace deletes a language teams still use; `missingLanguages` lists them (`code`, `name`, `teamCount`, `teams`) and `languageChoices` the languages they can move to. Send `teamLanguages`.
- `423`: locked; `lock` says whether the run is in progress or how many answers to reset.

```bash
curl -b cookies.txt -F file=@event.csv -F sections=languages,questions -F dryRun=true \
  http://localhost:3000/api/events/EVENT_ID/import
```

### `GET /api/events/:eventId/export`

Downloads the event file. `?sections=languages,questions` picks the sections (every section by default) and `?format=tsv` writes TSV instead of CSV. Languages are in code order, as are each question's language rows, so the same event always exports the same file.

```bash
curl -b cookies.txt -OJ "http://localhost:3000/api/events/EVENT_ID/export?sections=languages,questions"
```

The questions page exports and imports only Languages and Questions.
