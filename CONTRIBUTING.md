# Building Decision Desk

The installable mod lives in [decision-desk/](./decision-desk/). Work on a checkout outside the game folder. Keep your own config, save files and photos out of the repository.

## Check a checkout

Use Python 3.10+ and Node.js 22+ from the repository root. Players need neither.

```sh
node tools/check.cjs
python tools/package.py
python tools/test_install.py
```

The ZIP builder checks the file list and writes the full ZIP, Lite ZIP and `SHA256SUMS.txt` under `dist/`. The installer test makes a temporary Steam library and runs the actual launcher for the current platform. It checks path detection, updates, preserved files, duplicate mods and invalid packages. The game is never launched. The **Check downloads** workflow runs the same checks on Windows and Linux when requested from Actions.

After changing mod files, review them and run `python tools/package.py --refresh` to update `decision-desk/payload.sha256`. Commit that index with the change. It covers the files installed into the game. The release checksums cover the complete ZIPs, including the launchers.

For a read-only check against a real installation run `"Install Decision Desk.bat" -CheckOnly` in Windows Command Prompt or `sh install.sh --check` in a Linux terminal from the extracted folder.

## Configuration

`decision-desk/config.example.json` matches the built-in defaults in `src/settings.js`. Change them together. Never commit a player's `config.json`. Check the version in both `main.js` and `manifest.json` when tagging a new release.

## Better Maps compatibility

Keep **Better Maps (NBC) v0.5.0 with Baconator** working in every release. Test a regular count, a special and a combined ballot on this setup before checking newer versions. The v0.6.0 integration must leave v0.5.0's code, election rules and saved preferences alone. Keep the shared coverage settings in sync across Big Board and Decision Desk.

## Publishing a release

Use the version string in `manifest.json` for the tag. Attach the ZIPs and checksum file from `dist/`. Keep the filenames stable so the links on the project page continue to work. The full and Lite downloads must contain the same mod files.
