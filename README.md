# Sub

A Chrome extension that imports, posts, reposts and deletes Facebook Marketplace vehicle listings.

## Install

1. Download `Sub-Setup.zip` from the [latest release](../../releases/latest).
2. Right-click it and choose **Extract All**.
3. Open **Setup** and follow the steps it shows.

When a new version is out, Sub says so. Click **Update now** in Sub, then **Open** when Chrome asks. Sub restarts by itself.

If the button ever does nothing, download `Sub-Setup.zip` again and open Setup. That repairs the updater too. Help in Sub links to it.

## How updates work

Setup keeps a copy of `install.ps1` in `%LOCALAPPDATA%\Sub` and registers the `sub-update:` link for the current Windows user. **Update now** opens that link. The copy downloads the newest `Sub-Setup.zip` and runs the `install.ps1` inside it, so every update also renews the updater. The link passes nothing to the updater. Setup writes `%LOCALAPPDATA%\Sub\setup-log.txt`.

## Customer care

Help sends the user's message, pictures and the diagnostic report by email. The extension cannot send email itself, so it posts to a Google Apps Script web app that runs in the support Gmail account: see `support/customer-care.gs` for the one-time setup. Put the web app address in `SUPPORT_URL` in `extension/src/config.js`. If it is empty, Help offers only **Download report**.

## Release a new version

1. Raise `version` in `extension/manifest.json`.
2. Run `python build.py`.
3. Commit and push, then run `gh release create vX.Y.Z dist/Sub.zip dist/Sub-Setup.zip`. Both files are needed: updates download `Sub-Setup.zip`, and versions before 1.4.0 download `Sub.zip`.

The release tag must match the manifest version.
