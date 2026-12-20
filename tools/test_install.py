"""Smoke-test actual release ZIPs against disposable Steam library fixtures."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from package import DIST, INDEX, INSTALLERS, NAME, SLUG, SOURCE, payload


def require(value, message):
    if not value:
        raise AssertionError(message)


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content if isinstance(content, bytes) else content.encode("utf8"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def extract(folder):
    expected = payload()
    hashes = (DIST / "SHA256SUMS.txt").read_text("ascii").splitlines()
    for lite in [True, False]:
        name = SLUG + ("-lite" if lite else "") + ".zip"
        path = DIST / name
        require(f"{sha(path)}  {name}" in hashes, "Bad release checksum")
        members = {SLUG + "/" + f for f in expected}
        with zipfile.ZipFile(path) as z:
            if not lite:
                members.update(SLUG + "/" + f for f in (INDEX, *INSTALLERS))
                require(z.getinfo(SLUG + "/install.sh").external_attr >> 16 & 0o111, "No executable mode")
                require(b"\r" not in z.read(SLUG + "/install.sh"), "Shell line endings")
                require(b"\r\n" in z.read(SLUG + "/" + INSTALLERS[0]), "Batch line endings")
            require(set(z.namelist()) == members and len(z.infolist()) == len(members), "Archive layout")
            for key, digest in expected.items():
                require(hashlib.sha256(z.read(SLUG + "/" + key)).hexdigest() == digest, key)
            if not lite:
                z.extractall(folder)
    print(f"PASS  {len(expected)} game files identical in full and Lite archives")
    return expected


def check(root, use_shell):
    windows = os.name == "nt"
    source = root / "Extracted" / SLUG
    expected = extract(source.parent)
    meta = json.loads((source / "manifest.json").read_bytes())
    home = root / "Home"
    steam = home / ".var/app/com.valvesoftware.Steam/.local/share/Steam"
    library = root / "Library [2] & games"
    game = library / "steamapps/common/The Political Process"
    mods = game / "modFiles"
    target = mods / SLUG
    loader = game / "executive.js"
    page = game / "index.html"
    write(game / "ThePoliticalProcess.exe", "fixture")
    write(game / "package.JSON", '{"chromium-args": "--mixed-context"}')
    write(page, "load('executive.js')")
    game_files = (game / "ThePoliticalProcess.exe", page, game / "package.JSON")
    file_hashes = {f: sha(f) for f in game_files}
    options = dict(os.environ)
    options.pop("TPP_GAME_DIR", None)
    options["TPP_INSTALL_TERMINAL"] = "1"
    if use_shell:
        shell = "sh" if not windows else str(Path(os.environ["ProgramFiles"]) / "Git/bin/sh.exe")

        def path(p):
            s = p.resolve().as_posix()
            return "/" + s[0].lower() + s[2:] if windows else s
        options["HOME"] = path(home)
        options["XDG_DATA_HOME"] = path(home / "XDG")
        args = [shell, "install.sh"]
        detect = []
        flag = "--check"
        option = "--steam-root"
    else:
        def path(p):
            return str(p.resolve())
        args = [str(source / INSTALLERS[0])]
        detect = ["-SteamRoot", path(steam)]
        flag = "-CheckOnly"
        option = "-SteamRoot"
    # libraryfolders.vdf uses escaped backslashes on Windows.
    loc = path(library).replace("\\", "\\\\")
    write(steam / "steamapps/libraryfolders.vdf",
          '"libraryfolders"\n{\n  "1"\n  {\n    "path"  "' + loc + '"\n  }\n}\n')

    def run(*params, success=True, message="", extra=None):
        env = {**options, **(extra or {})}
        p = subprocess.run([*args, *params], cwd=source, stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=150, env=env)
        output = p.stdout.decode("utf8", errors="replace")
        require((p.returncode == 0) == success and message.lower() in output.lower(),
                f"Unexpected result {p.returncode} {params!r}\n{output}")
        return output

    def assert_payload():
        for file, digest in expected.items():
            require(sha(target / file) == digest, "Bad installed file: " + file)
        require(not (target / "unrelated.txt").exists(), "Unexpected file copied")
        for file, digest in file_hashes.items():
            require(sha(file) == digest, "Game file changed")

    def executive(ver):
        write(loader, 'const Executive = {version: {string: "b' + ver + '"}};\n')

    def backups():
        return list((mods / "TPP Backups").glob("*/" + SLUG))

    run(path(home), success=False, message="game" if use_shell else "No copy")
    run(path(game), success=False, message="executive.js")
    executive("0.1.1")
    run(path(game), success=False, message="too old")
    executive("0.1.2")
    write(page, "<title>The Political Process</title>")
    run(path(game), success=False, message="does not load")
    write(page, "load('executive.js')")
    file_hashes[loader] = sha(loader)
    run(flag, option, path(steam), message="No files changed")
    require(not mods.exists(), "Preflight modified the game folder")
    print("PASS  Wrong game, missing/old/inactive Executive, check-only with a second Steam library")
    write(source / "unrelated.txt", "do not install")
    output = run(*detect, message="Installed ")
    for phase in ["Checking download", "Copying", "Verifying installed files"] if not use_shell else ["checking", "Copying", "Verifying"]:
        require(phase in output, "Missing installer feedback for " + phase)
    if not use_shell:
        require("100%" in output and "Press Enter to close" not in output, "Unattended progress")
        launched = subprocess.run(args, cwd=source, input=b"\r\n", stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  env={**options, "TPP_GAME_DIR": path(game)}, timeout=120)
        require(launched.returncode == 0 and b"Press Enter to close" in launched.stdout and b"up to date" in launched.stdout,
                "Double-click mode has no visible completion prompt")
        print("PASS  Windows double-click mode prompts only after completing the check")
    assert_payload()
    if SLUG == "decision-desk":
        require(sha(target / "config.json") == sha(source / "config.example.json"), "Wrong defaults")
    print("PASS  Fresh install through " + ("sh" if use_shell else "BAT and Windows PowerShell"))
    run(path(mods), message="up to date")
    require(not backups(), "No-op made a backup")
    print("PASS  Reinstall is idempotent and modFiles is accepted")
    other = mods / "Different mod/main.js"
    write(other, "other mod")
    custom = "portraits/custom/reference-2026/Local framing.json"
    config = b'{\r\n    "realisticCalls": false,\r\n    "myOption": "unchanged"\r\n}\r\n'
    write(target / "config.json", config)
    if SLUG == "big-board":
        write(target / custom, b"preserve user files")
        write(target / "portraits/custom/Photo.png", b"custom photo")
    write(target / "main.js", b"old version")
    write(target / "obsolete.js", b"old script")
    before = (source / "main.js").read_bytes()
    write(source / "main.js", b"damaged")
    run(path(game), success=False, message="damaged")
    require((target / "main.js").read_bytes() == b"old version" and not backups(), "Damaged upgrade touched old files")
    write(source / "main.js", before)
    true_index = (source / INDEX).read_bytes()
    write(source / INDEX, true_index + b"0" * 64 + b"  ../escape\n")
    run(path(game), success=False, message="Invalid")
    write(source / INDEX, true_index)
    print("PASS  Incomplete or unsafe package leaves the installation intact")
    original = (target / "manifest.json").read_bytes()
    write(target / "manifest.json", '{"id":"another-mod"}')
    run(path(game), success=False, message="Unexpected folder")
    write(target / "manifest.json", original)
    copy = mods / "Renamed Copy/manifest.json"
    write(copy, original)
    run(path(game), success=False, message="Another copy")
    write(copy, '{"id":"another-mod"}')
    if not windows:
        link = target / "linked-user-data"
        link.symlink_to(home, target_is_directory=True)
        run(path(game), success=False, message="link")
        link.unlink()
    run(path(game), message="Previous version")
    assert_payload()
    require((target / "config.json").read_bytes() == config, "Lost or modified config")
    if SLUG == "big-board":
        require((target / custom).read_bytes() == b"preserve user files", "Lost nested custom file")
        require((target / "portraits/custom/Photo.png").read_bytes() == b"custom photo", "Lost photo")
    saved = backups()
    require(len(saved) == 1 and (saved[0] / "main.js").read_bytes() == b"old version", "Missing backup")
    require((saved[0] / "config.json").read_bytes() == config, "Damaged backup")
    require((saved[0] / "obsolete.js").is_file() and not (target / "obsolete.js").exists(), "Stale file")
    require(other.read_text() == "other mod", "Other mod changed")
    require(json.loads((target / "manifest.json").read_bytes())["id"] == meta["id"], "Wrong mod")
    require(not (mods / "TPP Backups/manifest.json").exists(), "A backup would be loaded by Executive")
    print("PASS  Duplicate and unrelated mod protection, verified upgrade, retained user files and rollback copy")
    # A second library must require an explicit choice, never a guess.
    write(steam / "steamapps/common/The Political Process/ThePoliticalProcess.exe", "another copy")
    run(flag, option, path(steam), success=False, message="game folder")
    if use_shell and not windows:
        fake = home / "bin"
        output = root / "notice.txt"
        write(fake / "kdialog", '#!/bin/sh\nprintf "%s\\n" "$@" > "$TEST_NOTICE"\n')
        (fake / "kdialog").chmod(0o755)
        run(extra={"TPP_INSTALL_TERMINAL": "", "TPP_GAME_DIR": path(game), "DISPLAY": ":42",
                   "PATH": path(fake) + ":" + os.environ["PATH"], "TEST_NOTICE": path(output)})
        require("up to date" in output.read_text(), "No desktop status")
    print("PASS  Multiple installations never choose silently")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", action="store_true", help="Test install.sh using Git for Windows")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="tpp-test-") as tmp:
        lab = Path(tmp).resolve()
        require(lab.parent == Path(tempfile.gettempdir()).resolve() and lab.name.startswith("tpp-test-"), "Unexpected test path")
        check(lab, args.shell or os.name != "nt")
