# Approval Workflow — Approval-First Governance & Content Binding

> **Version:** 2.0.0  
> **Core Invariant:** No AI-generated message or critical candidate profile mutation may ever be delivered or committed without an explicit, valid, non-invalidated human approval bound to the exact `SHA-256` content version.

---

## 1. Approval State Machine

```mermaid
stateDiagram-v2
    [*] --> draft_created : AI Orchestrator creates ai_draft_revisions (v1, content_sha256)
    draft_created --> blocked_escalation : Risk Guard = blocked (legal/promise/injection)
    draft_created --> pending_approval : Risk Guard = low / medium / high

    blocked_escalation --> pending_approval : Staff writes/edits compliant revision (v2)
    blocked_escalation --> rejected : Staff rejects & handles manually

    pending_approval --> approved : Authorized reviewer approves exact content_sha256
    pending_approval --> rejected : Reviewer rejects draft
    pending_approval --> superseded : Staff edits draft before approval -> creates v(N+1)

    approved --> invalidated : ANY edit after approval -> creates v(N+1) & invalidates prior approval
    approved --> expired : Approval TTL exceeded (e.g., 24h) before delivery
    approved --> delivering : Message Delivery Service verifies hash & lock

    invalidated --> pending_approval : New revision v(N+1) enters approval queue
    delivering --> delivered : ChannelAdapter confirms send (message_delivery_logs)
    delivering --> delivery_failed : Provider error (retryable without re-approval ONLY if hash unchanged)
    delivery_failed --> delivering : Retry delivery (same verified revision)
    delivered --> [*]
    rejected --> [*]
```

---

## 2. Cryptographic Content-Version Binding Rules

To guarantee that an approved message can **never** be silently altered before sending:

1. **Canonical Hash Computation (`src/modules/approvals/hash.ts`):**
   ```text
   content_sha256 = SHA256(
     canonicalJSON({
       conversation_id,
       candidate_id,
       draft_kind,
       target_language,
       draft_content,
       suggested_payload
     })
   )
   ```
2. **Immutable Revisions (`ai_draft_revisions`):**
   - `ai_draft_revisions` rows are **append-only** (no `UPDATE` on `draft_content` or `content_sha256`).
   - Editing a draft ALWAYS inserts a new row with `version_number = prev + 1` and `parent_revision_id = prev.id`.
3. **Automatic Invalidation on Post-Approval Edit:**
   - When a new revision is created for a `trigger_message_id` / `draft_kind` that already had an `approved` record in `approvals`, a transactional server operation (backed by DB trigger or RPC) immediately updates the prior approval:
     - `status = 'invalidated'`
     - `invalidated_at = NOW()`
     - `invalidation_reason = 'Edited after approval (superseded by revision vN)'`
   - An immutable `APPROVAL_INVALIDATED` entry is written to `audit_logs`.
4. **Delivery Gate Verification (`MessageDeliveryService`):**
   Before calling any `ChannelAdapter.sendMessage()`, the server executes an atomic verification:
   - Approval row exists and `status === 'approved'`
   - `invalidated_at IS NULL`
   - `decided_by IS NOT NULL` (must be a real `profiles.id` with active status)
   - Recomputed `SHA-256(revision)` === `approval.content_sha256`
   - If ANY check fails → hard abort (`403 APPROVAL_REQUIRED` or `409 APPROVAL_INVALIDATED`) and log `DELIVERY_BLOCKED_UNAPPROVED` to `audit_logs`.

---

## 3. Approval Scopes & Role Authority

| Approval Type (`approvals.approval_type`) | Trigger Source | Who Can Request | Who Can Approve |
| :--- | :--- | :--- | :--- |
| `outbound_reply` (Risk: `low` / `medium`) | Consultant / Follow-up Agent | AI / `recruiter` / `doc_specialist` | `admin`, `manager`, assigned `recruiter` *(configurable policy)* |
| `outbound_reply` (Risk: `high` / escalated) | Risk Guard escalation | AI / `recruiter` | **`admin` or `manager` ONLY** |
| `profile_update` (Critical fields) | Consultant Agent extraction | AI / `recruiter` | `admin`, `manager`, `recruiter` (with diff review) |
| `rirekisho_release` / `employer_submission` | Pipeline transition | `recruiter` / `doc_specialist` | `admin`, `manager` |
| `naitei_offer` / `coe_submission` | Pipeline / Visa checklist | `recruiter` / `doc_specialist` | `admin`, `manager` |
| `candidate_deletion` | Candidate Management | `recruiter` / `doc_specialist` | `admin`, `manager` |

---

## 4. Approval Center API Boundaries

| Endpoint | Method | Behavior |
| :--- | :---: | :--- |
| `/api/approvals` | `GET` | List approvals filtered by `status`, `approval_type`, `risk_level`, `language` |
| `/api/drafts/[id]/revisions` | `POST` | Create new edited revision `v(N+1)`, re-translate to VI/target language, run Risk Guard, and invalidate prior approvals |
| `/api/approvals/[id]/approve` | `POST` | Requires `{ expected_content_sha256, decision_notes? }`; rejects if hash mismatch (`409 STALE_REVISION`) |
| `/api/approvals/[id]/reject` | `POST` | Marks approval `rejected` with mandatory `decision_notes` |
| `/api/messages/[id]/deliver` | `POST` | Dispatches approved revision via `MessageDeliveryService`; never accepts raw unapproved text |

---

## 5. Acceptance Criteria (Non-Bypassable Invariants)
- **Test A (No Autonomous Send):** Inbound message creates a draft with `status = 'pending_approval'`; zero rows exist in `message_delivery_logs`.
- **Test B (Edit Invalidates Approval):** Approve v1 → edit draft to v2 → verify v1 approval transitions to `invalidated` → attempt to deliver v1 fails with `409 APPROVAL_INVALIDATED`.
- **Test C (Tampered Content Blocked):** Attempt to approve with stale `expected_content_sha256` fails with `409 STALE_REVISION`.
- **Test D (RBAC Separation):** `viewer` cannot approve; `recruiter` cannot approve `high`-risk legal escalations or `candidate_deletion`.
