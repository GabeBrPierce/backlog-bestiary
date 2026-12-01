# Chrome Web Store submission kit

Everything the developer dashboard asks for, ready to paste. Upload `dist/backlog-bestiary-<version>.zip`
(build it with `node scripts/build-extension.mjs`).

## Store listing tab

**Name** (from manifest): Backlog Bestiary

**Summary** (from manifest, max 132 chars):
Gives every Azure DevOps work item a memorable monster name and portrait. Unofficial fan project.

**Category:** Workflow & Planning (fallback: Fun)

**Language:** English

**Description:**

```
"Where are we on US 97011?" is forgettable. "Has anyone slain the Manticore yet?" is not.

Backlog Bestiary gives every Azure DevOps work item its own monster: a name, a challenge rating, and a painted portrait, right on your board cards and work item forms.

- The same monster for everyone. The monster comes from the work item ID alone, so your whole team sees the same Manticore on every board, backlog and work item page. No setup, no shared config.
- No repeats nearby. Any 334 consecutive work item IDs get 334 different monsters.
- Always visible. Name, challenge rating, type and portrait sit at the top of each card. Click it for a closer look.
- Your choice of portrait size (small, medium, large or hidden), or switch it off entirely from the toolbar.
- Works on dev.azure.com and *.visualstudio.com out of the box. Using Azure DevOps Server on your own domain? Click the toolbar icon on that site and choose "Turn on for this site".
- Private by design. Runs entirely in your browser. No accounts, no analytics, no tracking. The only network requests are for the portrait images, served from the project's public GitHub repository.

Open source: https://github.com/GabeBrPierce/backlog-bestiary

Monster names and statistics are from the System Reference Document 5.1 by Wizards of the Coast LLC, licensed under CC-BY-4.0.

Backlog Bestiary is an unofficial fan project and is not affiliated with, endorsed, sponsored, or approved by Microsoft or Wizards of the Coast. Azure DevOps is a trademark of Microsoft. Dungeons & Dragons is a trademark of Wizards of the Coast.
```

**Graphic assets** (in `store/`):

| Asset | Size | File |
|---|---|---|
| Store icon | 128x128 | `extension/icons/icon128.png` |
| Screenshot 1 | 1280x800 | `store/screenshot-board.png` |
| Screenshot 2 | 1280x800 | `store/screenshot-modal.png` |
| Small promo tile | 440x280 | `store/promo-small.png` |

**Homepage URL:** https://github.com/GabeBrPierce/backlog-bestiary
**Support URL:** https://github.com/GabeBrPierce/backlog-bestiary/issues

## Privacy practices tab

**Single purpose:**
Displays a fun, memorable monster name and portrait on each Azure DevOps work item so teams can refer to work items by name instead of number.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Saves the user's display settings (portrait size, on/off) and the list of self-hosted Azure DevOps Server sites they enabled, and caches the portrait index file. |
| `scripting` | Registers the content script on self-hosted Azure DevOps Server origins only after the user explicitly turns the extension on for that site from the popup, and injects it into the current tab at that moment. |
| `activeTab` | Lets the popup read the current tab's origin when the user opens it, so it can offer "Turn on for this site" for a self-hosted Azure DevOps Server. |
| Host permission `https://dev.azure.com/*`, `https://*.visualstudio.com/*` | The content script shows monster names and portraits on Azure DevOps boards, backlogs and work item forms hosted on Microsoft's Azure DevOps domains. |
| Optional host permission `https://*/*`, `http://*/*` | Requested at runtime, one origin at a time, only when the user chooses "Turn on for this site" on their own self-hosted Azure DevOps Server. Never requested automatically. |

**Remote code:** No, I am not using remote code. (Only images and a JSON index file are fetched; all JavaScript ships in the package.)

**Data usage:** check nothing. The extension collects none of the listed data types.
Certify all three disclosures (no selling, no unrelated use, no creditworthiness use).

**Privacy policy URL:** https://github.com/GabeBrPierce/backlog-bestiary/blob/main/PRIVACY.md

## Distribution tab

Visibility: Public (or Unlisted for a soft launch). Regions: all.

## Before each upload

1. Bump `version` in `extension/manifest.json`.
2. `node scripts/build-extension.mjs`
3. Upload the zip from `dist/`.
