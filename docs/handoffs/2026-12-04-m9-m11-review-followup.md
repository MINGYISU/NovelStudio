# Handoff: independent review of M9–M11 (first pass)

```text
Task / requirement IDs: Follow-up review of M9 (review fixes), M10 (I18N-01..10), M11 (IMG-01..14, IMG-20..23, COLD-09)
Contributing tool(s): Claude Code (planning/review sessions, Oct 20 – Dec 4, 2026)
Branch / worktree: main, single worktree
Base and latest commit: f5946c0 (docs: share coding-agent context and attribution rules)
Status: first pass done (A2, A4, B6, M11 asset safety) — no blocking findings; remaining M9 items not read line by line
Changed files and behavior: docs only — ROADMAP line 23 reworded (M9 done; set a cold backup folder first), this note
Decisions and documentation updated: none
Checks run and results (Dec 4, f5946c0, temp NOVEL_DATA_DIR): typecheck pass, lint pass,
  868/868 unit/API tests, 90/90 E2E tests.
Minor findings (not fixed): a damaged map's cold backup carries only the readable part (warned);
  map viewport keys are not checked for unknown keys; a header image that also sits in not-yet-saved
  text can be deleted when the header is removed (narrow window, ~1 s).
Uncommitted files and ownership: this file, Claude Code
Remaining work / risks / next action:
  - M9, M10 and M11 were built by other agents and marked ☑ in the roadmap, but no second
    tool has reviewed them against the PRD and data-safety rules.
  - Highest-risk items to review first:
      * M9 A2 — nested-quote flattening / a section must never become unsaveable; rejected
        save shows a persistent message (ED-02/04/05, ED-12).
      * M9 A4 — only the server applies a pending hot-backup restore; CLI scripts must not (HOT-02).
      * M9 B6 — map data this version cannot fully read makes the map read-only (MAP-08).
  - Then M11 asset handling (COLD-09 round-trip, untrusted image bytes) and the remaining M9 items.
  - Reviewer reports findings before changing implementation (AGENT_WORKFLOW "Commit and review").
  - Open roadmap questions (for the user): ROADMAP line 23 "Finish M9 before writing real
    chapters" is stale now that M9 is ☑; the M10 and M11 "Manual checklist" boxes are unchecked
    although both milestones are marked ☑.
Required Co-authored-by trailer(s): Co-authored-by: Claude Code <claude-code@agents.invalid>
```
