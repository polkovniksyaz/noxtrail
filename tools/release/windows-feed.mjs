// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
// Sign a Windows installer and prepare latest.json. This never uploads a release.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { resolve, dirname, basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const installer = resolve(process.argv[2] ?? "");
const key = process.env.NOXTRAIL_UPDATER_KEY;
if (!process.argv[2] || !existsSync(installer) || !key || !existsSync(key)) {
  console.error("Usage: NOXTRAIL_UPDATER_KEY=<private-key-file> node tools/release/windows-feed.mjs <Noxtrail_version_x64-setup.exe>");
  process.exit(1);
}
const version = JSON.parse(readFileSync(join(root, "desktop/package.json"), "utf8")).version;
const prerelease = version.split("+")[0].split("-")[1]?.split(".")[0];
const channel = !prerelease ? "stable" : ["beta", "rc"].includes(prerelease) ? "beta" : prerelease === "dev" ? "dev" : null;
if (!channel) throw new Error("Only stable, beta, rc and dev release versions may produce an update feed");
const name = `Noxtrail_${version}_x64-setup.exe`;
if (basename(installer) !== name) throw new Error(`Expected ${name}`);
// Capture all signer output: it must never log key material into CI or a chat.
try {
  execFileSync(process.execPath, [join(root, "desktop/node_modules/@tauri-apps/cli/tauri.js"),
    "signer", "sign", "-f", key, "-p", process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "", "--app-version", version, installer], { stdio: "pipe" });
} catch { throw new Error("Installer signing failed; check the signing key and password"); }
const signature = readFileSync(installer + ".sig", "utf8").trim();
const release = `https://github.com/polkovniksyaz/noxtrail/releases/download/v${version}`;
const bytes = readFileSync(installer);
const feed = {
  version,
  channel,
  critical: process.env.NOXTRAIL_CRITICAL_UPDATE === "1",
  notes: process.env.NOXTRAIL_RELEASE_NOTES_FILE ? readFileSync(process.env.NOXTRAIL_RELEASE_NOTES_FILE, "utf8") : `https://github.com/polkovniksyaz/noxtrail/releases/tag/v${version}`,
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature, url: `${release}/${name}`, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } },
};
let sums = `${feed.platforms["windows-x86_64"].sha256}  ${name}\n`;
const userName = `Noxtrail_${version}_x64-user-setup.exe`, userInstaller = join(dirname(installer), userName);
if (existsSync(userInstaller)) {
  try { execFileSync(process.execPath, [join(root, "desktop/node_modules/@tauri-apps/cli/tauri.js"), "signer", "sign", "-f", key, "-p", process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "", "--app-version", version, userInstaller], { stdio: "pipe" }); }
  catch { throw new Error("Per-user installer signing failed"); }
  const userBytes = readFileSync(userInstaller), sha256 = createHash("sha256").update(userBytes).digest("hex");
  feed.platforms["windows-x86_64-user"] = { signature: readFileSync(userInstaller + ".sig", "utf8").trim(), url: `${release}/${userName}`, size: userBytes.length, sha256 };
  sums += `${sha256}  ${userName}\n`;
}
const feedName = { stable: "latest.json", beta: "beta.json", dev: "dev.json" }[channel];
for (const file of [feedName, "version.json"]) writeFileSync(join(dirname(installer), file), JSON.stringify(feed, null, 2) + "\n");
writeFileSync(join(dirname(installer), "SHA256SUMS"), sums);
for (const notice of ["LICENSE", "NOTICE"]) copyFileSync(join(root, notice), join(dirname(installer), notice));
console.log(`Prepared ${name}.sig, ${feedName}, version.json and SHA256SUMS locally. No release was uploaded.`);
