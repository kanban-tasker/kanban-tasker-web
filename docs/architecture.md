# Kanban web client architecture

[Agent guidance](../AGENTS.md) · [Development](development.md) · [Configuration](configuration.md) · [Hosting](hosting.md)

The browser renders Today, Boards and the other [workspace views](../src/features). The Kanban API owns membership, access decisions and storage. An operator can choose an authentication provider independently of Billing.

## Startup and access

1. [Configuration](../src/config/env.ts) reads public runtime settings and build defaults. [The entry point](../src/main.tsx) handles the Microsoft callback before [the application](../src/App.tsx) renders its routes.
2. [The session controller](../src/features/auth/browserSessionController.ts) coordinates login, restoration and tab changes. [The API client](../src/services/kanbanApi.ts) uses browser credentials and adds `X-Kanban-Csrf` to authenticated writes. Keep session state scoped to the right installation and account.
3. The app checks server access before fetching workspace content. The [independent catalog](../src/features/billing/independentCatalog.ts) describes offers. Only effective permissions grant access. When Billing is disabled, account settings remain available while payment controls disappear. See [account behavior](development.md#account-and-plan-behavior) for checkout returns and unavailable responses.

## Following a task edit

[Task models](../src/models/kanban.ts) carry the server identities used by the views. [The checklist hook](../src/hooks/useTaskSteps.ts) pages through steps for a workspace and task. [The agenda coordinator](../src/features/agenda/AgendaChecklistCoordinator.ts) shares updates across visible rows and keeps submitted work alive as rows scroll out of view.

[The save routine](../src/services/saveTaskChecklist.ts) confirms the task identity before adding steps. It records each successful step before moving on. If the response is lost, reconcile the uncertain write before retrying so the user cannot create a duplicate. [The drawer regression test](../tests/browser/tasks/taskChecklistSave.test.ts) exercises this boundary.

## Notifications

[The push worker](../public/push-sw.js) runs separately from the page. A browser fixture can check navigation and permission handling. Delivery also depends on the API, browser permission and a registered worker. Record delivery separately from UI results.
