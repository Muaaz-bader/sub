# Sub

A Chrome extension that imports, posts, reposts and deletes Facebook Marketplace vehicle listings.

## Install

1. Download `Sub-Setup.zip` from the [latest release](../../releases/latest).
2. Right-click it and choose **Extract All**.
3. Open **Setup** and follow the steps it shows.

When a new version is out, Sub says so. Double-click **Update Sub** on the desktop to install it.

## Release a new version

1. Raise `version` in `extension/manifest.json`.
2. Run `python build.py`.
3. Commit and push, then run `gh release create vX.Y.Z dist/Sub.zip dist/Sub-Setup.zip`.

The release tag must match the manifest version.
