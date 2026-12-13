import assert from "node:assert/strict"
import { test } from "node:test"
import { downloads, type ErrorCode, type Options, type Source } from "../src/index.ts"

const DAY = 86_400_000

/** A fetch that answers with reply(url) and records each call. */
function stub(reply: (url: string) => unknown) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers })
    const body = reply(url)
    return body instanceof Response ? body : Response.json(body)
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

const fails = (input: string, options: Options, code: ErrorCode, message?: RegExp) =>
  assert.rejects(downloads(input, options), (err: any) => {
    assert.equal(err.name, "DlcountError")
    assert.equal(err.code, code)
    if (message) assert.match(err.message, message)
    return true
  })

const asset = (name: string, download_count: number) => ({ name, download_count })

const simple: { source: Source; link: string; name: string; body: unknown; url: string; period: string }[] = [
  { source: "github", link: "https://github.com/a/b.c/releases/tag/v1", name: "a/b.c", period: "all-time",
    body: [{ draft: false, assets: [asset("x.zip", 7)] }], url: "https://api.github.com/repos/a/b.c/releases?per_page=100&page=1" },
  { source: "crates", link: "https://crates.io/crates/freyja/0.1.0", name: "freyja", period: "all-time",
    body: { crate: { downloads: 7 } }, url: "https://crates.io/api/v1/crates/freyja" },
  { source: "jitpack", link: "https://jitpack.io/#a/b/1.0", name: "a/b", period: "month",
    body: { week: 1, month: 7 }, url: "https://jitpack.io/api/downloads/com.github.a/b" },
  { source: "pub", link: "https://pub.dev/packages/libmuslim/versions", name: "libmuslim", period: "month",
    body: { downloadCount30Days: 7 }, url: "https://pub.dev/api/packages/libmuslim/score" },
  { source: "pypi", link: "https://pypi.org/project/My_Pkg.x/", name: "my-pkg-x", period: "180-days",
    body: { data: [{ downloads: 3 }, { downloads: 4 }] }, url: "https://pypistats.org/api/packages/my-pkg-x/overall?mirrors=false" },
  { source: "flathub", link: "https://flathub.org/en/apps/org.a.b-c", name: "org.a.b-c", period: "all-time",
    body: { installs_total: 7, installs_last_month: 1 }, url: "https://flathub.org/api/v2/stats/org.a.b-c" },
]

for (const { source, link, name, body, url, period } of simple) {
  test(`${source}: link and plain name give the same count`, async () => {
    const { calls, fetch } = stub(() => body)
    const expected = { source, name, count: 7, period }
    assert.deepEqual(await downloads(link, { fetch }), expected)
    assert.deepEqual(await downloads(name, { source, fetch }), expected)
    assert.deepEqual(calls.map((c) => c.url), [url, url])
  })
}

test("npm: all-time adds up windows with no gap or overlap", async () => {
  const { calls, fetch } = stub(() => ({ downloads: 2 }))
  const result = await downloads("https://www.npmjs.com/package/@s/n/v/1.0.0", { fetch })
  assert.deepEqual(result, { source: "npm", name: "@s/n", count: 2 * calls.length, period: "all-time" })
  const windows = calls.map((c) => c.url.match(/point\/([\d-]+):([\d-]+)\/%40s\/n$/)!.slice(1).map((d) => Date.parse(d)))
  assert.equal(windows[0]![0], Date.parse("2015-01-10"))
  assert.equal(windows.at(-1)![1], Date.parse(new Date().toISOString().slice(0, 10)))
  windows.forEach(([start, end], i) => {
    assert.ok(end! >= start! && end! - start! <= 364 * DAY)
    if (i > 0) assert.equal(start, windows[i - 1]![1]! + DAY)
  })
})

test("npm: plain and encoded names", async () => {
  const { fetch } = stub(() => ({ downloads: 0 }))
  assert.equal((await downloads("etag", { source: "npm", fetch })).name, "etag")
  assert.equal((await downloads("https://npmjs.com/package/@s%2Fn", { fetch })).name, "@s/n")
})

test("github: every page counts, drafts, checksums and signatures do not", async () => {
  const full = Array.from({ length: 100 }, () => ({ draft: false, assets: [asset("a.zip", 1)] }))
  const last = [
    { draft: true, assets: [asset("a.zip", 1000)] },
    { draft: false, assets: [asset("a.zip", 5), asset("a.zip.sha256", 1000), asset("a.zip.asc", 1000)] },
  ]
  const { calls, fetch } = stub((url) => (url.endsWith("page=1") ? full : last))
  assert.equal((await downloads("a/b", { source: "github", fetch })).count, 105)
  assert.equal(calls.length, 2)
})

test("github and jitpack accept each other's links", async () => {
  const jit = stub(() => ({ month: 3 }))
  assert.deepEqual(await downloads("https://github.com/a/b", { source: "jitpack", fetch: jit.fetch }),
    { source: "jitpack", name: "a/b", count: 3, period: "month" })
  const gh = stub(() => [])
  assert.equal((await downloads("https://jitpack.io/#com.github.a/b", { source: "github", fetch: gh.fetch })).name, "a/b")
})

test("jitpack: a full group is used as given", async () => {
  const { calls, fetch } = stub(() => ({ month: 0 }))
  assert.equal((await downloads("com.gitlab.a/b", { source: "jitpack", fetch })).count, 0)
  assert.equal(calls[0]!.url, "https://jitpack.io/api/downloads/com.gitlab.a/b")
})

test("the token goes to GitHub only", async () => {
  const gh = stub(() => [])
  await downloads("a/b", { source: "github", token: "t", fetch: gh.fetch })
  assert.equal(gh.calls[0]!.headers.Authorization, "Bearer t")
  const crates = stub(() => ({ crate: { downloads: 1 } }))
  await downloads("x", { source: "crates", token: "t", fetch: crates.fetch })
  assert.equal(crates.calls[0]!.headers.Authorization, undefined)
})

test("a malformed token is refused without being repeated", async () => {
  await assert.rejects(downloads("a/b", { source: "github", token: "secret\n" }), (err: any) =>
    err.code === "bad-input" && !err.message.includes("secret"))
})

test("bad input never reaches the network", async () => {
  const { calls, fetch } = stub(() => ({}))
  await fails("freyja", { fetch }, "bad-input", /needs a source/)
  await fails("x", { source: "maven" as Source, fetch }, "bad-input", /Unknown source/)
  await fails("https://example.com/x", { fetch }, "bad-input", /No source for/)
  await fails("https://pypi.org/project/x", { source: "npm", fetch }, "bad-input", /cannot be counted/)
  await fails("https://crates.io/", { fetch }, "bad-input")
  await fails("https://github.com/a", { fetch }, "bad-input")
  await fails("https://npmjs.com/package/@s", { fetch }, "bad-input")
  await fails("https://npmjs.com/package/%zz", { fetch }, "bad-input", /Not a valid link/)
  await fails("https://jitpack.io/", { fetch }, "bad-input")
  await fails("https://jitpack.io/#com.gitlab.a/b", { source: "github", fetch }, "bad-input")
  await fails("https://flathub.org/en/apps", { fetch }, "bad-input")
  await fails("https://flathub.org/apps/category/game", { fetch }, "bad-input")
  await fails("a/..", { source: "github", fetch }, "bad-input")
  await fails("a/b?c", { source: "github", fetch }, "bad-input")
  assert.equal(calls.length, 0)
})

test("failures carry a code", async () => {
  const answer = (status: number, headers = {}) => stub(() => new Response("{}", { status, headers })).fetch
  const source = "github"
  await fails("a/b", { source, fetch: answer(404) }, "not-found")
  await fails("a/b", { source, fetch: answer(403, { "x-ratelimit-remaining": "0" }) }, "rate-limited", /token/)
  await fails("a/b", { source, fetch: answer(403, { "retry-after": "60" }) }, "rate-limited")
  await fails("a/b", { source, fetch: answer(429) }, "rate-limited")
  await fails("a/b", { source, fetch: answer(403) }, "source-failed")
  await fails("a/b", { source, fetch: answer(500) }, "source-failed")
  await fails("x", { source: "crates", fetch: stub(() => new Response("<html>")).fetch }, "source-failed")
  await fails("x", { source: "crates", fetch: stub(() => ({ crate: {} })).fetch }, "source-failed", /no count/)
  await fails("x", { source: "pub", fetch: stub(() => ({})).fetch }, "source-failed", /no count/)
  await fails("x", { source: "crates", fetch: stub(() => { throw new Error("offline") }).fetch }, "source-failed", /offline/)
})
