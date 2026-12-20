import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { growth, readHistory, save } from "../src/history.ts"
import type { DownloadCount } from "../src/index.ts"

const HEADER = "saved_at,source,name,count,period"
const root = mkdtempSync(join(tmpdir(), "dlcount-"))
after(() => rmSync(root, { recursive: true }))

let files = 0
const newFile = () => join(root, String(files++), "deep", "history.csv")
function fileWith(text: string) {
  const file = join(root, `${files++}.csv`)
  writeFileSync(file, text)
  return file
}

const result: DownloadCount = { source: "npm", name: "@a/b", count: 7, period: "all-time" }
const ROW = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z,npm,@a\/b,7,all-time$/

test("the first save creates the folders, the header and one row", async () => {
  const file = newFile()
  await save(result, file)
  const [header, row, ...rest] = readFileSync(file, "utf8").split("\n")
  assert.equal(header, HEADER)
  assert.match(row, ROW)
  assert.deepEqual(rest, [""])
})

test("a later save only adds a row", async () => {
  const file = newFile()
  await save(result, file)
  const before = readFileSync(file, "utf8")
  await save(result, file)
  const text = readFileSync(file, "utf8")
  assert.ok(text.startsWith(before))
  assert.match(text.slice(before.length).trimEnd(), ROW)
})

test("saves started together write one header", async () => {
  const file = newFile()
  await Promise.all([save(result, file), save(result, file), save(result, file)])
  const lines = readFileSync(file, "utf8").trimEnd().split("\n")
  assert.equal(lines.length, 4)
  assert.equal(lines.filter((line) => line === HEADER).length, 1)
})

test("an empty file is treated as new", async () => {
  const file = fileWith("")
  await save(result, file)
  assert.equal(readFileSync(file, "utf8").split("\n")[0], HEADER)
})

test("a last line without a line break stays its own row", async () => {
  const file = fileWith(`${HEADER}\r\n2026-12-01T00:00:00.000Z,npm,x,1,all-time`)
  await save(result, file)
  const lines = readFileSync(file, "utf8").split("\n")
  assert.equal(lines[1], "2026-12-01T00:00:00.000Z,npm,x,1,all-time")
  assert.match(lines[2], ROW)
})

test("a file with another header is refused and unchanged", async () => {
  const file = fileWith("name,age\nx,1\n")
  await assert.rejects(save(result, file), { name: "DlcountError", code: "bad-input" })
  assert.equal(readFileSync(file, "utf8"), "name,age\nx,1\n")
})

const invalid = [
  { source: "maven" }, { source: "toString" }, { period: "year" }, { count: -1 }, { count: 1.5 }, { count: NaN }, { count: "7" },
  { name: "" }, { name: "a,b" }, { name: 'a"b' }, { name: "a b" }, { name: "a\nb" }, { name: undefined },
]
for (const part of invalid) {
  test(`refuses to save ${Object.keys(part)[0]} ${JSON.stringify(Object.values(part)[0])}`, async () => {
    const file = newFile()
    await assert.rejects(save({ ...result, ...part } as DownloadCount, file), { name: "DlcountError", code: "bad-input" })
    assert.equal(existsSync(file), false)
  })
}

/** Growth for rows written as "time source name count period". A time can be a date alone. */
const grow = (...rows: string[]) => growth(readHistory(fileWith([HEADER, ...rows.map((row) => {
  const [at, ...rest] = row.split(" ")
  return [new Date(at).toISOString(), ...rest].join(",")
})].join("\n"))))
const total = (...saves: string[]) => grow(...saves.map((s) => `${s.split(" ")[0]} npm x ${s.split(" ")[1]} all-time`)).totals[0]
const month = (...saves: string[]) => grow(...saves.map((s) => `${s.split(" ")[0]} pub x ${s.split(" ")[1]} month`)).recent[0]

test("reads back what save wrote", async () => {
  const file = newFile()
  await save(result, file)
  const [{ savedAt, ...row }] = readHistory(file)
  assert.deepEqual(row, result)
  assert.ok(Math.abs(Date.now() - savedAt) < 60_000)
})

test("a missing or empty file has no rows", () => {
  assert.deepEqual(readHistory(newFile()), [])
  assert.deepEqual(readHistory(fileWith("")), [])
})

test("reads CRLF line endings", () => {
  assert.equal(readHistory(fileWith(`${HEADER}\r\n2026-12-01T00:00:00.000Z,npm,x,1,all-time\r\n`)).length, 1)
})

test("refuses to read a file with another header", () => {
  assert.throws(() => readHistory(fileWith("name,age\n")), { code: "bad-input" })
})

const GOOD = "2026-12-01T00:00:00.000Z,npm,x,1,all-time"
for (const bad of [
  "", "x", `${GOOD},more`, GOOD.replace("2026-12-01T00:00:00.000Z", "01/12/2026"), GOOD.replace("12-01", "02-30"),
  GOOD.replace("npm", "maven"), GOOD.replace(",1,", ",,"), GOOD.replace(",1,", ",1e3,"), GOOD.replace("all-time", "year"),
]) {
  test(`names the line of a damaged row: ${JSON.stringify(bad)}`, () => {
    assert.throws(() => readHistory(fileWith(`${HEADER}\n${GOOD}\n${bad}\n${GOOD}\n`)), /^DlcountError: Line 3 of /)
  })
}

test("one save has a latest count and nothing else", () => {
  assert.deepEqual(total("2026-12-01 5"), { source: "npm", name: "x", period: "all-time", latest: 5 })
})

test("growth uses the real time between two saves", () => {
  const { latest, change, perDay, growth, trend } = total("2026-12-01 100", "2026-12-15 170")
  assert.deepEqual({ latest, change, perDay, growth, trend }, { latest: 170, change: 70, perDay: 5, growth: 70, trend: undefined })
  assert.equal(total("2026-12-01T00:00Z 100", "2026-12-02T12:00Z 115").perDay, 10)
})

test("only the last save of a UTC day counts, in any row order", () => {
  const { latest, change } = total("2026-12-02T09:00Z 120", "2026-12-01T23:00Z 110", "2026-12-01T01:00Z 100", "2026-12-02T10:00Z 130")
  assert.deepEqual({ latest, change }, { latest: 130, change: 20 })
})

test("a zero count has no percentage, a falling count is negative", () => {
  assert.equal(total("2026-12-01 0", "2026-12-02 5").growth, undefined)
  const { change, perDay, growth } = total("2026-12-01 100", "2026-12-03 80")
  assert.deepEqual({ change, perDay, growth }, { change: -20, perDay: -10, growth: -20 })
})

// Saves on three days: the first gains 10 a day over two days, the second gains the number given in one.
for (const [gain, trend] of [[12, "up"], [11, "steady"], [10, "steady"], [9, "steady"], [8, "down"]] as const) {
  test(`a total gaining ${gain} a day after 10 a day is ${trend}`, () => {
    assert.equal(total("2026-12-01 100", "2026-12-03 120", `2026-12-04 ${120 + gain}`).trend, trend)
  })
}

test("a total's trend works from no gain and from a loss", () => {
  assert.equal(total("2026-12-01 5", "2026-12-02 5", "2026-12-03 6").trend, "up")
  assert.equal(total("2026-12-01 5", "2026-12-02 5", "2026-12-03 5").trend, "steady")
  assert.equal(total("2026-12-01 100", "2026-12-02 80", "2026-12-03 70").trend, "up")
})

for (const [count, trend] of [[111, "up"], [110, "steady"], [90, "steady"], [89, "down"]] as const) {
  test(`a recent count going from 100 to ${count} is ${trend}`, () => {
    assert.equal(month("2026-12-01 100", `2026-12-08 ${count}`).trend, trend)
  })
}

test("tables are apart, highest first, then packages without a value by name and source", () => {
  const { totals, recent } = grow(
    "2026-12-01 npm new 9 all-time", "2026-12-01 crates new 9 all-time", "2026-12-01 npm also 9 all-time",
    "2026-12-01 npm slow 1 all-time", "2026-12-02 npm slow 2 all-time",
    "2026-12-01 npm fast 100 all-time", "2026-12-02 npm fast 150 all-time",
    "2026-12-01 npm falls 9 all-time", "2026-12-02 npm falls 1 all-time",
    "2026-12-01 pub big 1000 month", "2026-12-02 pub big 1100 month",
    "2026-12-01 pypi small 10 180-days", "2026-12-02 pypi small 20 180-days",
  )
  assert.deepEqual(totals.map((g) => `${g.source}:${g.name}`), ["npm:fast", "npm:slow", "npm:falls", "npm:also", "crates:new", "npm:new"])
  assert.deepEqual(recent.map((g) => g.name), ["small", "big"])
})
