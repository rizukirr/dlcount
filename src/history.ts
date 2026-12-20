import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { dirname } from "node:path"
import { DlcountError, type DownloadCount, type Period, type Source } from "./index.ts"

const HEADER = "saved_at,source,name,count,period"

// Records, so the compiler asks for a new source or period to be added here too.
const SOURCES: Record<Source, true> = { github: true, crates: true, npm: true, jitpack: true, pub: true, pypi: true, flathub: true }
const PERIODS: Record<Period, true> = { "all-time": true, "180-days": true, month: true }

const isValid = ({ source, name, count, period }: DownloadCount) =>
  Object.hasOwn(SOURCES, source) && Object.hasOwn(PERIODS, period) &&
  typeof name === "string" && /^[^\s,"]+$/.test(name) && Number.isSafeInteger(count) && count >= 0

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return ""
    throw err
  }
}

function checkHeader(text: string, file: string) {
  if (text.split(/\r?\n/, 1)[0] !== HEADER) throw new DlcountError("bad-input", `${file} is not a dlcount history file`)
}

/** Adds one row to a CSV file. Creates the file and its folders when they are missing. */
export async function save(result: DownloadCount, file: string): Promise<void> {
  if (!isValid(result)) throw new DlcountError("bad-input", `Not a result that can be saved: ${JSON.stringify(result)}`)
  // Sync calls keep saves started together in one process from each writing a header.
  // vibekit: two processes making the first save at the same moment can still both write one. Use a lock file if that happens.
  const text = readText(file)
  if (text) checkHeader(text, file)
  else mkdirSync(dirname(file), { recursive: true })
  const start = text ? (text.endsWith("\n") ? "" : "\n") : `${HEADER}\n`
  const { source, name, count, period } = result
  appendFileSync(file, `${start}${[new Date().toISOString(), source, name, count, period].join(",")}\n`)
}

// Everything below is for the dlcount command and can change in any version.

export interface Row extends DownloadCount {
  /** Milliseconds since 1970, in UTC. */
  savedAt: number
}

export interface Growth {
  source: Source
  name: string
  period: Period
  latest: number
  /** The values below are undefined when there are too few saves to work them out. */
  change?: number
  perDay?: number
  /** A percentage of the previous count. */
  growth?: number
  trend?: "up" | "down" | "steady"
}

const DAY = 86_400_000

/** Every saved row, or an empty list when nothing has been saved yet. */
export function readHistory(file: string): Row[] {
  const text = readText(file)
  if (!text) return []
  checkHeader(text, file)
  const lines = text.split(/\r?\n/).slice(1)
  if (lines.at(-1) === "") lines.pop()
  return lines.map((line, i) => {
    const [at, source, name, digits, period, ...extra] = line.split(",")
    const savedAt = Date.parse(at)
    const row = { savedAt, source, name, count: /^\d+$/.test(digits) ? Number(digits) : NaN, period } as Row
    if (extra.length || Number.isNaN(savedAt) || new Date(savedAt).toISOString() !== at || !isValid(row)) {
      throw new DlcountError("bad-input", `Line ${i + 2} of ${file} is damaged: ${line}`)
    }
    return row
  })
}

function trend(now: number, before: number): Growth["trend"] {
  const tenTimesChange = (now - before) * 10
  return tenTimesChange > Math.abs(before) ? "up" : tenTimesChange < -Math.abs(before) ? "down" : "steady"
}

function packageGrowth(rows: Row[]): Growth {
  // A later save replaces an earlier one from the same UTC day.
  const days = [...new Map(rows.map((row) => [Math.floor(row.savedAt / DAY), row])).values()]
  const [latest, previous, older] = days.reverse()
  const { source, name, period, count } = latest
  if (!previous) return { source, name, period, latest: count }
  const rate = (to: Row, from: Row) => (to.count - from.count) / ((to.savedAt - from.savedAt) / DAY)
  const change = count - previous.count
  const perDay = rate(latest, previous)
  return {
    source, name, period, latest: count, change, perDay,
    growth: previous.count ? (change / previous.count) * 100 : undefined,
    trend: period !== "all-time" ? trend(count, previous.count) : older && trend(perDay, rate(previous, older)),
  }
}

const compare = <T extends string | number>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0)
const byHighest = (read: (g: Growth) => number | undefined) => (a: Growth, b: Growth) =>
  compare(read(b) ?? -Infinity, read(a) ?? -Infinity) || compare(a.name, b.name) || compare(a.source, b.source)

/** Growth per package. Totals and recent counts are apart because their numbers cannot be compared. */
export function growth(rows: Row[]): { totals: Growth[]; recent: Growth[] } {
  const sorted = rows.toSorted((a, b) => a.savedAt - b.savedAt)
  const all = [...Map.groupBy(sorted, (row) => `${row.source} ${row.name}`).values()].map(packageGrowth)
  return {
    totals: all.filter((g) => g.period === "all-time").sort(byHighest((g) => g.perDay)),
    recent: all.filter((g) => g.period !== "all-time").sort(byHighest((g) => g.growth)),
  }
}
