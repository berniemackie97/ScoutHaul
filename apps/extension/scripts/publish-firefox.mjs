#!/usr/bin/env node
// Builds, signs (via Mozilla AMO unlisted channel), and publishes the self-updating Firefox XPI.
//
// Usage:
//   pnpm --filter @overhaul/extension sign:firefox                  # build + sign only
//   pnpm --filter @overhaul/extension publish:firefox               # build + sign + GitHub Release + gh-pages updates.json
//   pnpm --filter @overhaul/extension publish:firefox --bump patch  # bump patch version first, then publish
//
// Credentials:
//   AMO_JWT_ISSUER / AMO_JWT_SECRET (or WEB_EXT_API_KEY / WEB_EXT_API_SECRET)
//   via environment variables or git-ignored apps/extension/.env.amo.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const extensionRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(extensionRoot, "../..");
const outputDir = join(extensionRoot, ".output", "firefox-mv3");
const distDir = join(extensionRoot, "dist");
const signedWorkDir = join(distDir, "signed");
const envAmoPath = join(extensionRoot, ".env.amo");
const pkgPath = join(extensionRoot, "package.json");

const REPO_SLUG = process.env.SCOUTHAUL_GITHUB_REPO ?? "berniemackie97/ScoutHaul";
const PAGES_BASE = process.env.SCOUTHAUL_PAGES_URL ?? "https://berniemackie97.github.io/ScoutHaul";

const args = process.argv.slice(2);
const signOnly = args.includes("--sign-only");
const skipPages = args.includes("--skip-pages");
const bumpIndex = args.indexOf("--bump");
const bumpKind = bumpIndex >= 0 ? args[bumpIndex + 1] : null;

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const loaded = {};
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    loaded[key] = val;
  }
  return loaded;
}

function bumpVersion(current, kind) {
  const parts = current.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Unsupported semver version: ${current}`);
  }
  if (kind === "patch") parts[2] += 1;
  else if (kind === "minor") {
    parts[1] += 1;
    parts[2] = 0;
  } else if (kind === "major") {
    parts[0] += 1;
    parts[1] = 0;
    parts[2] = 0;
  } else {
    throw new Error(`Invalid --bump value "${kind}". Use patch, minor, or major.`);
  }
  return parts.join(".");
}

const fileEnv = loadEnvFile(envAmoPath);
const apiKey =
  process.env.AMO_JWT_ISSUER ??
  process.env.WEB_EXT_API_KEY ??
  fileEnv.AMO_JWT_ISSUER ??
  fileEnv.WEB_EXT_API_KEY;
const apiSecret =
  process.env.AMO_JWT_SECRET ??
  process.env.WEB_EXT_API_SECRET ??
  fileEnv.AMO_JWT_SECRET ??
  fileEnv.WEB_EXT_API_SECRET;

if (!apiKey || !apiSecret) {
  console.error(
    "Missing Mozilla AMO API credentials. Set AMO_JWT_ISSUER and AMO_JWT_SECRET in environment or apps/extension/.env.amo."
  );
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
if (bumpKind) {
  pkg.version = bumpVersion(pkg.version, bumpKind);
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  console.log(`Bumped @overhaul/extension version to ${pkg.version}`);
}
const version = pkg.version;

console.log(`\n1/4 Building HaulScout Sync ${version} for Firefox (MV3)...`);
execFileSync("npx", ["wxt", "build", "-b", "firefox"], {
  cwd: extensionRoot,
  stdio: "inherit",
  env: process.env,
});

const manifest = JSON.parse(readFileSync(join(outputDir, "manifest.json"), "utf8"));
const addonId = manifest.browser_specific_settings?.gecko?.id;
const strictMinVersion = manifest.browser_specific_settings?.gecko?.strict_min_version ?? "142.0";
const updateUrl = manifest.browser_specific_settings?.gecko?.update_url;
if (!addonId) {
  console.error("manifest.json is missing browser_specific_settings.gecko.id");
  process.exit(1);
}
console.log(`  Add-on ID:  ${addonId}`);
console.log(`  Update URL: ${updateUrl ?? "(none)"}`);

rmSync(signedWorkDir, { recursive: true, force: true });
mkdirSync(signedWorkDir, { recursive: true });

console.log("\n2/4 Signing unlisted build with Mozilla AMO (web-ext sign)...");
execFileSync(
  "npx",
  [
    "web-ext",
    "sign",
    "--channel=unlisted",
    "--source-dir",
    outputDir,
    "--artifacts-dir",
    signedWorkDir,
    "--no-input",
  ],
  {
    cwd: extensionRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      WEB_EXT_API_KEY: apiKey,
      WEB_EXT_API_SECRET: apiSecret,
    },
  }
);

const xpis = readdirSync(signedWorkDir)
  .filter((name) => name.endsWith(".xpi"))
  .map((name) => ({ name, mtime: statSync(join(signedWorkDir, name)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime);

if (xpis.length === 0) {
  console.error("web-ext sign completed without producing a signed .xpi in dist/signed/");
  process.exit(1);
}

const signedFileName = `haulscout-sync-${version}-signed.xpi`;
const signedDest = join(distDir, signedFileName);
copyFileSync(join(signedWorkDir, xpis[0].name), signedDest);

const xpiBytes = readFileSync(signedDest);
const sha256 = createHash("sha256").update(xpiBytes).digest("hex");
const updateHash = `sha256:${sha256}`;

console.log(`\nSigned XPI ready: ${signedDest}`);
console.log(`  SHA-256: ${updateHash}`);

if (signOnly) {
  console.log("\n--sign-only set; skipping GitHub Release and gh-pages update.");
  process.exit(0);
}

const releaseTag = `extension-v${version}`;
const releaseDownloadUrl = `https://github.com/${REPO_SLUG}/releases/download/${releaseTag}/${signedFileName}`;

console.log(`\n3/4 Publishing GitHub Release ${releaseTag}...`);
let releaseExists = false;
try {
  execFileSync("gh", ["release", "view", releaseTag, "--repo", REPO_SLUG], {
    cwd: repoRoot,
    stdio: "ignore",
  });
  releaseExists = true;
} catch {
  releaseExists = false;
}

if (releaseExists) {
  execFileSync(
    "gh",
    ["release", "upload", releaseTag, signedDest, "--repo", REPO_SLUG, "--clobber"],
    { cwd: repoRoot, stdio: "inherit" }
  );
} else {
  execFileSync(
    "gh",
    [
      "release",
      "create",
      releaseTag,
      signedDest,
      "--repo",
      REPO_SLUG,
      "--title",
      `HaulScout Sync ${version} (Firefox)`,
      "--notes",
      `Mozilla-signed self-distributed Firefox extension v${version}.\n\nSHA-256: \`${sha256}\``,
    ],
    { cwd: repoRoot, stdio: "inherit" }
  );
}

if (skipPages) {
  console.log("\n--skip-pages set; skipping gh-pages updates.json publish.");
  process.exit(0);
}

console.log("\n4/4 Updating gh-pages updates.json for Firefox auto-updates...");
const remoteUrl = execFileSync("git", ["remote", "get-url", "origin"], {
  cwd: repoRoot,
  encoding: "utf8",
}).trim();

const scratchDir = mkdtempSync(join(tmpdir(), "scouthaul-gh-pages-"));
try {
  let hasRemoteGhPages = false;
  try {
    const lsRemote = execFileSync("git", ["ls-remote", "--heads", remoteUrl, "gh-pages"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    hasRemoteGhPages = lsRemote.trim().length > 0;
  } catch {
    hasRemoteGhPages = false;
  }

  if (hasRemoteGhPages) {
    execFileSync("git", ["clone", "--branch", "gh-pages", "--single-branch", remoteUrl, scratchDir], {
      stdio: "inherit",
    });
  } else {
    execFileSync("git", ["init", "-b", "gh-pages"], { cwd: scratchDir, stdio: "inherit" });
    execFileSync("git", ["remote", "add", "origin", remoteUrl], { cwd: scratchDir, stdio: "inherit" });
  }

  const updatesPath = join(scratchDir, "updates.json");
  let manifestData = { addons: {} };
  if (existsSync(updatesPath)) {
    try {
      manifestData = JSON.parse(readFileSync(updatesPath, "utf8"));
    } catch {
      manifestData = { addons: {} };
    }
  }
  if (!manifestData.addons || typeof manifestData.addons !== "object") {
    manifestData.addons = {};
  }
  const existingUpdates = Array.isArray(manifestData.addons[addonId]?.updates)
    ? manifestData.addons[addonId].updates
    : [];

  const nextEntry = {
    version,
    update_link: releaseDownloadUrl,
    update_hash: updateHash,
    applications: {
      gecko: {
        strict_min_version: strictMinVersion,
      },
    },
  };

  const filtered = existingUpdates.filter((entry) => entry.version !== version);
  filtered.push(nextEntry);
  manifestData.addons[addonId] = { updates: filtered };

  writeFileSync(updatesPath, `${JSON.stringify(manifestData, null, 2)}\n`, "utf8");
  writeFileSync(
    join(scratchDir, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>HaulScout Sync — Firefox Extension</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; max-width: 560px; margin: 4rem auto; padding: 0 1.25rem; line-height: 1.5; color: #111; }
      a.btn { display: inline-block; background: #111; color: #fff; text-decoration: none; padding: 0.75rem 1.25rem; border-radius: 8px; font-weight: 600; }
      code { background: #f3f4f6; padding: 0.15rem 0.35rem; border-radius: 4px; font-size: 0.9em; }
    </style>
  </head>
  <body>
    <h1>HaulScout Sync for Firefox</h1>
    <p>Latest signed release: <strong>v${version}</strong> (auto-updates automatically once installed).</p>
    <p><a class="btn" href="${releaseDownloadUrl}">Install HaulScout Sync v${version} (.xpi)</a></p>
    <p>Firefox auto-update manifest: <a href="./updates.json"><code>updates.json</code></a></p>
  </body>
</html>
`,
    "utf8"
  );

  execFileSync("git", ["add", "updates.json", "index.html"], { cwd: scratchDir, stdio: "inherit" });
  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: scratchDir,
    encoding: "utf8",
  }).trim();

  if (status) {
    execFileSync("git", ["commit", "-m", `Publish Firefox extension v${version}`], {
      cwd: scratchDir,
      stdio: "inherit",
    });
    execFileSync("git", ["push", "-u", "origin", "gh-pages"], {
      cwd: scratchDir,
      stdio: "inherit",
    });
  } else {
    console.log("  gh-pages already up to date.");
  }
} finally {
  rmSync(scratchDir, { recursive: true, force: true });
}

try {
  execFileSync("gh", ["api", `repos/${REPO_SLUG}/pages`], { cwd: repoRoot, stdio: "ignore" });
} catch {
  console.log("  Enabling GitHub Pages on gh-pages branch...");
  try {
    execFileSync(
      "gh",
      [
        "api",
        "--method",
        "POST",
        `repos/${REPO_SLUG}/pages`,
        "-f",
        "source[branch]=gh-pages",
        "-f",
        "source[path]=/",
      ],
      { cwd: repoRoot, stdio: "inherit" }
    );
  } catch {
    console.warn("  Could not auto-enable GitHub Pages via API; enable Pages → gh-pages in repo settings if needed.");
  }
}

console.log("\nDone! Firefox self-update channel is live:");
console.log(`  Install page:    ${PAGES_BASE}/`);
console.log(`  Signed XPI:      ${releaseDownloadUrl}`);
console.log(`  Updates JSON:    ${PAGES_BASE}/updates.json`);
console.log(`  Local signed XPI: ${signedDest}`);
