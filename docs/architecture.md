# TaskFlow AI architecture

## Phase boundary

Phases 1-9 deliver the web/API foundation, persistence and authentication, versioned workflow management, AI planning, the safe tool registry, durable workflow execution, multi-agent orchestration, human approvals, and Redis/Celery scheduling. Phase 11 adds the authenticated React/TypeScript workspace UI. Phase 12 adds persisted realtime execution events and live monitoring; external connectors remain deferred.
Phase 10 adds owner-isolated workflow memory, execution and step context, agent conversation context, user-configurable retention and size limits, sensitive-context rejection, expiration, and cleanup.

## Component boundaries

| Component | Responsibility | Implemented status |
| --- | --- | --- |
| API and authentication | Versioned HTTP interface, request/response validation, identity and authorization | FastAPI app, `/api/v1`, Argon2 passwords, JWT access tokens, rotating opaque refresh tokens, and current-user/profile routes |
| Workflow management | Workflow definitions, revisions, validation, and persistence | Authenticated user-scoped CRUD, archive, safe delete, duplicate, publish, and paginated version history |
| AI planning | Turn user intent into a proposed structured workflow | LangGraph intent, planning, validation, dependency analysis, compilation, error handling; drafts are persisted unpublished using available registry tools |
| Agent orchestration | Coordinate bounded agent roles and handoffs | Deferred |
| Tool registry | Define tool contracts, permissions, risk, availability, and bounded execution | Seven safe built-ins, JSON Schema validation, permission checks, async timeouts, result normalization, audit hashes, and per-user execution records |
| Tool integrations | Provide adapters to external services | Email, messaging, CRM, webhooks, external APIs, and document storage are declared as unavailable; adapter protocols are extension points only |
| Execution engine | Run validated workflow steps, branches, retries, and cancellation | Published-version execution with durable step checkpoints, dependency scheduling, restricted conditions, registered-tool dispatch, timeouts, retries, failure branches, cancellation, idempotency, history, and stale-run recovery; manual runs are queued to Celery |
| Multi-agent orchestration | Coordinate planning, research, task, validation, and review handoffs | LangGraph coordinator state, typed agent inputs/outputs, bounded iteration and timeout controls, explicit handoffs, central-engine-only task dispatch, trace data, and agent audit records |
| Background workers | Isolate long-running work from API requests | Celery Redis-backed workflow workers and schedule polling, persisted background job records, stable idempotency keys, cancellation integration, and worker health probes |
| Workflow memory | Provide bounded, owner-isolated execution context | Workflow variables, execution and step context, agent conversation context, prior-step retrieval, configurable retention and size limits, sensitive-value rejection, and cleanup |
| Approval management | Store approval requests and enforce sensitive-action gates | Approval steps persist a checkpoint and pause the execution; owners can approve or reject through the API |
| Realtime events | Publish execution and approval state changes to clients | Persisted, owner-scoped lifecycle events delivered through authenticated SSE with ordered replay and `Last-Event-ID` reconnection |
| Data and infrastructure | PostgreSQL persistence and Redis-backed coordination/cache | PostgreSQL schema via Alembic; Redis-backed authentication rate limiting |
| Frontend | Browser application, routes, reusable UI, and API access | Authenticated dashboard, workflow library and React Flow builder, AI draft review, execution history/details, approvals, schedules, tool catalog, profile settings, and responsive navigation |

## Architecture diagram

```mermaid
flowchart LR
    User[User] --> Web[React frontend]
    Web -->|HTTPS /api/v1| API[FastAPI API]
    API --> Auth[Authentication and permissions]
    API --> Workflow[Workflow management]
    Workflow --> Planner[AI planning]
    Planner --> Registry[Available tool catalog]
    API --> ToolExec[Standalone tool execution]
    ToolExec --> Registry
    ToolExec --> ToolAudit[Execution records and audit hashes]
    Planner --> Orchestrator[Agent orchestration]
    Orchestrator --> Tools[Allowlisted tool integrations]
    Workflow --> Engine[Bounded workflow execution engine]
    Engine --> ToolExec
    Engine --> Approval[Approval management]
    Engine --> Workers[Background workers]
    Engine --> Events[Realtime events]
    API --> Repos[Repositories]
    Workflow --> Repos
    Engine --> Repos
    Repos --> PostgreSQL[(PostgreSQL)]
    API --> Redis[(Redis)]
    Workers --> Redis
    Workers --> Tools
    Events --> Web
```

The event stream replays persisted lifecycle events over authenticated SSE and emits worker transitions as they commit; clients reconnect with the last event ID. Event schemas contain identifiers and status metadata only, not trigger data, tool inputs/outputs, or error messages.

## Phase 11 frontend contract

The browser uses bearer access tokens in memory and the backend's HttpOnly refresh cookie for session restoration. Protected routes use the `/api/v1` auth, user, workflow, planning, execution, approval, schedule, tool-catalog, and event-stream endpoints. Workflow definitions and lifecycle actions remain backend-authoritative; generated plans are shown as drafts for review before publication.

The visual editor maps Agent task to an available safe-tool action and Validation to a condition branch. End is a canvas-only marker. The current backend workflow-step schema persists action, condition, approval, delay, and notification steps only, so the UI does not claim that agent orchestration, validation as a distinct runtime type, or explicit end nodes are executable workflow steps. The integrations page shows registry availability without offering a fake connector setup flow; no connector configuration API exists yet.

## Dependency and safety rules

- The API owns transport concerns; domain services should not depend on FastAPI request objects.
- Workflow definitions and their validation are separate from planning and execution.
- Planner output is data, never executable code. Execution must dispatch only registered tools with validated inputs.
- Approval policy is enforced by the execution boundary before sensitive external side effects.
- Persist user ownership on workflow and execution records; every repository query must scope by authenticated user.
- Background jobs should use stable execution IDs, idempotency controls, bounded retries, timeouts, and cancellation.
- External document and tool output is untrusted input. Keep it separate from system instructions and validate it before use.
- Secrets belong in a managed secret store in deployed environments; `.env` is local-only and ignored by Git.
- Production must set an explicit JWT signing secret of at least 32 bytes and enable secure refresh cookies.
- Store only a one-way SHA-256 digest of refresh tokens; refresh tokens are high-entropy random values rotated atomically and revoked per session.
- Access tokens are short-lived and checked against their active database session so logout invalidates outstanding access tokens.
- Authentication rate limits use Redis and fail closed when the limiter is unavailable.
- Workflow versions are snapshots; audit records are append-only and intentionally have no update timestamp.
- Every workflow update creates a new validated version snapshot. Publishing marks the current snapshot immutable; later updates create a new draft version rather than editing a published version.
- Workflow reads and mutations are scoped by the authenticated owner. Executions are constrained to the owning workflow and one of its versions at the database level.
- Workflow deletion is restricted to unpublished workflows with no execution history; archived workflows remain recoverable.
- The planner receives only the runtime registry's available tool metadata and JSON schemas; it cannot dispatch tools or execute workflows.
- LLM output is Pydantic-validated, checked against registry schemas and workflow graph rules, then stored as an unpublished version with its source request and provider provenance for human review.
- Planning providers are configured explicitly (OpenAI or Anthropic); missing credentials fail closed. Mock providers exist only in tests.
- Tool invocation is authenticated, permission-checked, schema-validated, timeout-bounded, and normalized against the registered output schema. Tool execution history and audit logs retain hashes and status metadata, not raw arguments or results.
- Built-in tool permissions are seeded for registered safe tools. External connector metadata is unavailable by default, with no configured adapter or live side effect.
- Workflow execution is allowed only for a published, non-archived workflow and uses the immutable published version even when a newer draft exists. Start, history, detail, approval, and cancellation operations are owner-scoped.
- Execution starts accept an optional owner-scoped idempotency key. Step input/output, attempts, errors, branch outcomes, and approval checkpoints are persisted. Conditions use a restricted reference-and-JSON-literal grammar; no `eval`, generated code, shell execution, or unregistered tool dispatch is available.
- The runner caps active execution time at five minutes and registered tool dispatch at 60 seconds. Manual executions are persisted before Celery dispatch; delay/retry waits refresh execution heartbeats. Startup recovery fails queued/running records stale for 90 seconds, marks an uncertain running step failed, and does not replay it; stale cancelled executions with an in-flight step are reconciled as cancelled without replay. Approval-paused executions remain resumable.
- Lifecycle events are append-only and committed with their corresponding workflow, execution, approval, or step transition. Writers lock the owning workflow row before event insertion so concurrent transactions cannot commit sequence IDs out of replay order. SSE access verifies workflow ownership at connection time and every replay query is owner-scoped; stream connections rotate after 60 seconds and replay by increasing event ID.
- Cancellation prevents future steps and interrupts delay/retry waits. A tool call already in progress may finish before the runner observes cancellation; future integrations must provide their own idempotency/compensation policy for side effects.
- Document extraction accepts only base64-encoded user-provided UTF-8 TXT, Markdown, CSV, and JSON files, with a 5 MiB decoded limit; no filesystem paths or arbitrary code are accepted.
- `notification.draft` stores an owner-scoped draft only. It does not send email or messaging.
- Database access should be hidden behind repositories/services, with schema changes introduced through Alembic migrations.

## Phase 1 runtime layout

```text
Browser
  └── Nginx (frontend container)
        ├── static React application
        └── /api/* reverse proxy → FastAPI
                                  ├── SQLAlchemy sessions → PostgreSQL
                                  ├── Authentication/session checks → PostgreSQL
                                  └── Rate limits and readiness probe → Redis
```
