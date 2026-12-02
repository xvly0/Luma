#!/usr/bin/env python3
"""
Luma Unified Release Builder — builds Frontend + Android APK + Windows single-file EXE
synchronized to the exact same version and outputs GitHub-Release-ready artifacts in releases/.

Usage:
    python build_release.py                  # build current version from version.json
    python build_release.py 1.0.0            # bump to 1.0.0 (auto-increments Android versionCode)
    python build_release.py 1.0.0 --skip-apk # build only desktop EXE
    python build_release.py 1.0.0 --skip-exe # build only Android APK
"""

import argparse
import concurrent.futures
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERSION_FILE = ROOT / "version.json"
FRONTEND_DIR = ROOT / "frontend"
ANDROID_DIR = ROOT / "android"
DESKTOP_TAURI_DIR = ROOT / "desktop" / "src-tauri"
DESKTOP_INSTALLER_NSI = ROOT / "desktop" / "installer" / "luma.nsi"
DESKTOP_RELEASE_DIR = ROOT / "desktop" / "release"
RELEASES_DIR = ROOT / "releases"


def find_makensis() -> Path | None:
    found = shutil.which("makensis")
    if found:
        return Path(found)
    local_app = Path(os.environ.get("LOCALAPPDATA", ""))
    candidates = [
        Path(r"C:\Program Files (x86)\NSIS\makensis.exe"),
        Path(r"C:\Program Files\NSIS\makensis.exe"),
        local_app / "tauri" / "NSIS" / "makensis.exe",
    ]
    tauri_nsis_dir = local_app / "tauri" / "NSIS"
    if tauri_nsis_dir.exists():
        candidates.extend(sorted(tauri_nsis_dir.glob("nsis-*/makensis.exe"), reverse=True))
    for c in candidates:
        if c.exists():
            return c
    return None


def write_if_changed(path: Path, content: str) -> None:
    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == content:
                return
        except Exception:
            pass
    path.write_text(content, encoding="utf-8")


def run_step(title: str, cmd: list[str], cwd: Path, capture: bool = False) -> float:
    t0 = time.perf_counter()
    print(f"\n==> {title}", flush=True)
    if capture:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            shell=(os.name == "nt"),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        elapsed = time.perf_counter() - t0
        if proc.returncode != 0:
            if proc.stdout:
                print(proc.stdout, file=sys.stderr, flush=True)
            raise RuntimeError(f"Step failed ({proc.returncode}): {' '.join(cmd)}")
        print(f"    [OK] {title} ({elapsed:.1f}s)", flush=True)
        return elapsed
    proc = subprocess.run(cmd, cwd=str(cwd), shell=(os.name == "nt"))
    elapsed = time.perf_counter() - t0
    if proc.returncode != 0:
        raise RuntimeError(f"Step failed ({proc.returncode}): {' '.join(cmd)}")
    print(f"    [OK] {title} ({elapsed:.1f}s)", flush=True)
    return elapsed


def clean_stale_artifacts(directory: Path, patterns: list[str], keep_names: set[str] | None = None) -> int:
    if not directory.exists():
        return 0
    keep = keep_names or set()
    removed = 0
    for pattern in patterns:
        for f in directory.glob(pattern):
            if f.is_file() and f.name not in keep:
                try:
                    f.unlink()
                    removed += 1
                except PermissionError:
                    print(f"  [WARN] Could not remove locked file: {f.name}")
    return removed


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_version_meta() -> dict:
    if VERSION_FILE.exists():
        return json.loads(VERSION_FILE.read_text(encoding="utf-8"))
    return {"version": "1.0.0", "versionCode": 5, "githubRepo": "xvly0/Luma"}


def validate_semver(v: str) -> str:
    clean = v.strip().lstrip("vV")
    if not re.match(r"^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$", clean):
        raise ValueError(f"Invalid semver version: {v!r} (expected e.g. 2.3.0)")
    return clean


def sync_versions(version: str, version_code: int, github_repo: str) -> None:
    print(f"==> Syncing version v{version} (Android versionCode={version_code}, repo={github_repo})")

    write_if_changed(
        VERSION_FILE,
        json.dumps(
            {"version": version, "versionCode": version_code, "githubRepo": github_repo},
            indent=2,
        )
        + "\n",
    )

    pkg_path = FRONTEND_DIR / "package.json"
    pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
    pkg["version"] = version
    write_if_changed(pkg_path, json.dumps(pkg, indent=2) + "\n")

    write_if_changed(
        FRONTEND_DIR / "src" / "version.ts",
        f"export const APP_VERSION = '{version}';\nexport const GITHUB_REPO = '{github_repo}';\n",
    )

    gradle_path = ANDROID_DIR / "app" / "build.gradle.kts"
    gradle_txt = gradle_path.read_text(encoding="utf-8")
    gradle_txt = re.sub(r"versionCode\s*=\s*\d+", f"versionCode = {version_code}", gradle_txt, count=1)
    gradle_txt = re.sub(r'versionName\s*=\s*"[^"]+"', f'versionName = "{version}"', gradle_txt, count=1)
    write_if_changed(gradle_path, gradle_txt)

    cargo_path = DESKTOP_TAURI_DIR / "Cargo.toml"
    cargo_txt = cargo_path.read_text(encoding="utf-8")
    cargo_txt = re.sub(
        r'(?m)^version\s*=\s*"[^"]+"',
        f'version = "{version}"',
        cargo_txt,
        count=1,
    )
    write_if_changed(cargo_path, cargo_txt)

    tauri_conf_path = DESKTOP_TAURI_DIR / "tauri.conf.json"
    tauri_conf = json.loads(tauri_conf_path.read_text(encoding="utf-8"))
    tauri_conf["version"] = version
    write_if_changed(tauri_conf_path, json.dumps(tauri_conf, indent=2) + "\n")

    rust_updater = DESKTOP_TAURI_DIR / "src" / "updater.rs"
    if rust_updater.exists():
        txt = rust_updater.read_text(encoding="utf-8")
        txt = re.sub(
            r'pub const DEFAULT_GITHUB_REPO: &str = "[^"]+";',
            f'pub const DEFAULT_GITHUB_REPO: &str = "{github_repo}";',
            txt,
            count=1,
        )
        write_if_changed(rust_updater, txt)

    kt_updater = ANDROID_DIR / "app" / "src" / "main" / "kotlin" / "com" / "vela" / "app" / "VelaUpdater.kt"
    if kt_updater.exists():
        txt = kt_updater.read_text(encoding="utf-8")
        txt = re.sub(r'const val REPO = "[^"]+"', f'const val REPO = "{github_repo}"', txt, count=1)
        write_if_changed(kt_updater, txt)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Luma Android APK and Windows EXE together")
    parser.add_argument("version", nargs="?", help="Optional new semver version (e.g. 1.0.0)")
    parser.add_argument("--version-code", type=int, help="Explicit Android versionCode override")
    parser.add_argument("--repo", help="GitHub repo (owner/name) for auto-updates")
    parser.add_argument("--skip-apk", action="store_true", help="Skip Android APK build")
    parser.add_argument("--skip-exe", action="store_true", help="Skip Windows EXE build")
    args = parser.parse_args()

    meta = load_version_meta()
    prev_version = meta.get("version", "1.0.0")
    prev_code = int(meta.get("versionCode", 5))
    github_repo = args.repo or meta.get("githubRepo", "xvly0/Luma")

    if args.version:
        version = validate_semver(args.version)
        version_code = args.version_code if args.version_code is not None else (
            prev_code + 1 if version != prev_version else prev_code
        )
    else:
        version = validate_semver(prev_version)
        version_code = args.version_code if args.version_code is not None else prev_code

    t_total = time.perf_counter()
    sync_versions(version, version_code, github_repo)

    run_step("Building Frontend (tsc + vite build)", ["npm", "run", "build"], FRONTEND_DIR)

    RELEASES_DIR.mkdir(parents=True, exist_ok=True)
    artifacts: list[Path] = []

    def build_android(capture: bool) -> list[Path]:
        gradlew = "gradlew.bat" if os.name == "nt" else "./gradlew"
        run_step(
            "Building Android APK (assembleRelease)",
            [gradlew, "assembleRelease", "--parallel", "--build-cache"],
            ANDROID_DIR,
            capture=capture,
        )
        apk_src = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "release" / "app-release.apk"
        if not apk_src.exists():
            raise FileNotFoundError(f"Expected APK not found: {apk_src}")
        apk_out = RELEASES_DIR / f"Luma-v{version}-android.apk"
        clean_stale_artifacts(RELEASES_DIR, ["*.apk"], keep_names={apk_out.name})
        shutil.copy2(apk_src, apk_out)
        shutil.copy2(apk_src, ROOT / "Luma.apk")
        return [apk_out]

    def build_windows(capture: bool) -> list[Path]:
        built: list[Path] = []
        run_step(
            "Building Windows Single-File EXE (cargo build --release --bin luma)",
            ["cargo", "build", "--release", "--bin", "luma"],
            DESKTOP_TAURI_DIR,
            capture=capture,
        )
        exe_src = DESKTOP_TAURI_DIR / "target" / "release" / "luma.exe"
        if not exe_src.exists():
            raise FileNotFoundError(f"Expected EXE not found: {exe_src}")
        exe_out = RELEASES_DIR / f"Luma-v{version}-windows-portable.exe"
        setup_out = RELEASES_DIR / f"Luma-Setup-v{version}.exe"
        clean_stale_artifacts(RELEASES_DIR, ["*.exe", "*.exe.old"], keep_names={exe_out.name, setup_out.name})
        shutil.copy2(exe_src, exe_out)
        DESKTOP_RELEASE_DIR.mkdir(parents=True, exist_ok=True)
        clean_stale_artifacts(DESKTOP_RELEASE_DIR, ["*.exe", "*.exe.old"], keep_names={"Luma.exe"})
        try:
            shutil.copy2(exe_src, DESKTOP_RELEASE_DIR / "Luma.exe")
        except PermissionError:
            print("  [WARN] desktop/release/Luma.exe is currently open; skipped overwriting it.")
        built.append(exe_out)

        makensis = find_makensis()
        if makensis and DESKTOP_INSTALLER_NSI.exists():
            icon_path = DESKTOP_TAURI_DIR / "icons" / "icon.ico"
            run_step(
                "Building Windows Installer (NSIS)",
                [
                    str(makensis),
                    f"/DAPP_VERSION={version}",
                    f"/DEXE_PATH={exe_src}",
                    f"/DICON_PATH={icon_path}",
                    f"/DOUT_FILE={setup_out}",
                    str(DESKTOP_INSTALLER_NSI),
                ],
                ROOT,
                capture=capture,
            )
            if setup_out.exists():
                built.append(setup_out)
        else:
            print("  [WARN] NSIS (makensis) not found; skipped Windows installer build.")
        return built

    run_both = not args.skip_apk and not args.skip_exe
    if run_both:
        print("\n==> Running Android APK + Windows EXE builds in parallel...", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            fut_apk = pool.submit(build_android, True)
            fut_win = pool.submit(build_windows, True)
            artifacts.extend(fut_apk.result())
            artifacts.extend(fut_win.result())
    elif not args.skip_apk:
        artifacts.extend(build_android(False))
    elif not args.skip_exe:
        artifacts.extend(build_windows(False))

    total_elapsed = time.perf_counter() - t_total
    if artifacts:
        checksum_lines = []
        print(f"\n=== Luma v{version} Release Artifacts (total: {total_elapsed:.1f}s) ===")
        for art in artifacts:
            digest = sha256_file(art)
            size_mb = art.stat().st_size / (1024 * 1024)
            checksum_lines.append(f"{digest}  {art.name}")
            print(f"  {art.name:<30} {size_mb:6.2f} MB  sha256:{digest[:16]}...")
        (RELEASES_DIR / "SHA256SUMS.txt").write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")
        print(f"\nReady to upload to https://github.com/{github_repo}/releases/tag/v{version}")

    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"\n[ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
