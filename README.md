# Backlog Bestiary

"Hey, where are we on US 97011?" is forgettable. "Has anyone slain the Manticore yet?" is not.

Backlog Bestiary is a Chrome extension that gives every Azure DevOps work item a monster: a name,
a challenge rating, and a portrait, shown right on the board card and the work item form.

```
🐉 Manticore
CR 3 - Large Monstrosity
[portrait]
97011 Sync the deploy config and harden containers
```

- **Same monster for everyone.** The monster is derived from the work item ID alone, so your
  whole team sees the same Manticore on every board, backlog, and work item page.
- **No repeats nearby.** Any run of 334 consecutive work item IDs gets 334 different monsters.
- **Clientside only.** No account, no tracking, nothing is sent anywhere. The only network
  requests are for the portrait images in this repository.
- **Works on** `dev.azure.com`, `*.visualstudio.com`, and self-hosted Azure DevOps Server
  (click the toolbar icon on your server and choose *Turn on for this site*).

## Install

- Chrome Web Store: *coming soon*
- From source: `chrome://extensions` -> enable Developer mode -> *Load unpacked* -> pick the
  `extension/` folder.

## Repository layout

| Path | What |
|---|---|
| `extension/` | The Chrome extension (Manifest V3). |
| `images/` | Monster portraits (`<index>.webp`) and `manifest.json` (content hashes used for cache busting). The extension loads these straight from this branch, so updating an image here updates it for every user. |
| `data/monsters.json` | The monster roster. **Append only**: order defines which work item gets which monster. |
| `studio/` | Local gallery and rework studio used to curate and regenerate the portraits. |
| `scripts/build-extension.mjs` | Regenerates `extension/monsters.js` and builds the Web Store zip. |

## Credits and licenses

See [ATTRIBUTION.md](ATTRIBUTION.md). Code is MIT licensed.

Backlog Bestiary is an unofficial fan project. It is not affiliated with, endorsed, sponsored,
or approved by Microsoft or Wizards of the Coast. Azure DevOps is a trademark of Microsoft.
Dungeons & Dragons is a trademark of Wizards of the Coast.
