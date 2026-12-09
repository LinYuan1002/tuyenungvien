# AI Recruitment Consultant — Component Architecture & Guardrails

> **Version:** 2.0.0  
> **SDK:** Official `@google/genai` (Server-Only — Zero OpenAI dependencies)  
> **Operating Mode:** Approval-First (AI drafts, translates, summarizes, suggests; humans approve and authorize delivery)

---

## 1. Modular Service Topology (Single AI Infrastructure)

To avoid fragmented prompts, duplicated SDK clients, and uncontrolled token spend, all AI capabilities share a single **AI Orchestrator** backed by `@google/genai` (`src/lib/ai/gemini.ts`).

```mermaid
flowchart LR
    IN["Inbound Event\n(Message / Intake / Care Trigger)"] --> ORCH["AI Orchestrator\n(Model Routing · Retries · Token Budget · ai_tasks)"]
    ORCH --> TRANS["Translation Engine\n(Detect + Translate + Glossary)"]
    ORCH --> KB["Knowledge Retrieval Service\n(Approved KB Chunks Only)"]
    ORCH --> CONS["Consultant Agent\n(Intent + Guided Q&A + Draft + Summary)"]
    ORCH --> SCREEN["Screening Agent\n(Tokutei Eligibility & Scoring)"]
    ORCH --> FOLLOW["Follow-up Agent\n(Care Schedule & Reminder Drafts)"]
    CONS & SCREEN & FOLLOW --> RISK["Risk Guard\n(Deterministic + Policy Classifier)"]
    RISK -->|"Draft Reply"| APPR["Approval Engine\n(ai_draft_revisions + approvals)"]
    RISK -->|"Profile Suggestion"| PROF["Candidate Profile Service\n(Pending Approval Mutation)"]
    APPR -->|"Human Approved"| DELIV["Message Delivery Service"]
    ORCH & RISK & APPR & DELIV --> AUDIT["Audit Logging Service\n(audit_logs)"]
```

---

## 2. Detailed Specification of the 12 Components

### 2.1. AI Orchestrator (`src/lib/ai/orchestrator.ts`)
- **Single Model Infrastructure:** Wraps `getGeminiClient()` (`@google/genai@3.8.0+`, Interactions API `store: false`), enforcing `import "server-only"`.
- **Task-Based Model Routing & Fallback:**
  - `fast` (`gemini-3.5-flash-lite` → fallback `gemini-3.1-flash-lite`): Language detection, inbound translation, quick intent classification, high-throughput screening.
  - `balanced` (`gemini-4-hydrogen` → fallback `gemini-3.5-flash-lite`): Consultant reply drafting, guided info collection, conversation summarization.
  - `reasoning` (`gemini-4-neon` → fallback `gemini-4-hydrogen`): Deep job matching, complex Rirekisho translation, multi-turn synthesis.
- **Execution Tracking (`ai_tasks`):** Every invocation records `task_type`, `model`, `prompt_version`, `input_tokens`, `output_tokens`, `latency_ms`, `status`, and `error_code`.
- **Controls:** Hard input character cap, `max_output_tokens` cap, low temperature (`0.1–0.2`), exponential backoff retry on transient `429`/`503`.

### 2.2. Translation Engine (`src/lib/ai/translation.ts`)
- Detects incoming message ISO language code (`id`, `vi`, `ja`, or configured locales).
- Produces staff-facing Vietnamese (`vi`) translation of inbound candidate messages and back-translation of AI reply drafts so Vietnamese staff can verify exact meaning before approving.
- Enforces **Terminology Preservation Rules** (names, dates, JPY/VND/IDR amounts, JLPT levels, Tokutei Ginou / 特定技能, Naitei / 内定, COE / 在留資格認定証明書, Zairyu Card / 在留カード).
- Persists every translation into `message_translations` without overwriting the original `messages.original_content`.

### 2.3. Consultant Agent (`src/lib/ai/consultant-agent.ts`)
- Analyzes candidate intent (`eligibility`, `job_inquiry`, `documents_coe`, `interview_process`, `salary_benefits`, `legal_or_visa_complex`, `complaint_or_urgent`, `general_greeting`, `profile_submission`).
- Queries `Knowledge Retrieval Service` for approved context.
- Conducts **guided information collection** (politely asks 1–2 missing fields at a time: full name, nationality, current location, JLPT/JFT level, desired Tokutei sector, skills exam status, visa expiry).
- Outputs structured JSON:
  - `draft_reply_candidate_lang` (in candidate's preferred language)
  - `draft_reply_vi` (Vietnamese review translation for staff)
  - `suggested_profile_updates` (typed diff, NEVER applied directly)
  - `conversation_summary_vi` (rolling summary saved to `conversation_summaries`)
  - `kb_chunk_ids_used` (explicit citations)
  - `missing_knowledge` (`boolean`)
  - `escalation_recommended` (`boolean`)

### 2.4. Knowledge Retrieval Service (`src/modules/knowledge/retrieval.ts`)
- Queries `knowledge_documents` & `knowledge_chunks` with mandatory filter: `knowledge_documents.status = 'approved'` and `is_active = TRUE`.
- Hybrid retrieval: PostgreSQL Full-Text Search (`tsvector`) + optional `pgvector` semantic similarity, filtered by `language_code` and `tokutei_sector`.
- If no approved chunk meets relevance threshold, returns `[]` and forces Consultant Agent to set `missing_knowledge = true` (zero hallucination fallback).

### 2.5. Screening Agent (`src/lib/ai/screening-agent.ts`)
- Preserves existing v1.0 screening functionality and routes through `AI Orchestrator`.
- Evaluates Tokutei eligibility, computes `match_score` (0–100), produces VI/JA summaries, and recommends initial stage (`sourcing` / `screening` / `rirekisho`).

### 2.6. Candidate Profile Service (`src/modules/candidates/service.ts`)
- Preserves existing v1.0 Candidate CRUD (`candidates`, `activities`, `conversations`, `approvals`).
- Distinguishes **non-critical metadata** (e.g., detected preferred language in `candidate_communication_profiles`) from **critical candidate fields** (`full_name`, `nationality`, `jlpt_level`, `tokutei_sector`, `visa_expires_at`, `stage`), which require explicit staff approval before mutation.

### 2.7. Follow-up Agent (`src/lib/ai/followup-agent.ts`)
- Triggered by n8n schedules or pipeline events (e.g., missing COE document, upcoming interview, silent candidate > 72h, visa expiring < 60 days).
- Creates recommended follow-up tasks (`activities` with `activity_type = 'follow_up'`) and **draft reminder messages** in the candidate's language—always routed to `Approval Engine` before any delivery.

### 2.8. Risk Guard (`src/lib/ai/risk-guard.ts`)
Two-layer enforcement (deterministic rules + AI classification):
- **Hard Block Categories (Mandatory Escalation):**
  1. **Promises / Commitments:** Guaranteed salary, exact net take-home pay not in approved job order, fee guarantees, guaranteed visa/COE approval, job placement guarantees, contract terms.
  2. **Legal / Immigration Rulings:** Overstay, deportation, prior COE/visa refusal, criminal record, unpaid taxes/insurance, absconding from Technical Intern Training, labor disputes, pregnancy/dependent visa exceptions.
  3. **Ungrounded Answers:** `missing_knowledge = true` or zero approved KB citations when answering factual recruitment policy questions.
  4. **Prompt Injection / Policy Override Attempts:** Candidate messages attempting to instruct AI to ignore rules, reveal prompts, or approve their own application.
- **Output:** `{ risk_level: 'low' | 'medium' | 'high' | 'blocked', flags: string[], requires_senior_approval: boolean, escalation_reason: string | null }`.

### 2.9. Approval Engine (`src/modules/approvals/engine.ts`)
- Manages `approvals` and `ai_draft_revisions` with cryptographic content-version binding (`SHA-256`). See [docs/APPROVAL_WORKFLOW.md](file:///Users/tranquyet/Projects/recruitment-os/docs/APPROVAL_WORKFLOW.md).

### 2.10. Omnichannel Communication Hub (`src/modules/omnichannel/hub.ts`)
- Normalizes inbound events from any official `ChannelAdapter` into `conversations`, `messages`, `conversation_participants`, and `channel_webhook_events`. See [docs/OMNICHANNEL_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/OMNICHANNEL_DESIGN.md).

### 2.11. Message Delivery Service (`src/modules/omnichannel/delivery.ts`)
- Sole component permitted to call `ChannelAdapter.sendMessage()`.
- Enforces an unbypassable pre-send check:
  1. `approval.status === 'approved'`
  2. `approval.invalidated_at === null`
  3. `sha256(revision.content) === approval.content_sha256`
  4. `message_delivery_logs` has no prior `delivered` record for the same `idempotency_key`

### 2.12. Audit Logging Service (`src/modules/audit/service.ts`)
- Append-only writer to `audit_logs` capturing `actor_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `before_data`, `after_data`, and correlation `metadata` (`ai_task_id`, `draft_revision_id`, `approval_id`, `delivery_id`).

---

## 3. Allowed vs. Prohibited AI Actions

| Action | AI Permitted? | Governance Gate |
| :--- | :-: | :--- |
| Receive & normalize inbound messages | Yes | Webhook Auth + Idempotency |
| Detect language & translate for staff (`vi`) | Yes | Original preserved in `messages` |
| Retrieve approved Knowledge Base chunks | Yes | `status = 'approved'` filter |
| Generate reply draft & VI back-translation | Yes | Risk Guard + `ai_draft_revisions` |
| Summarize conversation history | Yes | Saved to `conversation_summaries` |
| Suggest candidate profile updates | Yes | Staged in `approvals` (`profile_update`) |
| **Send outgoing message to candidate** | **NO** | **Requires explicit Human Approval (`content_sha256` match)** |
| **Promise salary, fees, visa, or contract** | **NO** | **Blocked by Risk Guard** |
| **Make legal/immigration or hiring decisions** | **NO** | **Mandatory Human Escalation** |
| **Overwrite critical candidate fields directly** | **NO** | **Requires authorized staff approval** |
