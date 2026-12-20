"""Create both player downloads from a clean checkout with the Python standard library."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SLUG = "decision-desk"
NAME = "Decision Desk"
SOURCE = ROOT / SLUG
DIST = ROOT / "dist"
INDEX = "payload.sha256"
INSTALLERS = ("Install " + NAME + ".bat", "install.ps1", "install.sh")
ROOTS = {"manifest.json", "main.js", "README.md", "config.example.json",
         "src/ui/rating-map.json", "src/ui/US-Atlas-license.txt"}
# Only shipped files are eligible, even when the copied folder has local settings.
ALLOWED = re.compile(r"src/(?:[^/]+/)*[^/]+\.js|styles/[^/]+\.css")
SAFE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_][A-Za-z0-9_.-]*)*")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def payload():
    if SOURCE.is_symlink():
        raise ValueError("Expected a real mod directory")
    result = {}
    seen = set()
    for path in sorted(SOURCE.rglob("*"), key=lambda p: p.as_posix()):
        if path.is_symlink():
            raise ValueError(f"Unexpected symlink {path}")
        if not path.is_file():
            continue
        rel = path.relative_to(SOURCE).as_posix()
        if rel in INSTALLERS or rel == INDEX:
            continue
        if rel not in ROOTS and not ALLOWED.fullmatch(rel):
            raise ValueError(f"Untracked or personal file in the mod folder: {rel}")
        if rel.lower() in seen or not SAFE.fullmatch(rel) or rel.endswith("."):
            raise ValueError(f"Ambiguous path: {rel}")
        seen.add(rel.lower())
        if rel.endswith(".json"):
            json.loads(path.read_bytes())
        result[rel] = digest(path.read_bytes())
    if not ROOTS.issubset(result) or len(result) < 10:
        raise ValueError("Incomplete mod")
    meta = json.loads((SOURCE / "manifest.json").read_bytes())
    version = meta["version"]
    if meta["id"] != "decision-desk" or version["string"] != "v{major}.{minor}.{revision}".format(**version):
        raise ValueError("Check the mod ID and version in manifest.json")
    if meta["required_loader_version"] != {"major": 0, "minor": 1, "revision": 2}:
        raise ValueError("Update the installer and docs before changing the Executive requirement")
    return result


def archive(files, lite):
    output = DIST / (SLUG + ("-lite" if lite else "") + ".zip")
    # Source control may store BAT as LF. The Windows launcher in the ZIP always uses CRLF.
    names = sorted(list(files) + ([] if lite else [INDEX, *INSTALLERS]))
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
        for name in names:
            body = (SOURCE / name).read_bytes()
            if name.endswith(".bat"):
                body = body.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
            if name.endswith(".sh") and b"\r" in body:
                raise ValueError("install.sh must use LF")
            if name in files and digest(body) != files[name]:
                raise ValueError(f"File changed while packaging: {name}")
            entry = zipfile.ZipInfo(f"{SLUG}/{name}", (2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if name == "install.sh" else 0o100644) << 16
            bundle.writestr(entry, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(output) as bundle:
        if bundle.namelist() != [f"{SLUG}/{name}" for name in names]:
            raise ValueError("Unexpected archive layout")
        if bundle.testzip() is not None:
            raise ValueError("ZIP verification failed")
    print(f"{output.name}: {len(names)} files, {output.stat().st_size:,} bytes")
    return f"{digest(output.read_bytes())}  {output.name}\n"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--refresh", action="store_true", help="Review changes and regenerate the tracked file index")
    options = cli.parse_args()
    files = payload()
    index = SOURCE / INDEX
    content = "".join(f"{sha}  {path}\n" for path, sha in files.items()).encode("ascii")
    if options.refresh:
        index.write_bytes(content)
    elif not index.exists() or index.read_bytes() != content:
        raise SystemExit("Stale payload.sha256. Review the diff, then run python tools/package.py --refresh.")
    DIST.mkdir(exist_ok=True)
    digests = archive(files, False) + archive(files, True)
    (DIST / "SHA256SUMS.txt").write_bytes(digests.encode("ascii"))
    print(digests, end="")


if __name__ == "__main__":
    main()
