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

Never commit to `main` directly. Work on a branch and open a PR against `main` on Laakdal/playwright-extension. This repo is a standalone fork: nothing is ever pushed or merged into microsoft/playwright.

Semantic commit messages: `label(scope): description`. Labels: `fix`, `feat`, `chore`, `docs`, `test`, `devops`.

PRs are squash-merged: the PR title becomes the commit title on `main`, with ` (#N)` appended by GitHub, and the PR description becomes its body. So write the PR title in the same `label(scope): description` form. When the PR resolves an issue, put `Fixes #N` in the PR description.

PR description: use pstack's "Opening a PR" format and its `technical-writing` style. Because the description becomes the commit body on `main`, keep it short: `## Why`, `## What changed`, `## Verification`, and other headings only when they carry something. No screenshots or diagrams in the description; put those in a PR comment.

## Agent skills

### Issue tracker

Issues and pull requests live on GitHub at Laakdal/playwright-extension. Pass `-R Laakdal/playwright-extension` on every `gh` command, and never open issues or PRs against microsoft/playwright. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
