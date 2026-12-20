import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"

// Replaces fetch inside the command, so these tests need no network.
// A repo owned by "missing" is not found. Otherwise the count is 1234 without a token and 1 when the token arrives as GitHub expects it.
const STUB = `data:text/javascript,${encodeURIComponent(`
  globalThis.fetch = async (url, { headers }) => url.includes("/missing/")
    ? new Response("", { status: 404 })
    : Response.json([{ draft: false, assets: [{ name: "a.zip", download_count: headers.Authorization === "Bearer t" ? 1 : 1234 }] }])
`)}`

// A temporary home folder, so no test touches the real history file.
const home = mkdtempSync(join(tmpdir(), "dlcount-"))
after(() => rmSync(home, { recursive: true }))

function run(args: string[], token = "") {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", STUB, cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_TOKEN: token, HOME: home, USERPROFILE: home },
  })
  return { status, stdout: stdout.trim(), stderr: stderr.trim() }
}

test("prints the count and its period", () => {
  assert.deepEqual(run(["https://github.com/a/b"]), { status: 0, stdout: "1,234 downloads (all time)", stderr: "" })
})

test("--json prints the result, --source takes a plain name", () => {
  const { status, stdout } = run(["a/b", "--source", "github", "--json"])
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(stdout), { source: "github", name: "a/b", count: 1234, period: "all-time" })
})

test("GITHUB_TOKEN is used", () => {
  assert.equal(run(["https://github.com/a/b"], "t").stdout, "1 downloads (all time)")
})

test("--help exits 0", () => {
  const { status, stdout } = run(["--help"])
  assert.equal(status, 0)
  assert.match(stdout, /Usage: dlcount/)
})

for (const args of [[], ["a", "b"], ["freyja"], ["--nope"], ["x", "--source", "maven"], ["https://github.com/a/b", "--file", "x.csv"]]) {
  test(`fails with a message: dlcount ${args.join(" ")}`, () => {
    const { status, stdout, stderr } = run(args)
    assert.equal(status, 1)
    assert.equal(stdout, "")
    assert.notEqual(stderr, "")
    assert.doesNotMatch(stderr, /\n\s+at /)
  })
}

const defaultFile = join(home, ".config", "dlcount", "history.csv")

test("nothing is written without --save", () => {
  assert.equal(run(["https://github.com/a/b"]).status, 0)
  assert.equal(existsSync(defaultFile), false)
})

test("a failed lookup writes nothing", () => {
  const { status, stdout } = run(["https://github.com/missing/b", "--save"])
  assert.equal(status, 1)
  assert.equal(stdout, "")
  assert.equal(existsSync(defaultFile), false)
})

test("--save adds a row to the default file and names it on stderr", () => {
  assert.deepEqual(run(["https://github.com/a/b", "--save"]), {
    status: 0, stdout: "1,234 downloads (all time)", stderr: `Saved to ${defaultFile}`,
  })
  assert.match(readFileSync(defaultFile, "utf8"), /^saved_at,.*\n[^,]+,github,a\/b,1234,all-time\n$/)
})

test("--file saves somewhere else and keeps --json output clean", () => {
  const file = join(home, "other", "x.csv")
  const { status, stdout, stderr } = run(["https://github.com/a/b", "--save", "--json", "--file", file])
  assert.equal(status, 0)
  assert.equal(JSON.parse(stdout).count, 1234)
  assert.equal(stderr, `Saved to ${file}`)
  assert.match(readFileSync(file, "utf8"), /,github,a\/b,1234,all-time\n$/)
})

test("a failed write still prints the count and exits 1", () => {
  const blocked = join(home, "blocked")
  writeFileSync(blocked, "")
  const { status, stdout, stderr } = run(["https://github.com/a/b", "--save", "--file", join(blocked, "x.csv")])
  assert.equal(status, 1)
  assert.equal(stdout, "1,234 downloads (all time)")
  assert.notEqual(stderr, "")
})
