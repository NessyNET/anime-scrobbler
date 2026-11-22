# Anime Scrobbler privacy policy

Last updated: 21 November 2026

Anime Scrobbler detects the anime you watch on Plex and updates your AniList list. To do that it talks to two services on your behalf: **Plex** and **AniList**. It has no server of its own. Nothing is sent to the developer, and there is no analytics, advertising or tracking.

## What the extension handles

**Playback activity.** While you play something in Plex Web, the extension reads the progress reports the Plex player sends to your Plex server: which item is playing, the playback position and the player state. If you sign in with Plex, it also reads the *Now Playing* list of the servers you own, and only looks at your own sessions.

**Authentication tokens.**
- The Plex token that Plex Web attaches to its own requests. It is used only to ask the same Plex server for details of the item being played, is kept in memory, and is discarded when the browser closes.
- If you sign in with Plex: your Plex account token and the access tokens of your servers, stored in the browser's extension storage.
- Your AniList access token, stored in the browser's extension storage.

## What is sent, and to whom

**To Plex** (plex.tv and your own Plex servers)
- Sign-in requests, and requests for your account name, avatar and server list (only if you sign in with Plex).
- Requests for the metadata of the item being played and, if enabled, the *Now Playing* list.
- These requests carry your Plex token and a random identifier generated when the extension is installed.

**To AniList** (anilist.co)
- Your AniList access token, to act on your account.
- List updates for the anime you watch: the AniList entry, episode progress, status, start and finish dates, and any score you set in the popup.
- Title searches. The extension searches AniList by title when you search for a match in the popup, and automatically when an item has no known ID mapping and Plex tags it as Anime/Animation or it is in a library you listed in the settings. Titles of other items are not sent.
- Cover images and your avatar are loaded from AniList.

Data sent to these services is subject to their own privacy policies.

## What stays on your device

Settings, manual matches, the last 100 sync results and the ID mapping tables are stored locally in the browser and are never transmitted. The mapping tables are public data files the extension downloads; no information about you or what you watch is included in that download.

## Your controls

- Turn off automatic syncing in the popup, or limit syncing to specific Plex libraries in the settings.
- *Disconnect* (AniList) and *Sign out* (Plex) in the settings delete the stored tokens.
- You can revoke the extension's access at any time on AniList under Settings → Apps, and on Plex under Settings → Authorized Devices.
- Removing the extension deletes everything it stored in the browser.

## Changes

Changes to this policy are published with the extension update that introduces them.
