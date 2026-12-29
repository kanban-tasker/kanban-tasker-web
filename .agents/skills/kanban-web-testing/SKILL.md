---
name: kanban-web-testing
description: Select and run local React web client regression checks for sign-in, workspace access, Billing visibility, task saves, date handling or responsive layouts. Use when changing or reviewing these flows.
---

# Test the Kanban web client

Follow [the architecture](../../../docs/architecture.md) and [local setup](../../../docs/development.md). Work from the repository root with Node 24 and Corepack. On a fresh checkout run `corepack yarn install --immutable`. Use disposable Chromium profiles, fictional users and the [loopback fixture](../../../tests/support/playwright.ts).

## Reproduce the failure

Add a focused regression case. Run the matching command before and after the fix.

- For access and checkout, run `corepack yarn test:browser tests/browser/account/optionalCommerce.test.ts tests/browser/account/independentCatalog.test.ts`. Delay the overview, change accounts and retry. Check that protected reads wait, disabled Billing hides offers and credits, and a stale catalog or checkout return cannot unlock a workspace.
- For task edits, run `corepack yarn test:browser tests/browser/tasks/taskChecklistSave.test.ts`. Lose a response after a confirmed step. Check that acknowledged saves persist and retry never duplicates a step.
- For dates, run `corepack yarn vitest run tests/unit/tasks/taskDue.test.ts`. Keep all-day dates on the same calendar day across zones. Check timed deadlines around midnight and daylight saving changes.
- For startup, check sign-in, reload, sign-out and a second tab. Exercise Today in compact and detailed views on a narrow screen. Check keyboard focus after closing a dialog.

## Verify and report

Run [the full checks](../../../CONTRIBUTING.md) with Chromium installed. Include `corepack yarn test:scale` for paging or large-list changes. Use a disposable API fixture for integration checks that write data.

Record test commands, counts, browser, relevant access profile and untested cases. Separate simulated checkout and notification behavior from real delivery. Keep cookies, personal records and raw traces out of reports.
