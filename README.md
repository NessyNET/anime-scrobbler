# Anime Scrobbler

A Firefox / Chromium extension (Manifest V3) that detects the anime you watch on **Plex**, finds the matching **AniList** entry, and updates your list automatically, in the spirit of the old [Scrobbly](https://github.com/leonekmi/scrobbly).

## What it does

- **Detects playback**
  - **Plex Web** (app.plex.tv or `http://server:32400/web`): it reads the timeline reports the player sends to your server. No Plex sign-in needed, and it works on servers shared with you.
  - **Any device** (TV, phone, Plexamp…): optionally sign in with Plex and the extension polls the *Now Playing* sessions of servers you own every 30 s. The browser has to be open.
- **Matches to AniList** in this order:
  1. a manual match you picked earlier,
  2. AniList / MyAnimeList ids from the Plex agent,
  3. TVDB / TMDB / IMDb / AniDB (HAMA) ids mapped through the [Anime-Lists](https://github.com/Anime-Lists/anime-lists) and [Fribb](https://github.com/Fribb/anime-lists) datasets. This handles split cours, e.g. *Attack on Titan* TVDB S3E15 → *Shingeki no Kyojin 3 Part 2* ep 3,
  4. an AniList title search, walking sequels for later seasons. This only runs for items Plex tags as Anime/Animation or that sit in a library you listed in the settings; anything else is ignored until you pick a match yourself. Uncertain matches wait for you to confirm.

  When an episode number is past the end of an entry (absolute numbering), the extension follows the AniList sequel chain.
- **Updates your list** once you've watched a set share of the episode (80% by default):
  - Not on the list, or Planning → **Watching**, and the start date is set.
  - Progress only goes up. The final episode marks the show **Completed** and sets the finish date.
  - Episode 1 of a completed show starts a **Rewatch**. Finishing it increments the rewatch count.
  - Paused or dropped shows go back to Watching. You can turn this off.
- **Popup**: shows what's playing, the match, your AniList progress, a progress bar with the sync threshold, and buttons for *Sync now* and *Wrong match?* (search AniList, pick an entry, optionally set an episode offset). A match you pick is remembered for that show's season.
- **Rating**: set your AniList score from the popup while watching. The control follows your AniList score format (100-point, 10-point, decimal, 5 stars or 3 smileys). Rating a show that isn't on your list adds it as Watching.

## Install

**Firefox** (140+):
- For a temporary install, open `about:debugging#/runtime/this-firefox`, choose *Load Temporary Add-on*, and select `manifest.json`. It is removed when Firefox restarts.
- For a permanent install, run `npm run build` and sign the result as an unlisted add-on on [addons.mozilla.org](https://addons.mozilla.org/developers/) (`npx web-ext sign --channel=unlisted`). On Developer Edition or Nightly you can instead set `xpinstall.signatures.required` to `false` and install the zip.

**Chrome / Edge / Brave**: open `chrome://extensions`, turn on Developer mode, choose *Load unpacked*, and select this folder.

## Setup (settings page opens on install)

1. **AniList**: click *Connect AniList* and approve access. The extension then shows up under AniList → Settings → Apps.
   - **One-time maintainer step:** create an API client at <https://anilist.co/settings/developer> with the redirect URL `https://anilist.co/api/v2/oauth/pin`, and put its **Client ID** in `src/lib/config.js`. The client secret is not used. Users can also enter their own client ID under *Use your own AniList client*.
2. **Plex** (optional): click *Sign in with Plex* to detect playback on devices other than the browser.
3. Optional: limit syncing to some libraries (e.g. `Anime`), change the threshold, and add your server's address under *Local or custom server addresses* if you open Plex at a plain IP or a reverse-proxy domain rather than `*.plex.direct`. Access is granted for that host only.

## Development

There is no build step. The source is plain ES modules.

```sh
npm test               # unit tests (node --test): mapping, matching, list-update rules, Plex parsing
npm run lint           # web-ext lint
npm run start:firefox  # launch a Firefox profile with the extension loaded
npm run build          # both zips -> web-ext-artifacts/
npm run build:firefox  # Firefox zip only
npm run build:chrome   # Chrome zip (Firefox-only manifest keys removed) -> web-ext-artifacts/
python3 scripts/make-icons.py   # regenerate icons
```

### Releasing

1. Bump `version` in both `manifest.json` and `package.json` and commit.
2. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`.

The Release workflow checks the tag against both versions, runs the tests and lint, builds both packages, and attaches them to a GitHub Release. Upload those zips to the Chrome Web Store and addons.mozilla.org.

| Path | Role |
| --- | --- |
| `src/background.js` | wiring: sources → tracker, alarms, popup/options messages |
| `src/tracker.js` | per-playback state, threshold, scrobble, badge |
| `src/sources/plex-web.js` | Plex Web timeline detection (webRequest) |
| `src/sources/plex-sessions.js` | owned-server session polling |
| `src/lib/mappings.js` | dataset parsing + TVDB/TMDB/AniDB → AniList resolution |
| `src/lib/matcher.js` | match pipeline, sequel walk, title fallback |
| `src/lib/scrobble.js` | list-entry update rules |
| `src/lib/anilist.js`, `src/lib/plex.js` | API clients |

Other sites (Crunchyroll, Netflix…) can be added as new files in `src/sources/` that emit the same playback events.

## License

[MIT](LICENSE). See [PRIVACY.md](PRIVACY.md) for what the extension sends to Plex and AniList.
