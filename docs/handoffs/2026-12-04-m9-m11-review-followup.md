# Handoff: independent review of M9–M11 (first pass)

```text
Task / requirement IDs: Follow-up review of M9 (review fixes), M10 (I18N-01..10), M11 (IMG-01..14, IMG-20..23, COLD-09)
Contributing tool(s): Claude Code
Branch / worktree: claude/m9-m11-review-followup (this note, docs only); fixes on
  claude/map-raw-backup-asset-retention; single worktree
Base and latest commit: reviewed f5946c0; fixes in 4487e41
Status: first pass done (M9 A2, A4, B6; M11 asset safety) — no blocking findings.
  Findings 1 and 3 fixed on claude/map-raw-backup-asset-retention (ready for review);
  finding 2 left as is.
Changed files and behavior:
  - This branch: ROADMAP line 23 reworded (M9 done; set a cold backup folder and confirm one
    export before writing real chapters); AGENTS.md Claude Code trailer; this note.
  - Fix branch: see findings below.
Decisions and documentation updated (fix branch):
  - Image files are never deleted automatically; only purging a book removes them. PRD IMG-07,
    IMG-22 and decisions log, ARCHITECTURE, ROADMAP Later item updated.
  - Damaged maps carry `rawData` in cold backups (formatVersion stays 1). COLD_BACKUP_FORMAT
    §4.5 and restore rule 7, ARCHITECTURE MAP-08 notes updated.
Checks run and results (temp NOVEL_DATA_DIR):
  - Review on f5946c0: typecheck pass, lint pass, 868/868 unit/API tests, 90/90 E2E tests.
  - Fix branch 4487e41: typecheck pass, lint pass, 879/879 unit/API tests, 90/90 E2E tests.
Findings:
  1. FIXED — a damaged map's cold backup held only the readable part. Export now adds the stored
     JSON text as `rawData`; restore stores it (link ids remapped on an id collision), so the
     map keeps every part and opens read-only again. Backups without `rawData` restore as before.
  2. NOT FIXED (low) — map viewport keys are not checked for unknown keys; losing them only
     resets pan/zoom. Not in the B6 spec.
  3. FIXED — the server deleted a replaced cover, background, Codex or header image when no
     *saved* text used it, so an image still in unsaved or failing text (or brought back by
     undo/paste) could lose its file, and hot backups hold no image files. Replacing or
     removing those images, and deleting a Codex entry, now never delete the file.
     `isAssetInUse` is kept with direct tests for a future cleanup.
Uncommitted files and ownership: none
Remaining work / risks / next action:
  - User opens PRs for both branches; review the fix branch before merging.
  - Unused image files now accumulate and count toward the ~300 MB cold backup image limit
    until the Later cleanup exists; that cleanup must use `isAssetInUse` and allow for text an
    open editor has not saved yet.
  - Not reviewed line by line: M9 A1, A3, A5, A6, B1–B10, and M10 translations (all covered by
    passing tests).
  - Open for the user: the M10 and M11 "Manual checklist" boxes are unchecked although both
    milestones are marked ☑.
Required Co-authored-by trailer(s): Co-authored-by: Claude <noreply@anthropic.com>
```
