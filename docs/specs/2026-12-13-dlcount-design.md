---
title: dlcount
date: 2026-12-13
status: approved
---

# dlcount: Design

## Problem

Getting a package's download count means knowing each registry's API, its limits and what period its number covers. rizukirr-web carries that code privately and repeats it in two places. dlcount is a small npm package that takes a link, or a name plus a source, and returns the count with the period it covers.

## Goals

1. `downloads(link)` returns `{ source, name, count, period }` for a GitHub, crates.io, npm, JitPack, pub.dev, PyPI and Flathub link. Criterion: one test per source against a stubbed `fetch`, and one live run per source that returns a number.
2. `downloads(input, { source })` accepts a plain name, and lets `jitpack` or `github` be applied to a link of the other. Criterion: tests for a plain name per source, for a GitHub link with `source: "jitpack"`, and for an error when link and source cannot go together.
3. `period` is `"all-time"` for github, crates, npm and flathub, `"180-days"` for pypi, `"month"` for jitpack and pub. Criterion: asserted in each source's test.
4. npm counts are a real all-time sum. Criterion: a test shows consecutive windows of at most 365 days from 2015-01-10 to today with no gap or overlap, and that their counts are added.
5. GitHub counts cover every page of releases and skip drafts, checksum files and signature files. Criterion: a test with more than 100 releases, a draft, and a `.sha256` asset.
6. Failures throw `DlcountError` with a `code` of `bad-input`, `not-found`, `rate-limited` or `source-failed`, never a made-up number. Criterion: a test per code, including GitHub's 403 with no remaining requests.
7. The command `dlcount <link or name> [--source <name>] [--json]` prints the count and period, or the JSON result, exits 0, and on failure prints the message to stderr and exits 1. Criterion: tests that spawn the command for usage errors and `--help`, and a live run of the built command.
8. The package installs and works from its tarball. Criterion: `npm pack`, install into an empty folder, then import `downloads` with types and run the command.

## Non-goals

- A plugin system or any way for users to register sources. Sources are built in. The user chose six, then added Flathub.
- winget, Homebrew and Maven Central. Installers hosted on GitHub are already in the GitHub count.
- Several packages in one call, caching, retries, history, badges, a hosted service.
- Changing rizukirr-web to use this package. That is a later change in that repo.
- Publishing to npm, creating the GitHub repo, or pushing. The user does these.

## Constraints

Run limits: at most 3 verify rounds, at most $0 on paid runs

- No runtime dependencies. Dev dependencies are `typescript` and `@types/node` only. Tests use `node:test`.
- TypeScript, ES modules, Node 26 or later, MIT, author rizukirr, repository `github.com/rizukirr/dlcount`.
- Commits carry no co-author line.
- The library never reads environment variables. Only the command reads `GITHUB_TOKEN`. The token is sent only to `api.github.com` and never appears in output or errors.
- Names are validated per source and encoded before they go into a URL.
- The User-Agent names only the tool: `dlcount`.

## Approach

One table of sources in one package. Each entry has the hosts it recognises, a function that reads the name from a link, a check for valid names, its period and a function that fetches its count. `downloads()` picks an entry by link or by `source` and runs it.

Public interface:

```ts
export type Source = "github" | "crates" | "npm" | "jitpack" | "pub" | "pypi" | "flathub"
export type Period = "all-time" | "180-days" | "month"
export interface DownloadCount { source: Source; name: string; count: number; period: Period }
export interface Options { source?: Source; token?: string; fetch?: typeof fetch }
export class DlcountError extends Error { code: "bad-input" | "not-found" | "rate-limited" | "source-failed" }
export function downloads(input: string, options?: Options): Promise<DownloadCount>
```

Input rules:

- Only text starting with `http://` or `https://` is a link. Anything else is a name and needs `source`.
- A link picks its own source. A `source` that differs from the link's is an error, except between `github` and `jitpack`, which share `user/repo` names.
- A GitHub link always means release downloads. Extra path parts, such as a version or `/releases`, are ignored.
- JitPack links are `https://jitpack.io/#user/repo`. A JitPack name `user/repo` is looked up as `com.github.user/repo`, because JitPack returns 0 for the short form. A name whose first part already contains a dot, such as `com.gitlab.user/repo`, is used as given.
- PyPI names are normalised to lowercase with runs of `-`, `_` and `.` as one `-`.

Source behaviour, checked against the live APIs on 2026-12-13:

- npm cuts a long range short without an error, so the count is summed from windows of at most 365 days, requested in parallel, starting 2015-01-10.
- JitPack answers 0 for a repo that does not exist. dlcount returns that 0, and the README says a JitPack 0 can also mean a wrong name.
- PyPI comes from pypistats.org with mirrors left out. It keeps 180 days.
- Flathub reports `installs_total`, which covers Flathub only. Its links can start with a language, such as `/en/apps/<id>`.
- GitHub allows 60 requests an hour without a token. The rate-limit error says to pass one.
- Each request times out after 15 seconds.

The user's answers: longest period per source, library plus a small command, six built-in sources (the smaller option in the pushback), and one table of sources.

## Alternatives considered

- A module per source with its own import path. More files and more public names to keep stable, to save a few kilobytes.
- Reading Shields.io badges. Rounded numbers, periods chosen by someone else, and a dependency on their service.
- The ecosyste.ms API. It showed 0 for `freyja` while crates.io showed 124.

## Testing

`node --test` with a stubbed `fetch` passed through `options.fetch`, so the suite needs no network. One live script covers the seven sources and is run by hand, not by the suite. The tarball check is run once at the end.

## Open questions

N/A: all settled above.
