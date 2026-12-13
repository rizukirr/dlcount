import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

// Replaces fetch inside the command, so these tests need no network.
// The count is 1234 without a token and 1 when the token arrives as GitHub expects it.
const STUB = `data:text/javascript,${encodeURIComponent(`
  globalThis.fetch = async (url, { headers }) =>
    Response.json([{ draft: false, assets: [{ name: "a.zip", download_count: headers.Authorization === "Bearer t" ? 1 : 1234 }] }])
`)}`

function run(args: string[], token = "") {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", STUB, cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_TOKEN: token },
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

for (const args of [[], ["a", "b"], ["freyja"], ["--nope"], ["x", "--source", "maven"]]) {
  test(`fails with a message: dlcount ${args.join(" ")}`, () => {
    const { status, stdout, stderr } = run(args)
    assert.equal(status, 1)
    assert.equal(stdout, "")
    assert.notEqual(stderr, "")
    assert.doesNotMatch(stderr, /\n\s+at /)
  })
}
