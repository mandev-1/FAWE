# FAWE — TODO

## Auto-updater (deferred — revisit later)

**Goal:** stop ending up with parallel copies of FAWE.app. Right now every
`npm run electron:pack` produces a fresh, unconnected `.app` that has to be
dragged into Applications by hand, so old builds linger as duplicates.

**Decisions made (2026-06-24):**
- **No code signing** for now — stay free, skip the Apple Developer Program
  ($99/yr). This is the key constraint (see below).
- **Update host: GitHub Releases** on the existing `mandev-1/FAWE` repo
  (works cleanest if the repo is public; a private repo would need a token
  embedded in the app).

**The macOS reality:** true silent in-place auto-update uses `electron-updater`
(Squirrel.Mac under the hood), but Squirrel.Mac will only *apply* an update if
the app is **code-signed + notarized with an Apple Developer ID**. An unsigned
build (what we ship today) can download an update but cannot install it —
signature validation fails. So without signing we cannot do fully silent
auto-update.

**Chosen approach given "no signing": notify + download + manual install**
A semi-updater that removes the duplicate-copies confusion:
1. Add `electron-updater` (or a small custom check) that, on launch, queries the
   latest GitHub Release and compares its version to the running app's version.
2. If newer, show an in-app banner: "Update available (vX.Y.Z)".
3. On click, download the release `.dmg`/`.zip` and reveal/open it so the user
   drags the new app over the old one (Finder "Replace" keeps it a single copy).
4. Document the one-true-location rule: always run from `/Applications/FAWE.app`.

**Implementation checklist (when we pick this up):**
- [ ] `npm i -D electron-updater` (or implement a minimal GitHub Releases check
      via the GitHub API — lighter, no Squirrel on macOS anyway since unsigned).
- [ ] Add `build.publish` config in `package.json`:
      `{ "provider": "github", "owner": "mandev-1", "repo": "FAWE" }`.
- [ ] Bump `version` in `package.json` for every release (the updater compares
      this against the latest GitHub Release tag).
- [ ] Wire a check on app launch in `electron/main.mjs`; surface result to the
      renderer (IPC) for the in-app "update available" banner.
- [ ] Publish releases with `electron-builder --publish always` (needs a
      `GH_TOKEN` env var with repo write access) so the `.dmg`/`.zip` +
      `latest-mac.yml` land on the GitHub Release.
- [ ] Update README with the install/update flow.

**If we later get an Apple Developer ID** ($99/yr), upgrade to true silent
auto-update: add Developer ID signing + notarization to the electron-builder
config and let `electron-updater` apply updates on quit. No app code changes
needed beyond the build config — the wiring above still applies.
