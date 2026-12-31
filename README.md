# Decision Desk

An election-night and campaign mod for [The Political Process](https://store.steampowered.com/app/1184770/The_Political_Process/).

[**Download Decision Desk for Windows and Linux**](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk.zip) · [Lite ZIP](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk-lite.zip) · [Release notes](https://github.com/vuyp/decision-desk-tpp/releases/latest) · [Full guide](decision-desk/README.md)

An early lead in Pennsylvania means something different when you know which counties have counted their mail ballots. Decision Desk brings in the vote in batches, on each state’s own timetable. Seven simulated news desks decide when to call each race. Sometimes they disagree. Occasionally they get it wrong.

![The House outlook and split calls from the seven desks at the same point in a fictional election](docs/count.png)

## Install or update

Tested with **TPP v0.409**. You need [**Executive b0.1.2 for v0.40x**](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) or a newer compatible build. If the main menu already says **Running Executive**, check the version there. [Executive setup instructions](https://github.com/Xoraurea/tpp-executive#setting-up-executive)

1. Close the game, unzip [decision-desk.zip](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk.zip) and open the `decision-desk` folder.
2. On **Windows**, double-click **Install Decision Desk.bat**. On **Linux**, open a terminal in that folder and run `sh install.sh`. On Steam Deck, use Desktop Mode.
3. Restart the game and choose to watch an election night. Click the Desk strip or press **D**. If Big Board is open, press **B** first.

The installer checks your Steam libraries. If it asks for a folder, right-click the game in Steam and use **Manage → Browse local files**.

**Upgrading from Discord or an earlier GitHub release?** Run the installer. It keeps your settings and `config.json` and moves the old copy into `modFiles/TPP Backups/`. There’s no need to start a new save.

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
| [The Political Process](https://store.steampowered.com/app/1184770/The_Political_Process/) | Tested on **v0.409**. Earlier releases also supported v0.406 and v0.407. On Linux use the Windows game through Steam Play (Proton). |
| [Executive](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) | **Required.** Use **b0.1.2** for TPP v0.40x or a newer compatible build. The v0.40x package includes the updated game page. |
| [Juanma’s Better Maps (NBC) v0.5.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.5.0) | Recommended with Baconator. District maps need the county data in `modFiles/better-maps`. The count works without it. |
| Ontari’s Baconator + AdvOp | Recommended alongside the map mod. Decision Desk supports Baconator **v1.0.x–v1.2.x**, including Congressional Crazies, Statewide Executive, Runoffs or Staggered Primaries, and Special Elections. Use the matching Framework. |
| [Big Board](https://github.com/vuyp/big-board-tpp) | **Optional.** Use **v1.1.4 or newer** to follow regular and special elections on the same board. |
| Redistricting Tool | Optional. **v1.0.0** is supported for importing maps. |

### Election coverage

I recommend **Baconator + [Better Maps (NBC) v0.5.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.5.0)**. Use Baconator for statewide offices and special elections. I'll keep supporting v0.5.0 as the baseline for both mods.

[Better Maps v0.6.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.6.0) lets you do more in statewide offices, but some features overlap with Baconator. The two mods keep separate officeholders. If you're continuing a campaign, stick with the mod you used to start it.

Open **Options → Election coverage → Edit**. You can also get there from **Big Board → Help** or **Decision Desk → Settings**.

- **Open with** chooses the first screen for regular nights and standalone specials separately. Press **B** to switch views during the count. If a special falls on a regular election night, it shares that night's board.
- **Rules and results** appears with v0.6.0. By default, Decision Desk handles reporting, projections and House districts. Baconator handles statewide offices, primaries, runoffs and specials. You can switch any of these to Better Maps. Restart TPP after changing them.

## Ratings and redistricting

Open **Elections → Ratings → Map & moves**. Choose Cook, Crystal Ball or Inside Elections on the map. Click a state to see its House districts. Choose **All offices** above the change log for the whole cycle, or search for a particular seat. Old saves can only show the changes they kept.

![The House map and the history of changes to race ratings during a fictional campaign](docs/ratings.png)

To keep sitting members from being drawn together, turn on **Settings → Keep House incumbents apart** before the next redraw. It starts off. If a state loses a seat, at least two members will still have to share one district.

If you use a modified Decision Desk from another mod pack, keep only one copy. Two editions with the same mod ID can’t run side by side.

## On election night

- **Feed** shows new batches, lead changes, calls and corrections.
- **Specials** lists the night’s special elections. Pick a race, then a county to see its vote. **State** and **Races** still show the regular ballot.
- **State** breaks down the count. Check what’s still out and how a county compares with its benchmark.
- **Desks** puts AP, DDHQ, Fox, NBC, ABC, CBS and CNN side by side. The game follows AP by default. You can switch in Settings.

![South Carolina’s House races and the election-night feed in a fictional 2038 campaign](docs/news.png)

Reporting changes when the votes arrive. The game still decides the final totals. Redistricting, leadership elections and running-mate choices can change your campaign. Check **Settings** if you want Baconator to handle any of the overlapping features.

[Settings and known limits](decision-desk/README.md) · [Default config](decision-desk/config.example.json) · [Version history](decision-desk/README.md#changes) · [Build and test](CONTRIBUTING.md)

Decision Desk is an unofficial community mod. The ratings and calls are simulated.
