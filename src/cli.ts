#!/usr/bin/env node
import { homedir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { growth, readHistory, save, type Growth } from "./history.ts"
import { downloads, type Source } from "./index.ts"

const HELP = `Usage: dlcount <link or name> [--source <name>] [--json] [--save [--file <path>]]
       dlcount stats [--file <path>]

  stats      show how fast each saved package grows
  --source   github, crates, npm, jitpack, pub, pypi or flathub. Needed for a plain name.
  --json     print { source, name, count, period }
  --save     add the count to your history file
  --file     use this history file, not ~/.config/dlcount/history.csv
  --help     show this help

Set GITHUB_TOKEN to raise GitHub's limit of 60 requests an hour.

  dlcount https://crates.io/crates/serde
  dlcount square/okhttp --source github
  dlcount https://crates.io/crates/serde --save`

const PERIODS = { "all-time": "all time", "180-days": "last 180 days", month: "last month" }

const number = (n: number) => n.toLocaleString("en-US")
const signed = (n?: number) => n?.toLocaleString("en-US", { signDisplay: "exceptZero" }) ?? "-"
const oneDecimal = (n: number | undefined, signDisplay: "exceptZero" | "negative") =>
  n?.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay })
const percent = (n?: number) => (n === undefined ? "-" : `${oneDecimal(n, "exceptZero")}%`)

const NUMERIC = ["Latest", "Gained", "Per day", "Change", "Growth"]

function table(title: string, rows: Record<string, string>[]): string {
  const columns = Object.keys(rows[0])
  const lines = [columns, ...rows.map((row) => Object.values(row))]
  const widths = columns.map((_, i) => Math.max(...lines.map((line) => line[i].length)))
  const pad = (cell: string, i: number) => (NUMERIC.includes(columns[i]) ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))
  return [title, ...lines.map((line) => line.map(pad).join("  ").trimEnd())].join("\n")
}

const TOTAL_TRENDS = { up: "speeding up", down: "slowing down", steady: "steady" }
const RECENT_TRENDS = { up: "rising", down: "falling", steady: "steady" }

const totalRow = (g: Growth) => ({
  Product: g.name, Source: g.source, Latest: number(g.latest), Gained: signed(g.change),
  "Per day": oneDecimal(g.perDay, "negative") ?? "-", Growth: percent(g.growth), Trend: g.trend ? TOTAL_TRENDS[g.trend] : "-",
})
const recentRow = (g: Growth) => ({
  Product: g.name, Source: g.source, Period: PERIODS[g.period], Latest: number(g.latest), Change: signed(g.change),
  Growth: percent(g.growth), Trend: g.trend ? RECENT_TRENDS[g.trend] : "-",
})

function stats(file: string): string {
  const rows = readHistory(file)
  if (!rows.length) throw new Error(`Nothing is saved in ${file} yet. Make the first save with: dlcount <link> --save`)
  const { totals, recent } = growth(rows)
  const tables: string[] = []
  if (totals.length) tables.push(table("All-time totals, fastest first", totals.map(totalRow)))
  if (recent.length) tables.push(table("Recent downloads, biggest rise first", recent.map(recentRow)))
  return tables.join("\n\n")
}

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
  } else if (positionals.length === 1 && positionals[0] === "stats") {
    if (values.save || values.json || values.source !== undefined) throw new Error("stats takes only --file. See dlcount --help")
    console.log(stats(file))
  } else {
    const [input] = positionals
    if (!input || positionals.length > 1) throw new Error("Give one link or name. See dlcount --help")
    if (values.file !== undefined && !values.save) throw new Error("--file needs --save or stats. See dlcount --help")
    const result = await downloads(input, { source: values.source as Source | undefined, token: process.env.GITHUB_TOKEN })
    console.log(values.json ? JSON.stringify(result) : `${number(result.count)} downloads (${PERIODS[result.period]})`)
    if (values.save) {
      await save(result, file)
      console.error(`Saved to ${file}`)
    }
  }
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
}
