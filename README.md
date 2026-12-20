# dlcount

Get a package's download count from its link.

```sh
npx dlcount https://crates.io/crates/serde
```

```ts
import { downloads } from "dlcount"

await downloads("https://crates.io/crates/serde")
// { source: "crates", name: "serde", count: <number>, period: "all-time" }

await downloads("square/okhttp", { source: "github" })
await downloads("https://github.com/rizukirr/audx-android", { source: "jitpack" })
```

It needs Node 26 or later and has no dependencies.

## Sources

Each source returns the longest period it offers. Counts with different periods should not be added together.

| Source | Link | Period |
|---|---|---|
| `github` | `https://github.com/user/repo` | `all-time` |
| `crates` | `https://crates.io/crates/name` | `all-time` |
| `npm` | `https://www.npmjs.com/package/name` | `all-time`, from 10 January 2015 |
| `flathub` | `https://flathub.org/apps/app.id` | `all-time` |
| `pypi` | `https://pypi.org/project/name` | `180-days` |
| `jitpack` | `https://jitpack.io/#user/repo` | `month` |
| `pub` | `https://pub.dev/packages/name` | `month` |

- GitHub counts are release asset downloads. Checksum and signature files are left out. They include installs by tools that fetch from GitHub releases, such as winget when the installer is hosted there.
- JitPack answers 0 for a repo it does not know, so a JitPack 0 can also mean a wrong name.
- Flathub counts are installs from Flathub only, not from other Flatpak repos.
- PyPI counts come from pypistats.org and leave out mirrors.

## Options

| Option | Use |
|---|---|
| `source` | Required for a plain name. Also counts a GitHub link on JitPack, or the reverse. |
| `token` | A GitHub token, sent only to `api.github.com`. Without one GitHub allows 60 requests an hour. |
| `fetch` | Your own `fetch`, for tests or a proxy. |

## Errors

A failed call throws `DlcountError` with a `code`: `bad-input`, `not-found`, `rate-limited` or `source-failed`.

## Command

```sh
dlcount <link or name> [--source <name>] [--json] [--save [--file <path>]]
dlcount stats [--file <path>]
```

It reads a GitHub token from `GITHUB_TOKEN`, prints errors to stderr and exits 1 on failure.

## History and growth

`--save` adds the count to `~/.config/dlcount/history.csv`, on every platform. `--file` picks another file. Nothing is saved without `--save`.

```sh
dlcount https://crates.io/crates/serde --save
dlcount stats
```

`stats` compares the last two days that have a save and shows what each package gained, its average per day, its growth as a percentage and its trend. A trend is steady when it changed by 10% or less. For all-time totals the trend compares daily averages, so it needs saves on three days. Days are UTC, and the last save of a day is the one used.

PyPI, JitPack and pub.dev count only recent downloads, so they get their own table. Their change shows whether recent downloads rise or fall, not how many new downloads there were.

dlcount does not run by itself. To save once a day, add a line like this with `crontab -e`:

```
0 9 * * * npx dlcount https://crates.io/crates/serde --save
```

Cron may not find `npx` when Node comes from a version manager. Use its full path then.

The file has one row per save, with the time in UTC:

```csv
saved_at,source,name,count,period
2026-12-20T09:00:00.000Z,npm,react,123456,all-time
```

In code, pass a result and a file to `save`:

```ts
import { downloads } from "dlcount"
import { save } from "dlcount/history"

await save(await downloads("https://crates.io/crates/serde"), "history.csv")
```

## License

MIT
