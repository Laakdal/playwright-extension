# AGENTS.md

## Code style

Match the conventions of the surrounding code, inherited from Playwright's `packages/extension`. Where a skill's style rules (such as pstack's TypeScript or comment rules) conflict with existing code, the existing code wins.

Run `npm run eslint` after editing `.ts`/`.tsx` files; it must pass.

License headers: new files use the header in `utils/copyright.js` (Laakdal); never copy the Microsoft header into a new file. Files inherited from Playwright keep their Microsoft line; when you substantially change one, add ` * Copyright (c) Laakdal.` on the line below it.

Member naming in exported classes (from Playwright):
- `private _method()`: used only inside the class
- `_method()` (no `private`): used by other code in the same file, not outside it
- `method()`: used from other files

Non-exported classes have no naming convention.

## Commits

This is a one-person repo: commit straight to `main` and push. Do not open pull requests, even when a skill's workflow says to. This repo is a standalone fork: nothing is ever pushed or merged into microsoft/playwright.

Commit messages: one line, a plain imperative sentence that says what changed, such as `Keep clients out of the extension's own pages`. No `fix:`, `chore:` or other type labels. Add a short body, in pstack's `technical-writing` style, only when the reason for the change is not obvious from the line. When a commit resolves an issue, end the line with `(fixes #N)`.

## Agent skills

### Issue tracker

Issues live on GitHub at Laakdal/playwright-extension. Pass `-R Laakdal/playwright-extension` on every `gh` command, and never open issues or PRs against microsoft/playwright. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
