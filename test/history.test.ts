import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { save } from "../src/history.ts"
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
