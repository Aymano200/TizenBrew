# TizenBrew Plus — TizenTube launch fix (widget 2.0.7)

## Scope / licence

An experimental GPL-3.0-only modification of [TizenBrew](https://github.com/reisxd/TizenBrew), upstream commit `14760a371fa5132e6f93200f3045c5bbc5a9d1ca`. Preserve the LICENSE, author notices, source and build instructions when redistributing. This is not an official upstream release. The original application/package/service IDs and localhost port 8081 are retained for compatibility; the display name and widget version change. This is a replacement, not a side-by-side installation. Samsung Q60T (2020, Tizen 5.5 expected; check firmware): the upstream minimum target remains 3.0, UI is built with the upstream legacy target. No physical TV or signed WGT test has been performed.

## What changed

- GitHub branch/tag/default references resolve to a commit SHA using GitHub's commits API. A SHA pin stays a pin. HTML, CSS, JS and service files use the same resolved commit. GitHub files are read from raw.githubusercontent.com at that SHA, avoiding jsDelivr branch-cache lag. npm tags resolve against the official registry; semver ranges use jsDelivr's version-resolution API; exact versions stay fixed.
- The local proxy sets cache-control, MIME and CORS before piping body bytes, handles errors, and exposes revision-specific paths. Module configuration identifiers, settings, event numbers, website URLs and remote keys remain compatible.
- Module list refreshes when requested; clicking a module resolves it once more through a new PrepareModule event. Automatic launch uses the refreshed list. Injection-cache keys now use resolved source and main path. TizenTube's mod and service source paths are retained. Already running background services are not forcibly killed or restarted; restart TizenBrew after their update.
- If resolving an alias fails, the last successful metadata snapshot can be used during the current service process. First use may fall back to CDN alias for compatibility, with no guarantee of freshness; see console logs. GitHub unauthenticated API limits and npm range-resolution CDN lag still apply. Network connectivity to GitHub, raw GitHub, npm and jsDelivr required. Assets on third-party hosts or managed by a module's own service worker are not controlled by this proxy.
- Scoped npm default TizenTube identifier stays `npm/@foxreis/tizentube`. Its upstream manifest declares `packageType: mods`, `main: dist/userScript.js`, `serviceFile: dist/service.js` and a YouTube TV URL; these fields remain unchanged.

## TizenTube launch regression (2.0.7)

The previous launch flow allowed the UI to leave immediately after sending a WebSocket event while the service still had to fetch the mod script. For non-document-start mods such as TizenTube, that could leave the YouTube execution context without the script (or delay evaluation until it was too late). Both upstream and the fork had an implicit timing dependency; revision-aware fetching made it particularly important to remove it. The launcher now awaits service startup and script preparation before navigating, reports launch failures, and keeps the revision-aware cache for Yoru and other modules. Document-start registration also uses the CDP source parameter and waits for confirmation instead of depending on a new context before navigation. Mocked regression tests cover the ordering and failure paths. Real-device validation remains required.

## Build on Windows or Linux

1. Create a GitHub fork (https://github.com/reisxd/TizenBrew/fork), then clone it. Apply the supplied patch against the exact base commit before making additional changes. Do not apply to a dirty working tree.

```bash
git clone https://github.com/Aymano200/TizenBrew.git
cd TizenBrew
git switch -c plus-cache 14760a371fa5132e6f93200f3045c5bbc5a9d1ca
git apply --check /path/to/tizenbrew-plus.patch
git apply /path/to/tizenbrew-plus.patch
git add .
git commit -m "TizenBrew Plus: revision-aware module loading"
git push -u origin plus-cache
```

2. Install Node.js 20 LTS or a compatible version and Tizen Studio with Samsung TV Extensions and Certificate Extension. Use a Samsung TV author/distributor certificate profile including your TV's DUID. Never commit your certificate, its password or private key. Reference: https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html

3. From repository root, build the service and UI using the upstream toolchain:

```bash
cd tizenbrew-app/TizenBrew/service-nextgen/service
npm ci
npx babel . --out-dir transpiled --copy-files
npx --yes @vercel/ncc@0.38.3 build transpiled/index.js -o dist
cd ../../tizenbrew-ui
npm ci --force
npm run build
cd ..
```

Alternative (as declared in upstream package.json): run `npm run build` in service folder after installing dependencies. Confirm `service-nextgen/service/dist/index.js` and `tizenbrew-ui/dist/index.html` exist. Exclude transient node_modules/transpiled directories from the widget; after successful builds remove both node_modules directories and service transpiled directory using Explorer or your shell. Do not remove dist.

4. Enable TV Developer Mode: Apps page, enter 12345, enable Developer Mode, set Host PC IP to your computer's LAN IP, reboot TV. Your PC and TV must be on the same network. In Tizen Studio Device Manager connect to the TV and permit installation if needed. In PowerShell, add `C:\tizen-studio\tools` and `C:\tizen-studio\tools\ide\bin` to PATH (adjust if installed elsewhere). On Linux use the analogous SDK paths.

From `tizenbrew-app/TizenBrew`:

```bash
sdb connect TV_IP:26101
sdb devices
tizen build-web -e ".*" -e "node_modules/*" -e "package*.json" -e "yarn.lock"
tizen package -t wgt -s MySamsungProfile -o ./release -- .buildResult
```

List the resulting .wgt file in release and substitute its actual filename:

```bash
tizen install -n ./release/TizenBrewPlus.wgt
```

If SDK creates a different filename, use that exact filename. If the official app was signed by a different author certificate, replacement may be refused. Record modules (including Yoru), preferences and sign-in state before deciding whether to uninstall the previous app; uninstall can erase data. Do not uninstall until you have verified your build and can restore the official WGT. After install, follow the upstream guide to restore the Host PC IP to 127.0.0.1 for TizenBrew's own debug connection, and reboot. See https://github.com/reisxd/TizenBrew/blob/main/docs/README.md.

## Verification

Run from the repository root after installing the service dependencies:
```bash
node --test tests/*.test.cjs
```

The tests simulate fresh GitHub commits, pinned commits, scoped npm packages, tags/ranges, and rejection of invalid paths and HTTP errors. These are mocked tests, not live CDN/Tizen tests. CI build workflow builds JS bundles without signing, and retains the original tagged release workflow; do not push a release tag until you have configured legitimate signing or disabled that workflow. The local patch does not include a WGT.

Manual Q60T regression (pending):
1. Open launcher, ensure TizenTube still launches, remote keys work, and its service starts.
2. Add GitHub Yoru without pinning a specific SHA. Publish a harmless visible build label change WITHOUT changing appPath or package version. Return to launcher and open again. It should display the new label. Confirm resolved commit via service logs or debugger.
3. Repeat with a pinned commit: it should remain unchanged after updating main.
4. Repeat with an npm latest tag, then pin an exact version. Verify list and UI agree.
5. Test favorites/settings/autolaunch, module service startup, an app with relative CSS/JS, and disconnect/reconnect. If a background service was running at update, restart launcher/service before verifying.
6. Check local proxy response headers: Cache-Control no-store, valid content type, and errors for missing files. If fallback is used, check service log and connectivity.
7. Reinstall original TizenBrew if the fork fails; do not assume data migration is guaranteed.
