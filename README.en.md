# Twitch Auto

[Francais](README.md) - **English**

Chrome extension (Manifest V3) that automates Twitch: auto-claim of **channel points** and **drops**, **multi-tab background farming**, auto player reload, and many AFK helpers. All inside a clean 5-tab popup.

> **Personal** use. Loaded in developer mode (not published on the Chrome Web Store).

![Twitch Auto popup preview](assets/popup.png)

## Features

- **Channel points**: claims bonus chests automatically (the actual gain is counted).
- **Followed games** ("Games" tab): you give your list of games, the extension picks the campaign ending soonest (or follows your own order, and a star makes a game a priority, even mid-farming), opens a live participating channel and moves on to the next one when it is done. A game whose account is not linked to Twitch goes after the others, with a button to link it. When a campaign can only be earned on certain channels, only those are opened; if none is live, the next campaign is picked without opening anything, and the extension comes back to it once one of its streamers goes live, if the current campaign of the same game can wait. A campaign that closes too soon to earn everything is watched up to its next reachable reward, or skipped if there is none; nobody live: next try 15 min later, or later still when many games are offline; no drop moving on two channels in a row: the game is set aside for 12 h, less if a started drop would be lost ("Resume" button). A stream ending, a raid or a streamer switching games is not a failure: the extension picks another channel. A more urgent campaign that becomes possible again goes first, once an hour at most. A campaign that closes within 24 hours goes before a game that can wait, even one higher in your list, if it would lose a reward otherwise; when several are closing, the extension picks the order that earns the most (starred games stay first). The channel shows for about 5 s, muted, then your page comes back: Chrome does not start the video of a tab that was never shown. Nothing is shown if the window is minimized or full screen. There is no limit on the number of games: "Add them all" takes every game with an open campaign, and an option adds new ones on its own, except the games you blocked. A tab you close or use yourself is neither reopened within 15 min nor taken over. The campaign list is read from your `twitch.tv/drops/campaigns` page (logged in), in a background tab closed right after (your games' cards are expanded there to read their channels), every 3 h at most, or when you add a game (every hour with a priority game). Once every reward of a campaign is already earned (read from your inventory), no stream is opened for it; when nothing is left to earn, the stream is closed. Subscription rewards are ignored. Off by default.
- **Drops**: auto-claim via the inventory AND via the banner that appears on a stream. A drop Twitch refuses (game account to link) is neither counted nor clicked in a loop, and neither is a drop whose claim fails: no failed drop goes into the counters or the history (a button still there 12 s after the click counts as a failure, whatever language Twitch is in), and it is not retried for 60 min (setting "Failed drop: try again after (min)", 1 to 1440; the delay is shared by all Twitch tabs; a reset clears it). A notification tells you to link the game account.
- **Multi-tab farming**: background tabs keep playing and keep counting as visible, without pausing. Twitch decides how many channels move a campaign forward at once: the inventory shows the real progress.
- **Auto reload** of the player on error, and of a background tab whose picture has not moved for 10 min, even if the video is not paused (with an anti-loop guard). A video that is moving is never reloaded, and a pause you make yourself is respected.
- **Min quality** (160p) on background tabs, even for a stream already playing (live switch of the player), and your quality comes back when you return to the tab, including a tab reloaded or opened in the background meanwhile (a video you pause is never restarted); **mute** of background tabs (a tab you muted yourself stays muted), **anti-AFK** ("still watching" / mature content gates), **anti-pause**. With the extension switched off, nothing acts in Twitch pages any more (except the "participating channel" button, which you click yourself).
- **Stuck drop alert**: if a drop has not moved for 30 min while you watch a channel of ITS game (channel not part of the campaign, raid), an alert in Stats (counted in the header pill) and a notification. A campaign you set aside, whose game you do not watch, is never reported.
- **Participating channels**: a button per campaign opens a live channel that has drops enabled for that game (even with the extension switched off); as an option ("Auto drops channel"), the extension opens one by itself when a drop is stuck (in the background, with a notification: Chrome only starts the video once the tab has been shown).
- **Campaign end**: when the inventory gives the end date, each campaign shows the time left, compared with the watch time still needed ("too tight" in orange).
- **Useful icon**: time before the next drop in green (`17m`, `1h18`), number of alerts in orange when a tab or a drop is stuck, `on` when nothing is progressing, `off` when the extension is switched off.
- **Tracking**: watch time, drops in progress with % and **estimated time remaining (ETA)**, per-channel stats, history. The Stats tab highlights the **next drop** (the one landing first).
- **Sorted by game and campaign**: drops in progress are grouped by game, then by campaign. The **history** is sorted **by day** (Today, Yesterday...) with the exact time, and each drop's game and campaign in full on a second line.
- **"Live" tab**: one card per open Twitch tab, with its real state (live / paused / frozen / offline / needs reload / put to sleep by Chrome / inventory), the quality actually decoded (160p, 720p...), mute and time spent on the channel. **Go to tab**, **Reload** (when the player is frozen, when Chrome put the tab to sleep, or when the tab "needs reload" because the extension was reloaded after it opened) and **Close** buttons; **Reload all** when several tabs need a reload. After an update, background Twitch tabs are reloaded automatically ("Reload after update" option; never the tab you are watching, nor a background tab you are listening to, nor a page where you might be typing something: settings, subscriptions, payment, login, messages). A pill in the header shows how many tabs are farming, or how many alerts (tabs in trouble and stuck drops).
- **Notifications**, **backup** (export/import of settings, counters and history; the file is filtered on import), **auto-update**, **auto inventory**, **auto-switch** to an ordered list of fallback channels (5 at most: it moves on to the next one if it is offline, never back to the start of the list).
- **Bilingual interface (FR / EN)**: language picker with flags in the settings tab; the popup and desktop notifications follow your choice (auto-detected from your browser by default).

## Installation

1. Download the latest version: [Releases](https://github.com/Guyon-Informatique-Web/twitch-auto/releases/latest) (unzip the archive), or clone this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **"Load unpacked"** and select the extension folder.
5. Pin the icon, open Twitch: it is active.

## Usage

- Click the icon -> 5-tab popup: **Stats** (next drop, counters, top channels), **Live** (state of every open Twitch tab), **Games** (followed games), **History**, **Settings** (enable/disable each feature, language, backup).
- **To farm drops hands-free**: keep a tab open on `twitch.tv/drops/inventory` **in the background**. The extension refreshes it on its own and claims completed drops. (Or enable the "Auto inventory" option: it opens the tab, reopens it if closed and wakes it up if Chrome put it to sleep.)
- Your background stream tabs keep playing. To see what is really moving, check the inventory (or the Stats tab, which reads it).

## Updates

The extension automatically checks whether a newer version exists and shows it in the popup (banner + "Download update" button). To update: download the latest release and replace the folder's contents. From v1.16 on, the extension sees its new files and restarts by itself within about two minutes; from an older version, click "Reload" on `chrome://extensions` one last time.

Thanks to the ID key pinned in the manifest, storage (counters, history) is kept from one update to the next.

## Development and maintenance

- **No build step**: vanilla HTML/CSS/JS, loadable as-is.
- **All Twitch selectors** are centralized in `src/content/selectors.js`: this is the first file to fix when Twitch changes its interface. Three exceptions: live quality switching uses the player's internal API (`src/content/player.js`), the campaign list is read from the page's data (`src/content/campaigns.js`), and the texts of a refused drop are in `src/shared/util.js`.
- **UI strings** are centralized in `src/shared/i18n.js` (FR / EN dictionary): the only file to edit to adjust or add a translation.
- **Diagnostics**: the "Test selectors" button (Settings tab), run on a Twitch page, shows what the extension finds. "Copy the diagnostic report" puts a summary to paste on Discord in the clipboard (version, settings, tab states, last error); channel names are hidden and nothing is sent.
- **Followed games**: selection rules in `src/shared/farm.js`, tabs in `src/background/farm.js`, accepted criteria in [docs/jeux-suivis.md](docs/jeux-suivis.md) (French).
- **Tests** (15 Node suites, no dependency): `node --test test/*.test.js`. GitHub runs them on every push (`.github/workflows/tests.yml`).
- **Permissions**: storage, notifications, alarms, downloads (backup and update) and access to `www.twitch.tv`. Nothing else: not the list of your other tabs, not another site.
- **Checks in real Chrome** (no dependency, Google Chrome stable required): `node tools/verifier.js` renders every popup tab in FR and EN and looks for overflow and errors; `--live` plays a real twitch.tv stream (playback, muting in the background, offline channel); `--popup-reel` opens the real toolbar popup. Screenshots and report in `tools/verif/<date>/` (not versioned).

## License

**Personal and free** use allowed. Modifying, redistributing, hosting elsewhere or reselling this software without the author's written consent is **prohibited**. See [LICENSE](LICENSE). All rights reserved - Valentin Guyon (Guyon Informatique & Web).

## Credits

Icons: [Lucide](https://lucide.dev) / [Feather](https://feathericons.com) (ISC / MIT licenses).

## Support the project

Twitch Auto is free. If the extension is useful to you, you can support its development on Ko-fi: **[ko-fi.com/vguyondev](https://ko-fi.com/vguyondev)** &#10084;

## Disclaimer

Automating Twitch (auto-claim of points/drops) is a gray area of Twitch's terms of service. This tool claims by simulating clicks in the page, without calling Twitch's API. It reads the name of the signed-in Twitch account, to keep its earned rewards apart; the name stays in Chrome. On the Inventory page, it loads more of the claimed items the way the load-more button does. Its only direct request: the public thumbnail of a restricted campaign's channels, without cookies, to know which ones are live. It also changes how the page behaves: it reports it as always visible, ignores pauses in the background and drives quality through the player's internal API. No guarantee whatsoever. Use at your own risk.

---

Version history: [CHANGELOG.md](CHANGELOG.md)
