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
