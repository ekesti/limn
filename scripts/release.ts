const CARGO_MANIFEST = "rust/Cargo.toml";
const NPM_MANIFEST = "js/package.json";
const ZON_MANIFEST = "zig/build.zig.zon";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ZON_VERSION_RE = /^(\s*\.version\s*=\s*")([^"]+)(")/m;
const CARGO_PKG_HEADER_RE = /^\[package\]\s*$/m;
const TOML_SECTION_RE = /^\[[^\]]+\]/m;
const CARGO_VERSION_RE = /^(version\s*=\s*")([^"]+)(")/m;
const JSON_VERSION_RE = /("version"\s*:\s*")([^"]+)(")/;

interface ManifestHandler {
  readonly path: string;
  read(text: string): string;
  write(text: string, version: string): string;
}

function cargoPackageRange(text: string): [number, number] {
  const pkgMatch = CARGO_PKG_HEADER_RE.exec(text);
  if (!pkgMatch) {
    throw new Error(`${CARGO_MANIFEST}: missing [package] section`);
  }
  const start = pkgMatch.index + pkgMatch[0].length;
  const rest = text.slice(start);
  const nextSection = TOML_SECTION_RE.exec(rest);
  const end = nextSection ? start + nextSection.index : text.length;
  return [start, end];
}

const MANIFESTS: readonly ManifestHandler[] = [
  {
    path: CARGO_MANIFEST,
    read(text: string): string {
      const [start, end] = cargoPackageRange(text);
      const m = CARGO_VERSION_RE.exec(text.slice(start, end));
      if (!m) {
        throw new Error(`${CARGO_MANIFEST}: missing version in [package]`);
      }
      return m[2];
    },
    write(text: string, version: string): string {
      const [start, end] = cargoPackageRange(text);
      const slice = text.slice(start, end);
      if (!CARGO_VERSION_RE.test(slice)) {
        throw new Error(`${CARGO_MANIFEST}: missing version in [package]`);
      }
      const updated = slice.replace(CARGO_VERSION_RE, `$1${version}$3`);
      return text.slice(0, start) + updated + text.slice(end);
    },
  },
  {
    path: NPM_MANIFEST,
    read(text: string): string {
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("version" in parsed) ||
        typeof (parsed as { version: unknown }).version !== "string"
      ) {
        throw new Error(`${NPM_MANIFEST}: missing string version field`);
      }
      return (parsed as { version: string }).version;
    },
    write(text: string, version: string): string {
      if (!JSON_VERSION_RE.test(text)) {
        throw new Error(`${NPM_MANIFEST}: missing "version" field`);
      }
      return text.replace(JSON_VERSION_RE, `$1${version}$3`);
    },
  },
  {
    path: ZON_MANIFEST,
    read(text: string): string {
      const m = ZON_VERSION_RE.exec(text);
      if (!m) {
        throw new Error(`${ZON_MANIFEST}: missing .version field`);
      }
      return m[2];
    },
    write(text: string, version: string): string {
      if (!ZON_VERSION_RE.test(text)) {
        throw new Error(`${ZON_MANIFEST}: missing .version field`);
      }
      return text.replace(ZON_VERSION_RE, `$1${version}$3`);
    },
  },
];

function parseVersion(raw: string): string {
  const version = raw.startsWith("v") ? raw.slice(1) : raw;
  if (!SEMVER_RE.test(version)) {
    throw new Error(
      `invalid version "${raw}": expected X.Y.Z or X.Y.Z-prerelease`,
    );
  }
  return version;
}

async function readVersions(): Promise<
  { path: string; version: string; text: string }[]
> {
  return Promise.all(
    MANIFESTS.map(async (m) => {
      const text = await Bun.file(m.path).text();
      return { path: m.path, version: m.read(text), text };
    }),
  );
}

async function runCheck(expectedRaw?: string): Promise<void> {
  const expected =
    expectedRaw !== undefined && expectedRaw !== ""
      ? parseVersion(expectedRaw)
      : undefined;
  const entries = await readVersions();
  const invalid = entries.filter((e) => !SEMVER_RE.test(e.version));
  const baseline = expected ?? entries[0].version;
  const mismatched = entries.filter((e) => e.version !== baseline);

  if (invalid.length > 0 || mismatched.length > 0) {
    console.error("version check failed:");
    if (expected !== undefined) {
      console.error(`  expected: ${expected}`);
    }
    for (const entry of entries) {
      console.error(`  ${entry.path}: ${entry.version}`);
    }
    process.exit(1);
  }

  console.log(
    `ok: ${baseline} (${entries.map((e) => e.path).join(", ")})`,
  );
}

async function writeVersions(version: string): Promise<string[]> {
  const entries = await readVersions();
  const changed: string[] = [];
  for (let i = 0; i < MANIFESTS.length; i++) {
    const handler = MANIFESTS[i];
    const entry = entries[i];
    if (entry.version !== version) {
      await Bun.write(handler.path, handler.write(entry.text, version));
      changed.push(handler.path);
    }
  }
  return changed;
}

async function runBump(rawVersion: string | undefined): Promise<void> {
  if (!rawVersion) {
    usageAndExit();
  }
  const version = parseVersion(rawVersion);
  const changed = await writeVersions(version);
  if (changed.length === 0) {
    console.log(`all manifests already at ${version}`);
  } else {
    console.log(`updated to ${version}: ${changed.join(", ")}`);
  }
  console.log("next steps:");
  console.log("  just check");
  console.log(
    `  git add ${MANIFESTS.map((m) => m.path).join(" ")} && git commit -m "chore: release v${version}"`,
  );
  console.log(`  git tag -a v${version} -m "v${version}"`);
  console.log(`  git push origin main v${version}`);
}

function runCommand(cmd: string[], quiet = false): { code: number; stdout: string } {
  const res = Bun.spawnSync({
    cmd,
    stdin: "inherit",
    stdout: quiet ? "pipe" : "inherit",
    stderr: quiet ? "pipe" : "inherit",
  });
  const stdout = res.stdout ? new TextDecoder().decode(res.stdout) : "";
  return { code: res.exitCode, stdout };
}

function mustRun(cmd: string[]): void {
  const { code } = runCommand(cmd, false);
  if (code !== 0) {
    process.exit(code);
  }
}

async function runRelease(rawVersion: string | undefined): Promise<void> {
  if (!rawVersion) {
    usageAndExit();
  }
  const version = parseVersion(rawVersion);
  const tag = `v${version}`;

  const status = runCommand(["git", "status", "--porcelain"], true);
  if (status.code !== 0) {
    throw new Error("failed to inspect git status");
  }
  if (status.stdout.trim() !== "") {
    throw new Error("working tree is not clean; commit or stash changes first");
  }

  const tagCheck = runCommand(
    ["git", "rev-parse", "-q", "--verify", `refs/tags/${tag}`],
    true,
  );
  if (tagCheck.code === 0) {
    throw new Error(`tag ${tag} already exists`);
  }

  const changed = await writeVersions(version);
  if (changed.length > 0) {
    console.log(`updated to ${version}: ${changed.join(", ")}`);
  }

  mustRun(["just", "check"]);

  const paths = MANIFESTS.map((m) => m.path);
  mustRun(["git", "add", ...paths]);
  const cached = runCommand(["git", "diff", "--cached", "--quiet"], true);
  if (cached.code !== 0) {
    mustRun(["git", "commit", "-m", `chore: release ${tag}`]);
  }

  mustRun(["git", "tag", "-a", tag, "-m", tag]);
  console.log(`Created tag ${tag}. Push to publish: git push origin main ${tag}`);
}

function usageAndExit(): never {
  console.error(
    "usage: bun scripts/release.ts <check [version]|bump <version>|release <version>>",
  );
  process.exit(1);
}

async function main(): Promise<void> {
  const [subcmd, arg] = Bun.argv.slice(2);
  switch (subcmd) {
    case "check":
      await runCheck(arg);
      break;
    case "bump":
      await runBump(arg);
      break;
    case "release":
      await runRelease(arg);
      break;
    default:
      usageAndExit();
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`release: ${msg}`);
  process.exit(1);
});
