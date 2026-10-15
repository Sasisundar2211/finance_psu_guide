# Finance PSU Guide — Build Contract Index

## 1. Purpose

`docs/canonical/` is the single build contract for future implementation of Finance PSU Guide (`financepsuguide.com`).

It records:
- the product as it is in production;
- what is built but switched off;
- what awaits a decision or an external acceptance;
- what is planned.

Each item carries exactly one status (§4).

A senior developer SHALL be able to implement any approved item from these documents alone, without chat history.

**Baseline:** `main` = `b13e91d` = tag `finance-psu-production-rc7`, live as Cloudflare Pages deployment `eea5caa1`.
- Production rollback target: `e53f4249` (RC6.2 `a4fa24d`).
- Neon production migration ledger: 17/17 (files 0001–0005, 0007–0018).

## 2. Documents

### 2.1 The six authoritative build-contract documents

| # | Document | Authoritative for |
|---|---|---|
| 1 | [PRD.md](PRD.md) | Product purpose, roles, modules, requirement status, acceptance criteria, exclusions |
| 2 | [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) | Production stack, providers, secrets, environments, security controls, operations |
| 3 | [APPLICATION_FLOW.md](APPLICATION_FLOW.md) | Page/action flows, route/state table, API inventory |
| 4 | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Approved palette, tokens, components, accessibility rules |
| 5 | [BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md) | Actual Neon schema, RLS, grants, functions, permission matrix |
| 6 | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Release status buckets and workstreams with gates |

### 2.2 Supporting control documents

| Document | Role |
|---|---|
| [SOURCE_AUDIT.md](SOURCE_AUDIT.md) | Currency of every legacy source |
| [CONFLICT_REGISTER.md](CONFLICT_REGISTER.md) | Every contradiction and its resolution path |
| [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md) | REQ ↔ PRD ↔ flow ↔ tech ↔ data ↔ security ↔ tests ↔ status ↔ decisions |

### 2.3 Relationship to legacy documents

- The legacy documents `docs/REQUIREMENTS.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `DATA_MODEL.md`, `API.md`, `SECURITY.md`, `DEPLOYMENT.md` and `TESTING.md` are retained unchanged.
- `REQUIREMENTS.md` remains the origin of REQ IDs and their acceptance text.
- `DECISIONS.md` remains the decision ledger.
- Where a legacy document contradicts this set, the conflict is listed in [CONFLICT_REGISTER.md](CONFLICT_REGISTER.md), and this set states the canonical position.

## 3. Source precedence

These rules apply only where there is no unresolved contradiction:

1. Explicit latest client/owner decisions (DECISIONS.md entries tagged client- or owner-originated).
2. Current production behaviour verified by code, configuration or evidence.
3. Later DECISIONS.md entries that explicitly supersede earlier entries.
4. Current REQUIREMENTS.md acceptance criteria.
5. Current SECURITY / API / DATA_MODEL / DEPLOYMENT / TESTING contracts.
6. Older architecture and history.
7. Invoice and workflow wording, where still applicable.

**Handling disagreements and approvals:**
- An engineering preference MUST NOT override a client decision.
- If two sources at the same or adjacent top level disagree, the item is `OPEN_DECISION` and is recorded in the conflict register.
- A client decision that is not yet in production is canonical for future work and is marked `PENDING_RELEASE` in the conflict register, for example D43 against production's D15 behaviour.
- Decisions that exist only on unmerged branches (D39–D44) are recorded as pending. They are not current production behaviour.

## 4. Status vocabulary

Every requirement and feature carries exactly one of:

| Status | Meaning |
|---|---|
| `IMPLEMENTED` | In production (`main` = live release) and meeting its acceptance criteria, with evidence |
| `IMPLEMENTED_DISABLED` | Code is in production but deliberately switched off or fail-closed, by flag, revoked grant or absent secret |
| `PENDING_EXTERNAL_ACCEPTANCE` | Built; acceptance depends on an external party or account (client account test, provider test, live payment) |
| `PENDING_CLIENT_APPROVAL` | Built or designed; the client must approve scope, vendor, wording or cost before release |
| `PLANNED` | Approved for future work; not in production (including client decisions built only on unmerged branches) |
| `OUT_OF_SCOPE` | Explicitly excluded; requires a new REQ ID plus approval to change |
| `SUPERSEDED` | Replaced by a later decision; MUST NOT be implemented |
| `OPEN_DECISION` | Two authoritative sources disagree, or the scope is undecided; implementation is blocked |

**Banned without one of the statuses above:** "ready", "mostly done", "should work", "production ready", "live-ready".

**Conflict rows** use the separate state set defined in [CONFLICT_REGISTER.md](CONFLICT_REGISTER.md) (`OPEN`, `OPEN_DECISION`, `PENDING_RELEASE`, `RESOLVED_BY_DECISION`).

## 5. Identifier conventions

### 5.1 Requirements

| Pattern | Use |
|---|---|
| `REQ-<AREA>-<NN>` | Existing areas: `WEB`, `DASH`, `COURSE`, `ACC`, `MOCK`, `PAY`, `OPS`, `PAPERS`, `CMS`, `ANALYTICS`, `SUPPORT` (branch-only) |
| `NFR-<NN>` | Non-functional requirements |
| `CL-<NN>` | Client owner-CMS acceptance rows (history) |

- New REQ IDs are assigned only in `docs/REQUIREMENTS.md`, with the approving decision referenced, and are then added to [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md).
- IDs are never reused or renumbered. A removed requirement becomes `SUPERSEDED` or `OUT_OF_SCOPE`.
- These canonical documents do not create REQ IDs. Where a feature has no REQ ID (email forwarding, legal pages, announcements), it is listed as a traceability gap.

### 5.2 Decisions

| Pattern | Use |
|---|---|
| `D<N>` | Top-level decisions, appended in order in `docs/DECISIONS.md` |
| `D<N>.<n>` / `D<N>-<n>` | Sub-decisions (both styles exist; keep the parent's style) |

- A decision number reserved on an unmerged branch (D39–D44) MUST NOT be reused.
- Merges of parallel branches append in numeric order.

### 5.3 Conflicts and workstreams

| Pattern | Use |
|---|---|
| `CR-<NN>` | [CONFLICT_REGISTER.md](CONFLICT_REGISTER.md) |
| `WS-<N>` | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) |

## 6. Superseded material

- Superseded text is retained in legacy documents for history. It is never deleted, and DECISIONS.md history is never rewritten.
- Superseded text MUST NOT be used as a requirement, an implementation instruction, or "inspiration" for an unrelated detail. This explicitly covers:
  - Django/OCI/Docker/Nginx/SSH production instructions;
  - Supabase mechanisms;
  - the rejected Fastify/Node and Next.js/Vercel drafts (D1);
  - the D29 Drive importer;
  - D7 numeric load targets;
  - D15 printing once D43 is released.
- A canonical document that relies on a legacy section cites both the section and the superseding decision.

## 7. OPEN_DECISION blocks implementation

- No code, migration, configuration or production change may be made for an item, or for the part of an item, that is `OPEN_DECISION` or that depends on an open `CR-*` row with "Owner decision required = yes".
- Allowed work while blocked:
  - documentation;
  - read-only investigation;
  - writing the decision request.
- The block is lifted only by a DECISIONS.md entry that references the CR ID. The CR row then moves to `RESOLVED_BY_DECISION` or `PENDING_RELEASE`.

## 8. Change control

1. Any change to scope, behaviour, schema, security posture, provider or cost requires a DECISIONS.md entry (client/owner-originated where it touches scope, vendor, cost, legal wording or personal data).
2. The canonical documents are updated in the same change set as the decision, or in the change set that implements it. [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md) is updated in the same commit.
3. Schema changes require a numbered migration, a rollback file, SQL tests, and a production approval recorded as a decision. Documentation alone is never enough.
4. Status changes to `IMPLEMENTED` require evidence: test results plus the hosted/production check named in the PRD acceptance criteria. Per `tasks/lessons.md`, a flow passes only when driven through the real page.
5. Commits are scoped: `git add <explicit paths>` only (never `git add .`). Commits are gated on a secret scan. No secrets, tokens or personal data are written to docs, logs, fixtures or evidence.
6. Production changes follow the operator procedure in [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) §9. Production is never changed from a feature branch.

## 9. Build Contract Gate

CODE MAY START only when:

- [ ] requirement exists (REQ ID in `docs/REQUIREMENTS.md`, or an approved D-entry naming the scope)
- [ ] acceptance criteria exist (testable, in [PRD.md](PRD.md))
- [ ] affected roles identified (anonymous, student, entitled student, owner, service role)
- [ ] application flow exists ([APPLICATION_FLOW.md](APPLICATION_FLOW.md): start, action, auth, server action, success, failure, security note)
- [ ] API/data impact exists ([BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md) entities, grants, functions; [APPLICATION_FLOW.md](APPLICATION_FLOW.md) §9 routes)
- [ ] security/privacy impact reviewed (authorization server-side, cache class, RLS/grants, personal data, privacy wording)
- [ ] design behavior specified ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md); no new colours without owner approval)
- [ ] migration/rollback plan exists if needed (numbered migration, `.down.sql`, rehearsal on a copy)
- [ ] test plan exists (unit/SQL/browser/hosted, named in [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md))
- [ ] owner/client decision recorded where required (no open `CR-*` with owner decision = yes for this scope)

**Release gate:** RELEASE MAY PROCEED only when, in addition:

- [ ] full test gate green
- [ ] cms-dev hosted check green
- [ ] backup + rehearsal done if migrations are included
- [ ] rollback target recorded
- [ ] evidence committed (redacted)
