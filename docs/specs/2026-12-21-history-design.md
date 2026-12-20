---
title: history
date: 2026-12-21
status: approved
---

# history: Design

## Problem

dlcount returns a download count and forgets it. Nobody can tell from one number whether a package is growing quickly, slowly or not at all. rizukirr-web already calls `downloads()` for many packages every Monday, but its `src/data/downloads.json` holds only the latest counts. dlcount should keep counts over time in a CSV file and show growth from it.

## Goals

1. `save(result, file)` from `dlcount/history` adds one row to a CSV file, and creates the file, its header and its missing parent folders on the first save. Criterion: tests show one header and one row after the first save, and the earlier bytes unchanged with one more row after the second.
2. `dlcount <link or name> --save` prints the count as it does without `--save`, adds a row through `save`, and prints the file path to stderr. The default file is `~/.config/dlcount/history.csv`, and `--file <path>` picks another. Criterion: tests for the default path and for `--file`, and one live run on a real package. With `--json`, stdout holds only the JSON result.
3. A failed lookup writes nothing. A failed write still prints the count, prints the error to stderr and exits 1. Criterion: a test for each.
4. `dlcount stats [--file <path>]` prints one table for all-time totals and one for recent downloads, with the columns, calculations and order in the Approach section. Criterion: tests for growth values, each trend, several saves in one UTC day, uneven gaps, an earlier count of 0, a falling count, too few saves and the order of both tables, plus a run of the real command on a prepared CSV.
5. Bad input never damages a file or gives wrong statistics. Criterion: tests show that `save` refuses an invalid result and a file with a different header and leaves the file unchanged, and that `stats` exits 1 and names the line number of a damaged row.
6. `dlcount stats` with no file explains how to make the first save and exits 1. Criterion: a test.
7. `dlcount/history` and the command work from the packed tarball. Criterion: `npm pack`, install into an empty folder, then import `save` with types and run `--help` and `stats`.
8. The README and `--help` document saving, `stats`, the file path, the CSV columns, `save` and a cron example. Criterion: each is present, and a test checks that `--help` names `--save`, `--file` and `stats`.

## Non-goals

- Charts, a background service, a built-in schedule or online storage.
- Filling in past npm or PyPI counts.
- Checking every package already in the file with one command.
- Editing, merging or deleting saved rows.
- Statistics as a library function or as JSON.
- Changing rizukirr-web. That is a later change in that repo, after the new version is published.
- Publishing to npm or pushing. The user does these.

## Constraints

- `src/index.ts` and the behaviour of `downloads()` do not change.
- The constraints in `docs/specs/2026-12-13-dlcount-design.md` still hold, including no runtime dependencies, Node 26 or later, and commits without a co-author line.
- The file format must stay readable by later versions.
- The default path is the same on every platform, inside the user's home folder. Only the command knows it. `save` always needs a path.
- Nothing is written unless the user passes `--save` or code calls `save`.
- The GitHub token is never written to the file.

## Approach

One append-only CSV file holds every package. Growth is calculated each time `stats` runs and is never stored.

### Units

- `src/index.ts` looks up counts.
- `src/history.ts` adds a row, reads the file and calculates growth. It depends on the types in `src/index.ts` and on Node's file functions. `package.json` publishes it as `dlcount/history`, and `save` is its only documented function.
- `src/cli.ts` reads the options, knows the default path and prints the tables.

```ts
export function save(result: DownloadCount, file: string): Promise<void>
```

### File

```csv
saved_at,source,name,count,period
2026-12-20T09:00:00.000Z,npm,react,123456,all-time
```

- `saved_at` is the time of the save in UTC, as ISO 8601.
- The other columns hold the fields of `DownloadCount` as they are.
- Every save adds a row, even several on one day.
- `save` refuses an unknown source or period, a count that is not a whole number of 0 or more, and a name that is empty or has a comma, a double quote, a space or a line break. Values therefore never need CSV quoting.
- An empty file is treated as new. A file with a different header is refused.
- If the last line has no line break, `save` adds one before the new row.
- Reading accepts both LF and CRLF line endings. Any other difference from the format is a damaged row.

### Statistics

Rows belong to the same package when `source` and `name` match exactly. Rows are sorted by `saved_at`. For each package, only the last save of each UTC day is used. "Latest" is the newest of those saves and "previous" is the one before it.

All-time totals, for rows with the period `all-time`, have the columns Product, Source, Latest, Gained, Per day, Growth and Trend:

- Gained is latest minus previous. It can be negative, for example when a GitHub release is deleted.
- Per day is gained divided by the exact time between the two saves, in days.
- Growth is gained as a percentage of previous.
- Trend compares per day with the same figure for the two saves before it, so it needs saves on three UTC days.
- The highest per day comes first.

Recent downloads, for rows with the period `180-days` or `month`, have the columns Product, Source, Period, Latest, Change, Growth and Trend:

- Change is latest minus previous, and growth is that change as a percentage of previous.
- Trend compares latest with previous.
- The highest growth comes first.

In both tables, a trend more than 10% above the earlier figure is "speeding up" or "rising", and one more than 10% below it is "slowing down" or "falling". Anything else, including exactly 10%, is "steady". The 10% is taken from the size of the earlier figure without its sign. When the earlier figure is 0, any increase counts as up and any decrease as down.

A value that cannot be calculated is shown as `-`, including growth from a previous count of 0. Packages without the value a table is sorted by come last, and ties are sorted by name and then source. A table with no packages is left out.

### Command rules

- The word `stats` as the only argument runs the statistics. A package named `stats` is looked up by its link.
- `stats` cannot be combined with `--save`, `--json` or `--source`.
- `--file` needs `--save` or `stats`.
- Breaking a rule prints an error to stderr and exits 1.

### Decisions

The user's answers: a feature for everyone who uses dlcount, a CSV file on each user's machine, saving only when asked, a growth table, and `~/.config/dlcount/` as the folder on Linux.

In the pushback, the user first chose the smaller version, with saving only in the command. Reading rizukirr-web then showed that its weekly job uses the library, so command-only saving would miss its counts. The user chose to add the `save` function to the library.

## Alternatives considered

- A CSV file in the current folder. It needs no default path, but running from two folders splits the history without warning.
- One CSV file per package. Each opens as a clean sheet, but names with `/` or `@` need safe file names, and comparing packages means combining files.
- Saving only in the command. The weekly job in rizukirr-web would fetch every count twice and keep its package list in two places.
- A `save` option on `downloads()`. It would add file writing to the lookup, which also runs on hosts that do not allow writing.
- A shared online database. It needs a server, running costs and protection against fake numbers.

## Testing

`node --test` with temporary folders and no network. Growth is tested with fixed timestamps in prepared CSV text. Command tests spawn the real command with a temporary home folder, so they never touch the user's own history. Saving on a successful lookup is tested without the network by preloading a stubbed `fetch` into the spawned command. The live `--save` run and the tarball check are each run once at the end.

## Open questions

N/A: all settled above.
