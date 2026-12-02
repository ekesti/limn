import { $ } from "bun";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

interface Slot {
  path: string;
  re: RegExp;
}

async function collectSlots(): Promise<Slot[]> {
  const integrations = await Array.fromAsync(
    new Bun.Glob("integrations/js/*/package.json").scan(),
  );
  const npmPaths = ["js/package.json", ...integrations.sort()];

  return [
    {
      path: "Cargo.toml",
      re: /^(\[workspace\.package\](?:\n(?!\[)[^\n]*)*\nversion = ")([^"]+)(")/m,
    },
    {
      path: "Cargo.toml",
      re: /^(limn-hl = \{[^\n]*\bversion = ")([^"]+)(")/m,
    },
    ...npmPaths.map((path) => ({ path, re: /^(\s*"version": ")([^"]+)(")/m })),
    { path: "build.zig.zon", re: /^(\s*\.version = ")([^"]+)(")/m },
    {
      path: "integrations/go/goldmarklimn/go.mod",
      re: /^(\s*github\.com\/ekesti\/limn v)(\S+)()/m,
    },
  ];
}

function parseVersion(raw: string): string {
  const version = raw.startsWith("v") ? raw.slice(1) : raw;
  if (!SEMVER_RE.test(version)) {
    throw new Error(
      `invalid version "${raw}": expected X.Y.Z or X.Y.Z-prerelease`,
    );
  }
  return version;
}

async function syncVersions(
  slots: readonly Slot[],
  target?: string,
): Promise<{ versions: { path: string; version: string }[]; changed: string[] }> {
  const files = new Map<string, string>();
  const versions: { path: string; version: string }[] = [];
  const changed = new Set<string>();

  for (const { path, re } of slots) {
    const text = files.get(path) ?? (await Bun.file(path).text());
    const match = re.exec(text);
    if (!match) {
      throw new Error(`${path}: version field not found`);
    }
    versions.push({ path, version: match[2] });
    if (target !== undefined && match[2] !== target) {
      files.set(path, text.replace(re, `$1${target}$3`));
      changed.add(path);
    } else {
      files.set(path, text);
    }
  }

  for (const path of changed) {
    await Bun.write(path, files.get(path)!);
  }
  return { versions, changed: [...changed] };
}

async function runCheck(expectedRaw?: string): Promise<void> {
  const expected = expectedRaw ? parseVersion(expectedRaw) : undefined;
  const { versions } = await syncVersions(await collectSlots());
  const baseline = expected ?? versions[0].version;
  const bad = versions.filter(
    (v) => !SEMVER_RE.test(v.version) || v.version !== baseline,
  );
  if (bad.length > 0) {
    console.error("version check failed:");
    if (expected) console.error(`  expected: ${expected}`);
    for (const v of versions) console.error(`  ${v.path}: ${v.version}`);
    process.exit(1);
  }
  const uniquePaths = [...new Set(versions.map((v) => v.path))];
  console.log(`ok: ${baseline} (${uniquePaths.join(", ")})`);
}

async function runBump(rawVersion?: string): Promise<void> {
  if (!rawVersion) usageAndExit();
  const version = parseVersion(rawVersion);
  const { changed } = await syncVersions(await collectSlots(), version);
  if (changed.some((p) => p.endsWith("package.json"))) {
    await $`bun install --lockfile-only`.quiet();
  }
  console.log(
    changed.length === 0
      ? `all manifests already at ${version}`
      : `updated to ${version}: ${changed.join(", ")}`,
  );
}

async function runRelease(rawVersion?: string): Promise<void> {
  if (!rawVersion) usageAndExit();
  const version = parseVersion(rawVersion);
  const tag = `v${version}`;

  if ((await $`git status --porcelain`.text()).trim() !== "") {
    throw new Error("working tree is not clean; commit or stash changes first");
  }
  const existing = await $`git rev-parse -q --verify refs/tags/${tag}`
    .quiet()
    .nothrow();
  if (existing.exitCode === 0) {
    throw new Error(`tag ${tag} already exists`);
  }

  const slots = await collectSlots();
  const { changed } = await syncVersions(slots, version);
  if (changed.some((p) => p.endsWith("package.json"))) {
    await $`bun install --lockfile-only`.quiet();
  }
  if (changed.length > 0) {
    console.log(`updated to ${version}: ${changed.join(", ")}`);
  }

  await $`just check`;

  const paths = [...new Set([...slots.map((s) => s.path), "bun.lock"])];
  await $`git add ${paths}`;
  if ((await $`git diff --cached --quiet`.quiet().nothrow()).exitCode !== 0) {
    await $`git commit -m ${`chore: release ${tag}`}`;
  }

  await $`git tag -a ${tag} -m ${tag}`;
  console.log(`Created tag ${tag}. Push to publish: git push origin main ${tag}`);
}

function usageAndExit(): never {
  console.error(
    "usage: bun tools/release.ts <check [version]|bump <version>|release <version>>",
  );
  process.exit(1);
}

const [subcmd, arg] = Bun.argv.slice(2);
try {
  if (subcmd === "check") await runCheck(arg);
  else if (subcmd === "bump") await runBump(arg);
  else if (subcmd === "release") await runRelease(arg);
  else usageAndExit();
} catch (err) {
  console.error(`release: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
