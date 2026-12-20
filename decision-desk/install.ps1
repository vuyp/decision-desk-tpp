# Windows PowerShell 5.1 and PowerShell 7. All paths are local and literal.
[CmdletBinding()]
param(
    [Parameter(Position=0)][string]$GamePath = $env:TPP_GAME_DIR,
    [string]$SteamRoot = '',
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$slug = 'decision-desk'
$modId = 'decision-desk'
$name = 'Decision Desk'
$source = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$gameName = 'The Political Process'
$loaderHelp = 'Install Executive b0.1.2 (the build for TPP v0.40x) or newer first. See https://github.com/Xoraurea/tpp-executive/releases'

function Get-GameRoot([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { return }
    $Path = $Path.Trim().Trim('"').TrimEnd('\','/')
    if ([IO.File]::Exists($Path) -and [IO.Path]::GetFileName($Path) -ieq 'ThePoliticalProcess.exe') {
        $Path = [IO.Path]::GetDirectoryName($Path)
    }
    if ([IO.Path]::GetFileName($Path) -ieq 'modFiles') { $Path = [IO.Path]::GetDirectoryName($Path) }
    if (![IO.Directory]::Exists($Path)) { return }
    if ([IO.File]::Exists("$Path\ThePoliticalProcess.exe") -or
       ([IO.File]::Exists("$Path\index.html") -and [IO.Directory]::Exists("$Path\binFiles"))) {
        return [IO.Path]::GetFullPath((Get-Item -LiteralPath $Path -Force).FullName).TrimEnd('\')
    }
}

function Get-SteamRoots {
    if ($SteamRoot) { $SteamRoot; return }
    foreach ($key in 'HKCU:\Software\Valve\Steam','HKLM:\SOFTWARE\WOW6432Node\Valve\Steam','HKLM:\SOFTWARE\Valve\Steam') {
        $item = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
        if ($item.SteamPath) { $item.SteamPath.Replace('/','\') }
        if ($item.InstallPath) { $item.InstallPath.Replace('/','\') }
    }
    foreach ($base in ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')), $env:ProgramFiles) {
        if ($base) { "$base\Steam" }
    }
}

function Get-TppLibraries {
    foreach ($steam in (Get-SteamRoots | Sort-Object -Unique)) {
        if (![IO.Directory]::Exists($steam)) { continue }
        $steam
        foreach ($vdf in "$steam\steamapps\libraryfolders.vdf","$steam\config\libraryfolders.vdf") {
            if (![IO.File]::Exists($vdf)) { continue }
            foreach ($line in [IO.File]::ReadAllLines($vdf)) {
                if ($line -match '^\s*"(?:path|\d+)"\s+"([^"]+)"') {
                    $Matches[1].Replace('\\','\').Replace('/','\')
                }
            }
        }
    }
}

function Find-TppRoot {
    if ($GamePath) {
        $choice = Get-GameRoot $GamePath
        if (!$choice) { throw "No copy of $gameName at '$GamePath'. Use Steam > Manage > Browse local files." }
        return $choice
    }
    $parent = [IO.Directory]::GetParent($source)
    if ($parent -and $parent.Name -eq 'modFiles') {
        $near = Get-GameRoot $parent.FullName
        if ($near) { return $near }
    }
    $found = @(
        foreach ($lib in (Get-TppLibraries | Sort-Object -Unique)) {
            $app = "$lib\steamapps\appmanifest_1184770.acf"
            if ([IO.File]::Exists($app) -and [IO.File]::ReadAllText($app) -match '"installdir"\s+"([^\\/"]+)"') {
                Get-GameRoot "$lib\steamapps\common\$($Matches[1])"
            }
            Get-GameRoot "$lib\steamapps\common\$gameName"
        }
    ) | Sort-Object -Unique
    $options = @($found | Where-Object { $_ })
    if ($options.Count -eq 1) { return $options[0] }
    if ($options.Count -gt 1) {
        Write-Host 'More than one game folder found.'
        for ($i = 0; $i -lt $options.Count; $i++) { Write-Host "  $($i+1). $($options[$i])" }
    } else { Write-Host 'Steam did not report a matching game folder.' }
    if ($CheckOnly -or [Console]::IsInputRedirected) { throw 'Supply -GamePath "path to The Political Process".' }
    Write-Host 'Steam > The Political Process > Manage > Browse local files'
    $answer = Read-Host 'Paste that folder path or enter its number above'
    if ($answer -match '^\d+$' -and [int]$answer -ge 1 -and [int]$answer -le $options.Count) {
        return $options[[int]$answer - 1]
    }
    $choice = Get-GameRoot $answer
    if (!$choice) { throw 'That folder does not contain The Political Process.' }
    return $choice
}

function Assert-Executive([string]$Game) {
    $path = "$Game\executive.js"
    if (![IO.File]::Exists($path)) { throw "Missing executive.js. $loaderHelp" }
    $code = [IO.File]::ReadAllText($path)
    if ($code -match 'string\s*:\s*["'']b?(\d+\.\d+\.\d+)') {
        if ([version]$Matches[1] -lt [version]'0.1.2') { throw "Executive $($Matches[1]) is too old. $loaderHelp" }
        Write-Host "Executive b$($Matches[1])"
    } else { Write-Warning 'Could not confirm the Executive version. Check for b0.1.2 or newer on the main menu.' }
    if ([IO.File]::Exists("$Game\index.html") -and [IO.File]::ReadAllText("$Game\index.html") -notmatch 'executive\.js') {
        throw "The game index.html does not load Executive. $loaderHelp"
    }
    if ([IO.File]::Exists("$Game\package.json") -and [IO.File]::ReadAllText("$Game\package.json") -notmatch 'mixed-context') {
        Write-Warning 'Check the Executive setup for package.json and --mixed-context before playing.'
    }
}

function Assert-Regular([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Link or junction found at '$Path'. Check it before updating." }
}

function Read-ModId([string]$Folder) {
    try { return ([IO.File]::ReadAllText("$Folder\manifest.json") | ConvertFrom-Json).id }
    catch { return '' }
}

function Get-FileDigest([string]$File) {
    $stream = [IO.File]::OpenRead($File)
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
    finally { $stream.Dispose() }
}

function Get-Payload {
    $list = "$source\payload.sha256"
    if (![IO.File]::Exists($list) -or ![IO.File]::Exists("$source\manifest.json")) {
        throw "Unzip the whole download before running the installer inside '$slug'."
    }
    $files = @{}
    foreach ($line in [IO.File]::ReadAllLines($list)) {
        if ($line -cnotmatch '^([a-f0-9]{64})  ([a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*)$') {
            throw 'Invalid file list. Extract a fresh release.'
        }
        $file = $Matches[2].Replace('/','\')
        $hash = $Matches[1]
        if ($files.ContainsKey($file) -or $file -eq 'config.json' -or $file -match '\.(\\|$)') { throw "Invalid entry '$file'." }
        $files[$file] = $hash
    }
    if (!$files['manifest.json'] -or !$files['main.js'] -or $files.Count -lt 10) { throw 'Incomplete file list.' }
    return $files
}

# Emit progress even in ordinary cmd.exe. QuickEdit and redirected output
# can hide Write-Progress, so use the same counts as the installer log.
function Write-CopyStatus([string]$Phase, [int]$Number, [int]$Count) {
    $percent = [int][Math]::Floor(100 * $Number / $Count)
    $line = '  {0,-28} {1,3}%   {2,4} / {3} files' -f $Phase,$percent,$Number,$Count
    if ([Console]::IsOutputRedirected -or $Number -eq $Count) {
        Write-Host ("`r" + $line)
    } else {
        Write-Host ("`r" + $line) -NoNewline
    }
}
function Test-Payload([string]$Folder, [string]$Phase, [switch]$Required) {
    $checked = 0
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Write-CopyStatus $Phase 0 $files.Count
    foreach ($relative in $fileNames) {
        $path = [IO.Path]::Combine($Folder, $relative)
        if (![IO.File]::Exists($path) -or (Get-FileDigest $path) -ne $files[$relative]) {
            Write-Host ''
            if ($Required) { throw "Missing or damaged file '$relative'. Extract a fresh download." }
            return $false
        }
        $checked++
        if ($checked -eq $files.Count -or ($checked % $interval) -eq 0 -or $watch.ElapsedMilliseconds -ge 850) {
            Write-CopyStatus $Phase $checked $files.Count
            $watch.Restart()
        }
    }
    return $true
}

function Copy-PreservedFiles {
    $config = "$target\config.json"
    if ([IO.File]::Exists($config)) {
        [IO.File]::Copy($config, "$next\config.json")
        Write-Host 'Kept your config.json.'
    } elseif ([IO.File]::Exists("$next\config.example.json")) {
        [IO.File]::Copy("$next\config.example.json", "$next\config.json")
    }
    if ($slug -eq 'big-board' -and [IO.Directory]::Exists("$target\portraits\custom")) {
        foreach ($item in Get-ChildItem -LiteralPath "$target\portraits\custom" -Recurse -Force -File) {
            $relative = $item.FullName.Substring($target.Length + 1)
            if ($files.ContainsKey($relative)) { continue }
            $dest = Join-Path $next $relative
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
            [IO.File]::Copy($item.FullName, $dest)
        }
        Write-Host 'Kept your custom portraits and framing files.'
    }
}

function Show-NextSteps {
    if ($slug -eq 'big-board') {
        if (![IO.File]::Exists("$mods\decision-desk\main.js")) {
            Write-Host 'Optional: install Decision Desk for live House county returns and the full reporting feed.'
        }
        Write-Host 'Restart the game. Press B on election night, or Shift+B at the main menu.'
    } else {
        Write-Host 'Restart the game. Watch an election night or open Shifts on the Elections page.'
    }
    if (![IO.Directory]::Exists("$mods\better-maps\data\counties")) {
        Write-Host 'District maps need county map data. Recommended: Better Election Maps (NBC News Edition).'
    }
}

$sha = [Security.Cryptography.SHA256]::Create()
$work = $null
$installed = $false
try {
    Write-Host ""
    Write-Host "$name | $gameName"
    $files = Get-Payload
    $manifest = [IO.File]::ReadAllText("$source\manifest.json") | ConvertFrom-Json
    if ($manifest.id -cne $modId -or !$manifest.version.string) { throw 'Unexpected mod manifest.' }
    $version = $manifest.version.string
    $game = Find-TppRoot
    $mods = Join-Path $game 'modFiles'
    $target = Join-Path $mods $slug
    Write-Host "Game folder: $game"
    Assert-Executive $game
    Assert-Regular $mods
    Assert-Regular $target
    if ($target -ieq $source) {
        Write-Host "$name $version is already in modFiles."
        Show-NextSteps
        exit 0
    }
    if ($source.StartsWith($target+'\',[StringComparison]::OrdinalIgnoreCase) -or
        $target.StartsWith($source+'\',[StringComparison]::OrdinalIgnoreCase)) {
        throw 'The download overlaps the game folder. Extract it to Downloads first.'
    }
    $update = [IO.Directory]::Exists($target)
    if ([IO.File]::Exists($target)) { throw "The destination is a file: $target" }
    if ($update) {
        if ((Read-ModId $target) -cne $modId) { throw "Unexpected folder at '$target'. Move it outside modFiles first." }
        foreach ($item in Get-ChildItem -LiteralPath $target -Recurse -Force) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Check link or junction '$($item.FullName)' before updating." }
        }
    }
    if ([IO.Directory]::Exists($mods)) {
        foreach ($dir in Get-ChildItem -LiteralPath $mods -Directory -Force) {
            if ($dir.Name -ne $slug -and (Read-ModId $dir.FullName) -ceq $modId) {
                throw "Another copy was found at '$($dir.FullName)'. Move it outside modFiles or rename it to '$slug' before installing."
            }
        }
    }
    $fileNames = @($files.Keys | Sort-Object)
    $interval = [Math]::Max(1, [int][Math]::Ceiling($files.Count / 10))
    Write-Host "$name $version - working automatically."
    if (![Console]::IsOutputRedirected) {
        Write-Host 'No input needed. If the console is in Select mode, press Esc to resume.'
    }
    [void](Test-Payload $source 'Checking download' -Required)
    if ($CheckOnly) { Write-Host "Ready to install in $target. No files changed."; exit 0 }
    if ($update -and (Test-Payload $target 'Checking existing install') -and ($slug -ne 'decision-desk' -or [IO.File]::Exists("$target\config.json"))) {
        Write-Host "$name $version is already up to date."
        Show-NextSteps
        exit 0
    }

    # Executive only loads direct children of modFiles. The new and old
    # copies stay one level deeper until the swap has finished.
    [void][IO.Directory]::CreateDirectory($mods)
    $base = $mods
    if ($update) {
        $base = Join-Path $mods 'TPP Backups'
        Assert-Regular $base
        [void][IO.Directory]::CreateDirectory($base)
    }
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss')
    $token = [guid]::NewGuid().ToString('N').Substring(0,10)
    $work = Join-Path $base "$slug-$stamp-$token"
    if (Test-Path -LiteralPath $work) { throw 'The temporary folder is in use. Please retry.' }
    $next = Join-Path $work 'new'
    $backup = Join-Path $work $slug
    [void][IO.Directory]::CreateDirectory($next)
    $copied = 0
    $timer = [Diagnostics.Stopwatch]::StartNew()
    Write-CopyStatus 'Copying' 0 $files.Count
    foreach ($relative in $fileNames) {
        $dst = [IO.Path]::Combine($next, $relative)
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dst))
        [IO.File]::Copy([IO.Path]::Combine($source, $relative), $dst)
        $copied++
        if ($copied -eq $files.Count -or ($copied % $interval) -eq 0 -or $timer.ElapsedMilliseconds -ge 850) {
            Write-CopyStatus 'Copying' $copied $files.Count
            $timer.Restart()
        }
    }
    Copy-PreservedFiles
    [void](Test-Payload $next 'Verifying installed files' -Required)
    Write-Host '  Finishing installation...'
    if ($update) { [IO.Directory]::Move($target, $backup) }
    try {
        [IO.Directory]::Move($next, $target)
        $installed = $true
    } catch {
        if ($update) {
            try { [IO.Directory]::Move($backup,$target) }
            catch { throw "Restore the previous folder from '$backup' to '$target'." }
        }
        throw
    }
    Write-Host "Installed $name $version in $target" -ForegroundColor Green
    if ($update) { Write-Host "Previous version: $backup" }
    Show-NextSteps
    exit 0
} catch {
    Write-Host ""
    Write-Host "Installation stopped. $($_.Exception.Message)" -ForegroundColor Red
    if ($_.Exception -is [UnauthorizedAccessException] -or $_.Exception.InnerException -is [UnauthorizedAccessException]) {
        Write-Host 'Close the game and check write access to the Steam library. Manual steps are in README.md.'
    }
    exit 1
} finally {
    $sha.Dispose()
    # Never delete an old installation. Only an empty staging directory is removed.
    if ($work -and [IO.Directory]::Exists($work)) {
        try { [IO.Directory]::Delete($work, $false) }
        catch { if (!$installed) { Write-Host "Temporary files retained in $work" } }
    }
}
