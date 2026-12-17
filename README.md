# Decision Desk

An election-night and campaign mod for [The Political Process](https://store.steampowered.com/app/1184770/The_Political_Process/).

[**Download Decision Desk for Windows and Linux**](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk.zip) · [Lite ZIP](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk-lite.zip) · [Release notes](https://github.com/vuyp/decision-desk-tpp/releases/latest) · [Full guide](decision-desk/README.md)

An early lead in Pennsylvania means something different when you know which counties have counted their mail ballots. Decision Desk brings in the vote in batches, on each state’s own timetable. Seven simulated news desks decide when to call each race. Sometimes they disagree. Occasionally they get it wrong.

![The House outlook and split calls from the seven desks at the same point in a fictional election](docs/count.png)

## Install or update

For **TPP v0.406 and v0.407**. You need [**Executive b0.1.2 for v0.40x**](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) or a newer compatible build. If the main menu already says **Running Executive**, check the version there. [Executive setup instructions](https://github.com/Xoraurea/tpp-executive#setting-up-executive)

1. Close the game, unzip [decision-desk.zip](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk.zip) and open the `decision-desk` folder.
2. On **Windows**, double-click **Install Decision Desk.bat**. On **Linux**, open a terminal in that folder and run `sh install.sh`. On Steam Deck, use Desktop Mode.
3. Restart the game and choose to watch an election night. Click the Desk strip or press **D**. If Big Board is open, press **B** first.

The installer checks your Steam libraries. If it asks for a folder, right-click the game in Steam and use **Manage → Browse local files**.

**Coming from Discord?** If you already have **v1.4.2**, you have the Senate fix. To update from an older version, run the installer. It keeps your settings and `config.json`. The previous copy goes in `modFiles/TPP Backups/`. You can keep playing your current save.

<details>
<summary><strong>Manual install, custom Steam library or removal</strong></summary>

Use [decision-desk-lite.zip](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk-lite.zip) to install without running scripts. Close the game, move any older copy outside `modFiles`, then copy the extracted **decision-desk** folder into **modFiles**. It should look like this.

```text
The Political Process/
├── executive.js
└── modFiles/
    └── decision-desk/
        ├── main.js
        ├── manifest.json
        └── src/
```

For an upgrade, copy your previous `config.json` into the new folder. For a fresh Lite install, copy `config.example.json` to `config.json` to customize the defaults. Keep the folder name **decision-desk** and only one copy directly inside **modFiles**.

To specify a path with the full ZIP, run the appropriate command from the extracted folder.

```bat
"Install Decision Desk.bat" -GamePath "D:\SteamLibrary\steamapps\common\The Political Process"
```

```sh
sh install.sh "/mnt/games/SteamLibrary/steamapps/common/The Political Process"
```

To uninstall, close the game and move the mod folder outside **modFiles**. To undo an upgrade, move the previous **decision-desk** folder from **TPP Backups** back into **modFiles**.

</details>

## Compatibility

You can run Decision Desk with just Executive. If a campaign already uses other mods, leave those in place when you add Decision Desk.

| Component | What you need |
| --- | --- |
| [The Political Process](https://store.steampowered.com/app/1184770/The_Political_Process/) | **v0.406 or v0.407**. On Linux use the Windows game through Steam Play (Proton). |
| [Executive](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) | **Required.** Use **b0.1.2** for TPP v0.40x or a newer compatible build. The v0.40x package includes the updated game page. |
| [Juanma’s Better Election Maps, NBC News Edition](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.5.0) | **Recommended.** The district map views need county data. Tested with **v0.5.0** in `modFiles/better-maps`. The election count works without it. |
| Ontari’s Baconator + AdvOp | Recommended alongside the map mod. Decision Desk supports Baconator **v1.0.x–v1.2.x**, including Congressional Crazies, Statewide Executive, Runoffs or Staggered Primaries, and Special Elections. Use the matching Framework. |
| [Big Board](https://github.com/vuyp/big-board-tpp) | **Optional.** Adds a second election-night display. Tested with **v1.0.0**. |
| Redistricting Tool | Optional. **v1.0.0** is supported for importing maps. |

## What changed in v1.4.2

With Baconator’s Congressional Crazies installed, a 50–50 Senate could give the wrong party the Majority Leader and Majority Whip. The **4 December 2026** release fixes that whichever mod runs the elections. If a post falls vacant, the correct caucus elects someone on the next turn. The seating chart, profiles and office histories now agree, including after re-election.

## On election night

- **Feed** shows new batches, lead changes, calls and corrections.
- **State** breaks down the count. Check what’s still out and how a county compares with its benchmark.
- **Desks** puts AP, DDHQ, Fox, NBC, ABC, CBS and CNN side by side. The game follows AP by default. You can switch in Settings.

![South Carolina’s House races and the election-night feed in a fictional 2038 campaign](docs/news.png)

Reporting changes when the votes arrive. The game still decides the final totals. Redistricting, leadership elections and running-mate choices can change your campaign. Check **Settings** if you want Baconator to handle any of the overlapping features.

[Settings and known limits](decision-desk/README.md) · [Default config](decision-desk/config.example.json) · [Version history](decision-desk/README.md#changes) · [Build and test](CONTRIBUTING.md)

Decision Desk is an unofficial community mod. The ratings and calls are simulated.
