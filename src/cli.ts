#!/usr/bin/env node
import { homedir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { save } from "./history.ts"
import { downloads, type Source } from "./index.ts"

const HELP = `Usage: dlcount <link or name> [--source <name>] [--json] [--save [--file <path>]]

  --source   github, crates, npm, jitpack, pub, pypi or flathub. Needed for a plain name.
  --json     print { source, name, count, period }
  --save     add the count to your history file
  --file     use this history file, not ~/.config/dlcount/history.csv
  --help     show this help

Set GITHUB_TOKEN to raise GitHub's limit of 60 requests an hour.

  dlcount https://crates.io/crates/serde
  dlcount square/okhttp --source github`

const PERIODS = { "all-time": "all time", "180-days": "last 180 days", month: "last month" }

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      source: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
      save: { type: "boolean" }, file: { type: "string" },
    },
  })
  const file = values.file ?? join(homedir(), ".config", "dlcount", "history.csv")
  if (values.help) {
    console.log(HELP)
  } else {
    const [input] = positionals
    if (!input || positionals.length > 1) throw new Error("Give one link or name. See dlcount --help")
    if (values.file !== undefined && !values.save) throw new Error("--file needs --save. See dlcount --help")
    const result = await downloads(input, { source: values.source as Source | undefined, token: process.env.GITHUB_TOKEN })
    console.log(values.json ? JSON.stringify(result) : `${result.count.toLocaleString("en-US")} downloads (${PERIODS[result.period]})`)
    if (values.save) {
      await save(result, file)
      console.error(`Saved to ${file}`)
    }
  }
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
}
