"""Versioned raw corpus snapshot management: pull, audit, pack, and publish."""

from __future__ import annotations

import hashlib
import io
import json
import lzma
import re
import shutil
import subprocess
import tarfile
import tempfile
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from tqdm import tqdm

from .collect import _http_session
from .paths import DATA_DIR, RAW_DIR, load_corpus_spec, load_languages, save_corpus_spec

DEFAULT_REPO = "ekesti/limn"
DEFAULT_TARGET = "main"
FIXED_MTIME = 1767225600  # 2026-01-01T00:00:00Z for deterministic tar headers

_TAG_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
_CORPUS_VER_RE = re.compile(r"^(.*?)(\d+)$")
_LOCAL_ABS_RE = re.compile(r"^(/|[A-Za-z]:[\\/])")


@dataclass(frozen=True)
class PackedCorpus:
    version: str
    archive_path: Path
    sha256_path: Path
    notes_path: Path
    sha256: str
    size_bytes: int
    manifest: dict[str, Any]


def validate_corpus_version(version: str) -> str:
    """Validate a corpus release tag so it can never trigger v* package releases."""
    v = version.strip()
    if not v or not _TAG_RE.match(v):
        raise ValueError(f"Invalid corpus version tag {version!r}: use lowercase letters, digits, '.', '-', '_'.")
    if v.startswith("v"):
        raise ValueError(
            f"Refusing corpus version tag {v!r}: tags starting with 'v' trigger .github/workflows/release.yml. "
            "Use e.g. 'detect-corpus-v2'."
        )
    return v


def next_corpus_version() -> str:
    """Compute the next corpus tag from configs/languages.json (e.g. detect-corpus-v1 -> detect-corpus-v2)."""
    cur = load_corpus_spec().get("version", "").strip()
    m = _CORPUS_VER_RE.match(cur)
    if m:
        return f"{m.group(1)}{int(m.group(2)) + 1}"
    return "detect-corpus-v1"


def _is_allowed_corpus_member(member: tarfile.TarInfo) -> bool:
    name = member.name.removeprefix("./")
    if name == "MANIFEST.json":
        return member.isfile()
    if name == "raw":
        return member.isdir()
    if name.startswith("raw/") and name.endswith(".jsonl") and "/" not in name[4:]:
        return member.isfile()
    return False


def pull_corpus(
    *,
    url: str | None = None,
    sha256: str | None = None,
    version: str | None = None,
    dest_dir: Path = DATA_DIR,
    force: bool = False,
) -> Path:
    """Download, SHA-256 verify, and extract the pinned raw corpus archive into dest_dir."""
    spec = load_corpus_spec()
    resolved_url = url or spec.get("url")
    resolved_sha = (sha256 if sha256 is not None else spec.get("sha256", "")).strip().lower()
    resolved_ver = version or (None if url else spec.get("version")) or "custom"
    if not resolved_url:
        raise RuntimeError("No corpus URL configured in configs/languages.json or passed via --url.")

    manifest_path = dest_dir / "MANIFEST.json"
    raw_dir = dest_dir / "raw"
    if not force and manifest_path.is_file():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            if existing.get("version") == resolved_ver:
                expected_files = existing.get("files", {})
                if expected_files and all((dest_dir / rel).is_file() for rel in expected_files):
                    print(
                        f"Corpus '{resolved_ver}' already present in {raw_dir} "
                        f"({existing.get('files_count', len(expected_files))} files). Use --force to re-download."
                    )
                    return raw_dir
        except Exception:
            pass

    if not force and raw_dir.is_dir() and any(raw_dir.glob("*.jsonl")):
        raise SystemExit(
            f"Raw corpus files already exist in {raw_dir} without matching MANIFEST.json. "
            "Pass --force to download and overwrite."
        )

    dest_dir.mkdir(parents=True, exist_ok=True)
    sess = _http_session()

    with tempfile.TemporaryDirectory(prefix="limn_corpus_") as tmp:
        archive_path = Path(tmp) / "corpus.tar.xz"
        hasher = hashlib.sha256()

        print(f"Downloading {resolved_ver} from {resolved_url} ...")
        with sess.get(resolved_url, stream=True, timeout=180) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("Content-Length", "0") or 0) or None
            with (
                archive_path.open("wb") as out,
                tqdm(total=total, unit="B", unit_scale=True, unit_divisor=1024, desc=resolved_ver) as bar,
            ):
                for chunk in resp.iter_content(chunk_size=1 << 18):
                    if not chunk:
                        continue
                    out.write(chunk)
                    hasher.update(chunk)
                    bar.update(len(chunk))

        actual_sha = hasher.hexdigest()
        if resolved_sha and actual_sha != resolved_sha:
            raise RuntimeError(
                f"SHA-256 mismatch for {resolved_url}:\n"
                f"  expected: {resolved_sha}\n"
                f"  actual:   {actual_sha}"
            )
        if resolved_sha:
            print(f"Verified SHA-256: {actual_sha}")

        with tarfile.open(archive_path, "r:*") as tf:
            members = tf.getmembers()
            bad = [m.name for m in members if not _is_allowed_corpus_member(m)]
            if bad:
                raise RuntimeError(f"Refusing to extract unexpected archive members: {bad[:5]}")
            tf.extractall(dest_dir, filter="data")

    if manifest_path.is_file():
        m = json.loads(manifest_path.read_text(encoding="utf-8"))
        print(
            f"Extracted {m.get('version', resolved_ver)} -> {raw_dir} "
            f"({m.get('languages_count', '?')} langs, {m.get('files_count', '?')} files, {m.get('rows_count', '?')} rows)."
        )
    else:
        print(f"Extracted corpus -> {raw_dir}")
    return raw_dir


def _audit_and_build_manifest(
    raw_dir: Path,
    version: str,
    *,
    allow_missing: bool = False,
) -> tuple[dict[str, Any], list[Path], int, int]:
    """Audit raw/*.jsonl for integrity and privacy, returning (manifest, included_files, raw_bytes, gh_repos)."""
    if not raw_dir.is_dir():
        raise SystemExit(f"Error: raw corpus directory not found: {raw_dir}")

    cfg_langs = set(load_languages())
    lang_rows: Counter[str] = Counter()
    lang_repos: dict[str, set[str]] = defaultdict(set)
    source_rows: Counter[str] = Counter()
    gh_repos: set[str] = set()
    files_meta: dict[str, dict[str, Any]] = {}
    included_files: list[Path] = []
    errors: list[str] = []
    total_rows = 0
    total_raw_bytes = 0

    for p in sorted(raw_dir.glob("*.jsonl")):
        size = p.stat().st_size
        if size == 0:
            continue
        included_files.append(p)
        total_raw_bytes += size

        file_hash = hashlib.sha256()
        with p.open("rb") as fb:
            for chunk in iter(lambda: fb.read(1 << 20), b""):
                file_hash.update(chunk)

        n = 0
        with p.open("r", encoding="utf-8") as ft:
            for ln_no, line in enumerate(ft, 1):
                if not line.strip():
                    continue
                try:
                    r = json.loads(line)
                except json.JSONDecodeError as exc:
                    errors.append(f"{p.name}:{ln_no}: invalid JSON ({exc.msg})")
                    continue
                n += 1
                total_rows += 1
                lang = str(r.get("lang", ""))
                repo = str(r.get("repo", ""))
                rel_path = str(r.get("path", ""))
                src = str(r.get("source", "unknown"))

                if lang not in cfg_langs:
                    errors.append(f"{p.name}:{ln_no}: unknown language {lang!r} not in configs/languages.json")
                if repo.startswith("local:") or _LOCAL_ABS_RE.match(repo):
                    errors.append(f"{p.name}:{ln_no}: local/private repo identifier {repo!r}")
                if _LOCAL_ABS_RE.match(rel_path):
                    errors.append(f"{p.name}:{ln_no}: local/absolute path {rel_path!r}")

                lang_rows[lang] += 1
                lang_repos[lang].add(repo)
                if repo.startswith("gh:"):
                    gh_repos.add(repo)
                src_group = (
                    "the-stack-smol-xl"
                    if src.startswith(("stack-smol-xl:", "the-stack-smol-xl/"))
                    else src.split(":")[0]
                )
                source_rows[src_group] += 1

        files_meta[f"raw/{p.name}"] = {"rows": n, "bytes": size, "sha256": file_hash.hexdigest()}

    if not included_files:
        raise SystemExit(f"Error: no non-empty *.jsonl files found in {raw_dir}")

    missing_langs = sorted(cfg_langs - set(lang_rows.keys()))
    if missing_langs and not allow_missing:
        errors.append(f"missing raw data for {len(missing_langs)} configured language(s): {', '.join(missing_langs)}")

    if errors:
        preview = "\n  - ".join(errors[:20])
        more = f"\n  ... and {len(errors) - 20} more" if len(errors) > 20 else ""
        raise SystemExit(f"Corpus audit failed ({len(errors)} issue(s)):\n  - {preview}{more}")

    manifest: dict[str, Any] = {
        "version": version,
        "languages_count": len(lang_rows),
        "files_count": len(files_meta),
        "rows_count": total_rows,
        "sources": dict(source_rows.most_common()),
        "languages": {
            lang: {"rows": lang_rows[lang], "repos": len(lang_repos[lang])}
            for lang in sorted(lang_rows)
        },
        "files": files_meta,
    }
    return manifest, included_files, total_raw_bytes, len(gh_repos)


def _write_deterministic_tar_xz(archive_path: Path, manifest_bytes: bytes, included_files: list[Path]) -> None:
    """Write a deterministic .tar.xz archive containing MANIFEST.json and raw/*.jsonl."""

    def _add_members(tf: tarfile.TarFile) -> None:
        mi = tarfile.TarInfo(name="MANIFEST.json")
        mi.size = len(manifest_bytes)
        mi.mode = 0o644
        mi.mtime = FIXED_MTIME
        tf.addfile(mi, io.BytesIO(manifest_bytes))

        di = tarfile.TarInfo(name="raw")
        di.type = tarfile.DIRTYPE
        di.mode = 0o755
        di.mtime = FIXED_MTIME
        tf.addfile(di)

        for p in included_files:
            fi = tarfile.TarInfo(name=f"raw/{p.name}")
            fi.size = p.stat().st_size
            fi.mode = 0o644
            fi.mtime = FIXED_MTIME
            with p.open("rb") as f:
                tf.addfile(fi, f)

    xz_bin = shutil.which("xz")
    if xz_bin:
        with archive_path.open("wb") as out:
            proc = subprocess.Popen([xz_bin, "-T0", "-6", "-c"], stdin=subprocess.PIPE, stdout=out)
            assert proc.stdin is not None
            try:
                with tarfile.open(fileobj=proc.stdin, mode="w|") as tf:
                    _add_members(tf)
            finally:
                proc.stdin.close()
                rc = proc.wait()
            if rc != 0:
                raise RuntimeError(f"xz compression failed with exit code {rc}")
        return

    with lzma.open(archive_path, "wb", preset=6) as out, tarfile.open(fileobj=out, mode="w|") as tf:
        _add_members(tf)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _render_release_notes(
    *,
    version: str,
    archive_name: str,
    size_bytes: int,
    raw_bytes: int,
    sha256: str,
    manifest: dict[str, Any],
    gh_repos_count: int,
    repo: str,
) -> str:
    size_mb = size_bytes / (1024 * 1024)
    raw_mb = raw_bytes / (1024 * 1024)
    langs_n = manifest["languages_count"]
    files_n = manifest["files_count"]
    rows_n = manifest["rows_count"]
    source_lines = "\n".join(f"- `{src}`: {cnt:,} rows" for src, cnt in manifest["sources"].items())
    return (
        f"Versioned raw training corpus snapshot for `tools/detect/model.json` ({langs_n} languages).\n\n"
        "This asset exists so contributors can reproduce `limn`'s language-detection model or add new languages "
        "without re-cloning thousands of repositories.\n\n"
        "## Contents\n\n"
        f"- **Archive**: `{archive_name}` ({size_bytes:,} bytes / ~{size_mb:.1f} MB compressed, ~{raw_mb:.0f} MB uncompressed)\n"
        f"- **SHA-256**: `{sha256}`\n"
        f"- **Coverage**: {langs_n} languages, {files_n} non-empty `.jsonl` files under `raw/`, "
        f"{rows_n:,} source samples ({gh_repos_count:,} unique GitHub repositories), plus `MANIFEST.json` with per-language and per-file checksums.\n\n"
        "## Provenance\n\n"
        "All samples are drawn from public datasets and public open-source repositories:\n\n"
        f"{source_lines}\n\n"
        "Each sample retains its original source/repository metadata (`repo`, `path`, `source`) and remains under its upstream license. "
        f"If you are a repository owner and would like your files excluded from future snapshots, please open an issue on `{repo}`.\n\n"
        "## Usage\n\n"
        "```sh\n"
        "# Recommended: download, verify SHA-256, and extract into tools/detect/data/\n"
        "uv run --project tools/detect limn-detect pull-corpus\n\n"
        "# Or extract manually:\n"
        "mkdir -p tools/detect/data\n"
        f"tar -xJf {archive_name} -C tools/detect/data\n"
        "```\n"
    )


def pack_corpus(
    *,
    version: str | None = None,
    out_dir: Path,
    raw_dir: Path = RAW_DIR,
    repo: str = DEFAULT_REPO,
    allow_missing: bool = False,
) -> PackedCorpus:
    """Audit raw corpus, write deterministic .tar.xz + .sha256 + release notes into out_dir."""
    resolved_ver = validate_corpus_version(version or next_corpus_version())
    print(f"Auditing raw corpus in {raw_dir} for '{resolved_ver}'...")
    manifest, included_files, raw_bytes, gh_repos_count = _audit_and_build_manifest(
        raw_dir, resolved_ver, allow_missing=allow_missing
    )
    print(
        f"Audit passed: {manifest['languages_count']} langs, {manifest['files_count']} files, "
        f"{manifest['rows_count']:,} rows ({raw_bytes / (1024 * 1024):.1f} MB uncompressed)."
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    archive_name = f"limn-{resolved_ver}.tar.xz"
    archive_path = out_dir / archive_name
    sha256_path = out_dir / f"{archive_name}.sha256"
    notes_path = out_dir / f"{resolved_ver}-release-notes.md"

    manifest_bytes = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
    print(f"Packing deterministic archive -> {archive_path} ...")
    _write_deterministic_tar_xz(archive_path, manifest_bytes, included_files)

    sha256 = _sha256_file(archive_path)
    size_bytes = archive_path.stat().st_size
    sha256_path.write_text(f"{sha256}  {archive_name}\n", encoding="utf-8")
    notes_path.write_text(
        _render_release_notes(
            version=resolved_ver,
            archive_name=archive_name,
            size_bytes=size_bytes,
            raw_bytes=raw_bytes,
            sha256=sha256,
            manifest=manifest,
            gh_repos_count=gh_repos_count,
            repo=repo,
        ),
        encoding="utf-8",
    )

    print(f"Archive: {archive_path} ({size_bytes:,} bytes / {size_bytes / (1024 * 1024):.1f} MB)")
    print(f"SHA-256: {sha256}")
    return PackedCorpus(
        version=resolved_ver,
        archive_path=archive_path,
        sha256_path=sha256_path,
        notes_path=notes_path,
        sha256=sha256,
        size_bytes=size_bytes,
        manifest=manifest,
    )


def _check_gh_ready(repo: str, version: str) -> None:
    if not shutil.which("gh"):
        raise SystemExit("Error: GitHub CLI (`gh`) is required for publish-corpus.")
    auth = subprocess.run(["gh", "auth", "status"], capture_output=True, text=True)
    if auth.returncode != 0:
        raise SystemExit(f"Error: `gh` is not authenticated. Run `gh auth login` first.\n{auth.stderr.strip()}")
    existing = subprocess.run(
        ["gh", "release", "view", version, "--repo", repo],
        capture_output=True,
        text=True,
    )
    if existing.returncode == 0:
        raise SystemExit(
            f"Error: GitHub Release '{version}' already exists on {repo}. "
            "Pick a new --version (e.g. next sequence number)."
        )


def publish_corpus(
    *,
    version: str | None = None,
    repo: str = DEFAULT_REPO,
    target: str = DEFAULT_TARGET,
    raw_dir: Path = RAW_DIR,
    dry_run: bool = False,
    allow_missing: bool = False,
    keep_dir: Path | None = None,
) -> PackedCorpus:
    """Audit, pack, publish a non-latest GitHub Release, and pin URL/SHA-256 in configs/languages.json."""
    resolved_ver = validate_corpus_version(version or next_corpus_version())
    if not dry_run:
        _check_gh_ready(repo, resolved_ver)

    tmp_ctx = tempfile.TemporaryDirectory(prefix=f"limn_{resolved_ver}_") if keep_dir is None else None
    out_dir = keep_dir if keep_dir is not None else Path(tmp_ctx.name)  # type: ignore[union-attr]
    try:
        packed = pack_corpus(
            version=resolved_ver,
            out_dir=out_dir,
            raw_dir=raw_dir,
            repo=repo,
            allow_missing=allow_missing,
        )
        asset_url = f"https://github.com/{repo}/releases/download/{resolved_ver}/{packed.archive_path.name}"
        gh_cmd = [
            "gh", "release", "create", resolved_ver,
            str(packed.archive_path),
            str(packed.sha256_path),
            "--repo", repo,
            "--title", resolved_ver,
            "--latest=false",
            "--target", target,
            "-F", str(packed.notes_path),
        ]

        if dry_run:
            print("\n[dry-run] Would execute:")
            print("  " + " ".join(gh_cmd))
            print("\n[dry-run] Would pin in configs/languages.json:")
            print(json.dumps({"corpus": {"version": resolved_ver, "url": asset_url, "sha256": packed.sha256}}, indent=2))
            return packed

        print(f"\nPublishing GitHub Release '{resolved_ver}' to {repo} (--latest=false, --target {target})...")
        subprocess.run(gh_cmd, check=True)

        save_corpus_spec(resolved_ver, asset_url, packed.sha256)
        if raw_dir.resolve() == RAW_DIR.resolve():
            (DATA_DIR / "MANIFEST.json").write_text(json.dumps(packed.manifest, indent=2) + "\n", encoding="utf-8")

        print(f"\nPublished: https://github.com/{repo}/releases/tag/{resolved_ver}")
        print("Updated tools/detect/configs/languages.json with the new corpus URL and SHA-256.")
        print("Next: commit and push tools/detect/configs/languages.json (along with any model.json changes).")
        return packed
    finally:
        if tmp_ctx is not None:
            tmp_ctx.cleanup()
