// Asks every real registry once. Run by hand with: npm run live
import { downloads } from "../src/index.ts"

const links = [
  "https://github.com/rizukirr/apic",
  "https://crates.io/crates/freyja",
  "https://www.npmjs.com/package/@rizukirr/vibekit",
  "https://jitpack.io/#rizukirr/audx-android",
  "https://pub.dev/packages/libmuslim",
  "https://pypi.org/project/mmcli-dl",
  "https://flathub.org/en/apps/io.github.rizukirr.apic",
]

for (const link of links) {
  try {
    console.log(await downloads(link, { token: process.env.GITHUB_TOKEN }))
  } catch (err) {
    console.error(link, (err as Error).message)
    process.exitCode = 1
  }
}
