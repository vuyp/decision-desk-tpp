#!/bin/sh
# Extract the archive, then run: sh install.sh [--check] ["/path/to/The Political Process"]
set -eu

name='Decision Desk'
slug='decision-desk'
mod_id='decision-desk'
game_name='The Political Process'
loader_help='Install Executive b0.1.2 for TPP v0.40x or newer. See https://github.com/Xoraurea/tpp-executive/releases'
src=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd -P)
say() { printf '%s\n' "$*"; }
fail() { printf '\n%s\n' "$*" >&2; exit 1; }
usage() { say "Usage: sh install.sh [--check] [--steam-root PATH] [\"/path/to/$game_name\"]"; }
# File managers can run scripts without an attached terminal. Show the same
# result in the desktop's own dialog if available. A terminal needs no GUI.
desktop_launch() {
    if command -v kdialog >/dev/null 2>&1; then
        ui=kdialog
    elif command -v zenity >/dev/null 2>&1; then
        ui=zenity
    else
        return 0
    fi
    export TPP_INSTALL_TERMINAL=1
    status=0
    report=$(sh "$src/install.sh" 2>&1) || status=$?
    case "$report" in
        *'No matching Steam installation'*|*'Multiple game folders'*)
            prompt="Select The Political Process in steamapps/common"
            if [ "$ui" = kdialog ]; then
                chosen=$(kdialog --title "$prompt" --getexistingdirectory "$HOME") || exit 1
            else
                chosen=$(zenity --file-selection --directory --title="$prompt") || exit 1
            fi
            [ -n "$chosen" ] || exit 1
            status=0
            report=$(sh "$src/install.sh" "$chosen" 2>&1) || status=$?
            ;;
    esac
    if [ "$ui" = kdialog ]; then
        kind=--msgbox
        if [ "$status" -ne 0 ]; then kind=--error; fi
        kdialog --title "Install $name" "$kind" "$report" || :
    else
        kind=--info
        if [ "$status" -ne 0 ]; then kind=--error; fi
        zenity "$kind" --no-markup --title="Install $name" --text="$report" || :
    fi
    exit "$status"
}
if [ "$#" = 0 ] && [ ! -t 1 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] &&
    [ -z "${TPP_INSTALL_TERMINAL:-}" ]; then
    desktop_launch
fi

check=0
steam_root=''
explicit=${TPP_GAME_DIR:-}
while [ "$#" -gt 0 ]; do
    case "$1" in
        -h|--help) usage; exit 0 ;;
        --check) check=1 ;;
        --steam-root) shift; [ "$#" -gt 0 ] || fail 'Missing Steam root.'; steam_root=$1 ;;
        -*) usage; exit 1 ;;
        *) explicit=$1; shift; [ "$#" = 0 ] || fail 'Quote the full game folder path.'; break ;;
    esac
    shift
done

# Return canonical paths so Steam's own aliases don't count as multiple games.
game_at() (
    folder=$1
    case "$folder" in
        */ThePoliticalProcess.exe|*/modFiles|*/modFiles/) folder=$(dirname -- "$folder") ;;
    esac
    [ -d "$folder" ] || exit 1
    CDPATH='' cd -P -- "$folder" 2>/dev/null || exit 1
    [ -f ThePoliticalProcess.exe ] || { [ -f index.html ] && [ -d binFiles ]; } || exit 1
    pwd -P
)
steam_locations() {
    if [ -n "$steam_root" ]; then printf '%s\n' "$steam_root"; return; fi
    [ -n "${HOME:-}" ] || return 0
    printf '%s\n' \
        "${XDG_DATA_HOME:-$HOME/.local/share}/Steam" "$HOME/.local/share/Steam" \
        "$HOME/.steam/steam" "$HOME/.steam/root" "$HOME/.steam/debian-installation" \
        "$HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam" \
        "$HOME/.var/app/com.valvesoftware.Steam/data/Steam" \
        "$HOME/.var/app/com.valvesoftware.Steam/.steam/steam" \
        "$HOME/snap/steam/common/.local/share/Steam" "$HOME/snap/steam/common/.steam/steam"
}
libraries() {
    steam_locations | while IFS= read -r base; do
        [ -d "$base" ] || continue
        printf '%s\n' "$base"
        for index in "$base/steamapps/libraryfolders.vdf" "$base/config/libraryfolders.vdf"; do
            [ -r "$index" ] || continue
            awk -F '"' '$2 == "path" || $2 ~ /^[0-9]+$/ { if ($4 ~ /^\//) print $4 }' "$index"
        done
    done
}
steam_games() {
    libraries | awk '!seen[$0]++' | while IFS= read -r lib; do
        app="$lib/steamapps/appmanifest_1184770.acf"
        if [ -f "$app" ]; then
            under=$(awk -F '"' '$2=="installdir" {print $4; exit}' "$app")
            case "$under" in ''|.|..|*/*) ;; *) game_at "$lib/steamapps/common/$under" || : ;; esac
        fi
        game_at "$lib/steamapps/common/$game_name" || :
    done | awk '!seen[$0]++'
}
choose_game() {
    if [ -n "$explicit" ]; then
        game_at "$explicit" || fail "No game in '$explicit'. Use Steam > Manage > Browse local files."
        return
    fi
    parent=$(dirname -- "$src")
    if [ "$(basename -- "$parent")" = modFiles ] && game_at "$parent"; then return; fi
    paths=$(steam_games)
    case "$paths" in
        '') say 'No matching Steam installation found.' >&2 ;;
        *'
'*) say "Multiple game folders found:" >&2; printf '  %s\n' "$paths" >&2 ;;
        *) printf '%s\n' "$paths"; return ;;
    esac
    if [ "$check" -eq 1 ] || [ ! -t 0 ]; then
        fail "Supply the game folder: sh install.sh \"/path/to/$game_name\""
    fi
    printf 'Steam > Manage > Browse local files. Paste the game folder here: ' >&2
    IFS= read -r answer || fail 'No path entered.'
    game_at "$answer" || fail 'That folder does not contain The Political Process.'
}
manifest_id() {
    sed -n 's/^[[:space:]{]*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1/manifest.json" | head -n 1
}
assert_payload() {
    awk '
        length($1)!=64 || $1 !~ /^[0-9a-f]+$/ || NF!=2 || $0 != $1 "  " $2 {exit 1}
        $2 ~ /[^A-Za-z0-9_./-]/ || $2 ~ /(^|\/)[.-]|\/\/|\/$|\.(\/|$)/ {exit 1}
        $2=="config.json" || seen[tolower($2)]++ {exit 1}
        END {if (NR<10 || !seen["manifest.json"] || !seen["main.js"]) exit 1}
    ' "$src/payload.sha256" || fail 'Invalid file list. Extract a fresh download.'
}
verify_payload() (
    CDPATH='' cd -P -- "$1" || exit 1
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum -c "$src/payload.sha256" >/dev/null
    else
        shasum -a 256 -c "$src/payload.sha256" >/dev/null
    fi
)
check_loader() {
    [ -f "$game/executive.js" ] || fail "Missing executive.js. $loader_help"
    version=$(sed -n "s/.*string[[:space:]]*:[[:space:]]*['\"]b\\{0,1\\}\\([0-9][0-9.]*\\).*/\\1/p" "$game/executive.js" | head -n 1)
    case "$version" in
        0.0.*|0.1.0|0.1.1) fail "Executive $version is too old. $loader_help" ;;
        '') say 'Check the main menu for Executive b0.1.2 or newer.' ;;
        *) say "Executive b$version" ;;
    esac
    if [ -f "$game/index.html" ] && ! grep -qi 'executive\.js' "$game/index.html"; then
        fail "The game index.html does not load Executive. $loader_help"
    fi
    for package in "$game/package.JSON" "$game/package.json"; do
        if [ -f "$package" ] && ! grep -q 'mixed-context' "$package"; then
            say 'Check the Executive setup for package.json and --mixed-context before playing.'
        fi
    done
}
next_steps() {
    if [ "$slug" = big-board ]; then
        if [ ! -f "$mods/decision-desk/main.js" ]; then
            say 'Optional: install Decision Desk for live House county returns and the full reporting feed.'
        fi
        say 'Restart the game. Press B on election night, or Shift+B at the main menu.'
    else
        say 'Restart the game. Watch an election night or open Shifts on the Elections page.'
    fi
    if [ ! -d "$mods/better-maps/data/counties" ]; then
        say 'District maps need county map data. Recommended: Better Election Maps (NBC News Edition).'
    fi
}

say "$name | $game_name"
[ -f "$src/manifest.json" ] && [ -f "$src/payload.sha256" ] && [ -f "$src/main.js" ] ||
    fail "Unzip the whole download and run install.sh inside '$slug'."
[ "$(manifest_id "$src")" = "$mod_id" ] || fail 'Unexpected mod manifest.'
release=$(sed -n 's/.*"string"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$src/manifest.json" | head -n 1)
[ -n "$release" ] || fail 'Missing mod version.'
game=$(choose_game) || exit 1
mods="$game/modFiles"
target="$mods/$slug"
say "Game folder: $game"
check_loader
[ ! -L "$mods" ] && [ ! -L "$target" ] || fail 'Check the link at modFiles or the mod folder before updating.'
if [ "$src" = "$target" ]; then
    say "$name $release is already in modFiles."
    next_steps
    exit 0
fi
case "$src/" in "$target/"*) fail 'Extract the download outside modFiles.' ;; esac
case "$target/" in "$src/"*) fail 'Extract the download outside the game folder.' ;; esac
update=0
if [ -e "$target" ]; then
    [ -f "$target/manifest.json" ] && [ "$(manifest_id "$target")" = "$mod_id" ] ||
        fail "Unexpected folder at '$target'. Move it outside modFiles first."
    linked=$(find "$target" -type l -print -quit) || fail 'Cannot read your existing mod folder.'
    [ -z "$linked" ] || fail "Check '$linked' before updating. It is a symbolic link."
    update=1
fi
for entry in "$mods"/*; do
    [ "$entry" != "$target" ] && [ -f "$entry/manifest.json" ] || continue
    if [ "$(manifest_id "$entry")" = "$mod_id" ]; then
        fail "Another copy was found at '$entry'. Move it outside modFiles or rename it to '$slug' first."
    fi
done
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
    fail 'Install coreutils or use the Lite archive for a manual installation.'
fi
entries=$(wc -l < "$src/payload.sha256" | tr -d '[:space:]')
say "$name $release - checking $entries files automatically..."
assert_payload
verify_payload "$src" || fail 'Missing or damaged files. Extract a fresh download.'
if [ "$check" -eq 1 ]; then say "Ready to install in $target. No files changed."; exit 0; fi
if [ "$update" -eq 1 ]; then say "Checking existing installation..."; fi
if [ "$update" -eq 1 ] && verify_payload "$target" 2>/dev/null &&
    { [ "$slug" != decision-desk ] || [ -f "$target/config.json" ]; }; then
    say "$name $release is already up to date."
    next_steps
    exit 0
fi

# A private directory on the same filesystem allows a rename after verification.
# The loader scans only direct children of modFiles. Backups are nested.
mkdir -p -- "$mods" || fail 'Cannot write to modFiles. Check Steam library permissions.'
base=$mods
if [ "$update" -eq 1 ]; then
    base="$mods/TPP Backups"
    [ ! -L "$base" ] || fail 'TPP Backups is a symbolic link.'
    mkdir -p -- "$base" || fail 'Cannot make the backup folder.'
fi
work=$(mktemp -d "$base/$slug-$(date -u +%Y%m%d-%H%M%S)-XXXXXXXX") || fail 'Cannot make a staging folder.'
next="$work/new"
backup="$work/$slug"
cleanup() {
    status=$?
    trap - EXIT HUP INT TERM
    if [ -d "$backup" ] && [ ! -e "$target" ]; then
        mv -- "$backup" "$target" || say "Restore '$backup' to '$target'." >&2
    fi
    # Only our private staging files can be removed here. Never delete a backup.
    [ ! -e "$work/files" ] || rm -f -- "$work/files"
    if [ -d "$next" ]; then
        case "$next" in "$base/$slug-"????????-??????-????????/new) rm -rf -- "$next" ;; esac
    fi
    rmdir -- "$work" 2>/dev/null || :
    exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkdir -- "$next"
if [ -f "$target/config.json" ]; then
    cp -p -- "$target/config.json" "$next/config.json"
    say 'Kept your config.json.'
elif [ -f "$src/config.example.json" ]; then
    cp -- "$src/config.example.json" "$next/config.json"
fi
if [ "$slug" = big-board ] && [ -d "$target/portraits/custom" ]; then
    mkdir -p -- "$next/portraits"
    cp -R -- "$target/portraits/custom" "$next/portraits/"
    say 'Kept your custom portraits and framing files.'
fi
# Only indexed release files enter the game, even if the ZIP was opened in a clone.
say "Copying $entries files..."
cut -c 67- "$src/payload.sha256" > "$work/files"
(cd "$src" && tar -cf - -T "$work/files") | (cd "$next" && tar -xf -) || fail 'Could not stage all files.'
linked=$(find "$next" -type l -print -quit) || fail 'Cannot read staged files.'
[ -z "$linked" ] || fail 'A link was present in the package. Extract a fresh release.'
say "Verifying $entries copied files..."
verify_payload "$next" || fail 'Staged copy failed verification. The current mod is unchanged.'
if [ "$update" -eq 1 ]; then
    mv -- "$target" "$backup" || fail 'Close the game and check write access to modFiles.'
fi
[ ! -e "$target" ] && mv -- "$next" "$target" || fail "Could not move the new folder into '$target'."
say "Installed $name $release in $target"
if [ "$update" -eq 1 ]; then say "Previous version: $backup"; fi
next_steps
