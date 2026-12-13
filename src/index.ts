export type Source = "github" | "crates" | "npm" | "jitpack" | "pub" | "pypi" | "flathub"
export type Period = "all-time" | "180-days" | "month"
export type ErrorCode = "bad-input" | "not-found" | "rate-limited" | "source-failed"

export interface DownloadCount {
  source: Source
  name: string
  count: number
  period: Period
}

export interface Options {
  /** Required for a plain name. Optional for a link. */
  source?: Source
  /** GitHub token, sent only to api.github.com. */
  token?: string
  fetch?: typeof fetch
}

export class DlcountError extends Error {
  code: ErrorCode
  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "DlcountError"
    this.code = code
  }
}

// Registry answers are untyped JSON. downloads() rejects any total that is not a whole number.
type Get = (url: string) => Promise<any>

interface Entry {
  host: string
  period: Period
  valid: RegExp
  /** The package name in a link, or undefined when the link is not a package page. */
  fromLink(path: string[], url: URL): string | undefined
  clean?(name: string): string
  count(name: string, get: Get): Promise<number>
}

const DAY = 86_400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const encodePath = (name: string) => name.split("/").map(encodeURIComponent).join("/")
const sum = <T>(items: T[], read: (item: T) => number) => items.reduce((total, item) => total + read(item), 0)

// npm silently shortens a range longer than about 18 months, so all-time is a sum of 365-day windows.
function npmWindows(): string[] {
  const today = Date.parse(isoDay(Date.now()))
  const windows: string[] = []
  for (let start = Date.parse("2015-01-10"); start <= today; start += 365 * DAY) {
    windows.push(`${isoDay(start)}:${isoDay(Math.min(start + 364 * DAY, today))}`)
  }
  return windows
}

const NOT_A_DOWNLOAD = /\.(sha256|sha512|md5|asc|sig)$/i

const SOURCES: Record<Source, Entry> = {
  github: {
    host: "github.com",
    period: "all-time",
    valid: /^[\w-]+\/[\w.-]+$/,
    fromLink: ([user, repo]) => repo && `${user}/${repo.replace(/\.git$/, "")}`,
    clean: (name) => name.replace(/^com\.github\./, ""),
    async count(name, get) {
      let total = 0
      for (let page = 1; ; page++) {
        const releases: { draft: boolean; assets: { name: string; download_count: number }[] }[] =
          await get(`https://api.github.com/repos/${encodePath(name)}/releases?per_page=100&page=${page}`)
        const assets = releases.filter((r) => !r.draft).flatMap((r) => r.assets)
        total += sum(assets.filter((a) => !NOT_A_DOWNLOAD.test(a.name)), (a) => a.download_count)
        if (releases.length < 100) return total
      }
    },
  },
  crates: {
    host: "crates.io",
    period: "all-time",
    valid: /^[\w-]+$/,
    fromLink: ([kind, name]) => (kind === "crates" ? name : undefined),
    count: async (name, get) => (await get(`https://crates.io/api/v1/crates/${encodePath(name)}`)).crate.downloads,
  },
  npm: {
    host: "npmjs.com",
    period: "all-time",
    valid: /^(@[^\s/@]+\/)?[^\s/@]+$/,
    fromLink: ([kind, name, rest]) =>
      kind !== "package" ? undefined : name?.startsWith("@") && !name.includes("/") ? `${name}/${rest ?? ""}` : name,
    async count(name, get) {
      const parts = await Promise.all(
        npmWindows().map((range) => get(`https://api.npmjs.org/downloads/point/${range}/${encodePath(name)}`)),
      )
      return sum(parts, (p) => p.downloads)
    },
  },
  jitpack: {
    host: "jitpack.io",
    period: "month",
    valid: /^[\w.-]+\/[\w.-]+$/,
    fromLink: (_path, url) => url.hash.slice(1).split("/").slice(0, 2).join("/"),
    // JitPack answers 0, not an error, for user/repo without its com.github. prefix.
    count: async (name, get) =>
      (await get(`https://jitpack.io/api/downloads/${encodePath(/^[^/]*\./.test(name) ? name : `com.github.${name}`)}`)).month,
  },
  pub: {
    host: "pub.dev",
    period: "month",
    valid: /^\w+$/,
    fromLink: ([kind, name]) => (kind === "packages" ? name : undefined),
    count: async (name, get) => (await get(`https://pub.dev/api/packages/${encodePath(name)}/score`)).downloadCount30Days,
  },
  pypi: {
    host: "pypi.org",
    period: "180-days",
    valid: /^[\w.-]+$/,
    fromLink: ([kind, name]) => (kind === "project" ? name : undefined),
    clean: (name) => name.toLowerCase().replace(/[-_.]+/g, "-"),
    async count(name, get) {
      const body = await get(`https://pypistats.org/api/packages/${encodePath(name)}/overall?mirrors=false`)
      return sum(body.data as { downloads: number }[], (row) => row.downloads)
    },
  },
  flathub: {
    host: "flathub.org",
    period: "all-time",
    valid: /^[\w-]+(\.[\w-]+)+$/,
    // Links can carry a language first, such as /en/apps/<id>.
    fromLink: (path) => (path.includes("apps") ? path[path.indexOf("apps") + 1] : undefined),
    count: async (name, get) => (await get(`https://flathub.org/api/v2/stats/${encodePath(name)}`)).installs_total,
  },
}

const NAMES = Object.keys(SOURCES) as Source[]
const bad = (message: string) => new DlcountError("bad-input", message)

function fromLink(link: string): { source: Source; name: string } {
  let url: URL
  let path: string[]
  try {
    url = new URL(link)
    path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  } catch {
    throw bad(`Not a valid link: ${link}`)
  }
  const host = url.hostname.replace(/^www\./, "")
  const source = NAMES.find((s) => SOURCES[s].host === host)
  if (!source) throw bad(`No source for ${host}. Supported sources: ${NAMES.join(", ")}`)
  const name = SOURCES[source].fromLink(path, url)
  if (!name) throw bad(`No package name in this ${source} link: ${link}`)
  return { source, name }
}

function resolve(input: string, wanted?: Source): { source: Source; name: string } {
  if (wanted !== undefined && !NAMES.includes(wanted)) {
    throw bad(`Unknown source ${wanted}. Supported sources: ${NAMES.join(", ")}`)
  }
  let source = wanted
  let name = input.trim()
  if (/^https?:\/\//i.test(name)) {
    const link = fromLink(name)
    const sharesNames = (s: Source) => s === "github" || s === "jitpack"
    if (wanted && wanted !== link.source && !(sharesNames(wanted) && sharesNames(link.source))) {
      throw bad(`A ${link.source} link cannot be counted on ${wanted}`)
    }
    source = wanted ?? link.source
    name = link.name
  }
  if (!source) throw bad(`A plain name needs a source: ${NAMES.join(", ")}`)
  const entry = SOURCES[source]
  name = entry.clean?.(name) ?? name
  if (!entry.valid.test(name) || name.split("/").some((part) => /^\.+$/.test(part))) {
    throw bad(`Not a valid ${source} name: ${name}`)
  }
  return { source, name }
}

export async function downloads(input: string, options: Options = {}): Promise<DownloadCount> {
  const { source, name } = resolve(input, options.source)
  const { token, fetch: fetchImpl = fetch } = options
  const headers: Record<string, string> = { "User-Agent": "dlcount" }
  if (source === "github" && token) {
    // fetch repeats a bad header value in its error, so a malformed token must never reach it.
    if (!/^[\x21-\x7e]+$/.test(token)) throw bad("The GitHub token has characters a token cannot have")
    headers.Authorization = `Bearer ${token}`
  }

  const get: Get = async (url) => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) })
    if (res.ok) return res.json()
    if (res.status === 404) throw new DlcountError("not-found", `${source} has no ${name}`)
    const limited = res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")
    if (res.status === 429 || (res.status === 403 && limited)) {
      const hint = source === "github" && !token ? ". Pass a GitHub token for a higher limit" : ""
      throw new DlcountError("rate-limited", `${source} is limiting requests${hint}`)
    }
    throw new DlcountError("source-failed", `${source} answered ${res.status} for ${name}`)
  }

  try {
    const count = await SOURCES[source].count(name, get)
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("no count in the answer")
    return { source, name, count, period: SOURCES[source].period }
  } catch (cause) {
    if (cause instanceof DlcountError) throw cause
    throw new DlcountError("source-failed", `${source} failed for ${name}: ${(cause as Error).message}`, { cause })
  }
}
