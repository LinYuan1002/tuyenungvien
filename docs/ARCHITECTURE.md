# System Architecture — Recruitment OS v2.0 (AI Recruitment Consultant)

> **Version:** 2.0.0 (Architecture Upgrade — Pending Approval)  
> **Date:** 2026-12-08  
> **Role:** CTO & Senior Software Architect  
> **Fixed Stack (Do Not Replace):** Next.js App Router · TypeScript · Supabase PostgreSQL · Supabase Auth · Google Gemini API (`@google/genai`) · n8n · Vercel

---

## 1. Executive Summary & Architectural Shift (v1.0 → v2.0)

Recruitment OS v1.0 established the core Tokutei Ginou (特定技能) SaaS dashboard, Candidate Management (8-tab detail view), Supabase schema with RLS/RBAC, Gemini Interactions API integration, and n8n Candidate Intake automation.

**Recruitment OS v2.0** upgrades the platform into an **Approval-First, Multilingual AI Recruitment Consultant & Omnichannel Communication Hub** designed for cross-border Tokutei recruitment (prioritizing **Bahasa Indonesia (`id`)**, **Vietnamese (`vi`)**, and **Japanese (`ja`)**, extensible via configuration).

### Non-Negotiable Architectural Principles
1. **Approval-First (Zero Autonomous Outbound Messaging):** AI generates drafts, translations, summaries, and profile-update suggestions, but **NEVER** sends an outgoing message or mutates critical candidate data without explicit human approval bound to an exact content version hash (`SHA-256`).
2. **Modular Services, Single AI Infrastructure:** All AI capabilities run through a single **AI Orchestrator** backed by `@google/genai` (zero OpenAI dependencies, zero redundant model clients).
3. **Config-Driven Multilinguality:** Language behavior (`id`, `vi`, `ja`, and future locales) is driven by configuration tables and prompt templates—never hardcoded `if (lang === 'id')` branches.
4. **Official-API-Only Omnichannel Hub:** Every messaging channel plugs into a unified `ChannelAdapter` contract using official vendor APIs only. **Website Chat** is implemented first; WhatsApp, Messenger, Instagram, Zalo OA, and Telegram are staged behind adapters.
5. **Non-Destructive Database Evolution:** Preserve all 9 existing tables (`profiles`, `candidates`, `job_orders`, `applications`, `documents`, `conversations`, `activities`, `approvals`, `audit_logs`) and extend cleanly via additive migrations without dropping production data.

---

## 2. High-Level System Architecture (v2.0)

```mermaid
flowchart TB
    subgraph Channels["1. Omnichannel Edge (Official APIs Only)"]
        WEB["Website Chat Widget\n(Phase 1 Implementation)"]
        WA["WhatsApp Business Cloud API\n(Adapter Ready)"]
        META["Meta Messenger & Instagram\n(Adapter Ready)"]
        ZALO["Zalo Official Account\n(Adapter Ready)"]
        TG["Telegram Bot API\n(Adapter Ready)"]
    end

    subgraph Hub["2. Omnichannel Communication Hub (Next.js App Router API)"]
        ADAPTERS["Channel Adapter Layer\n(Normalize Inbound / Deliver Outbound)"]
        WH_GUARD["Webhook Auth + Idempotency\n(channel_webhook_events)"]
        DELIVERY["Message Delivery Service\n(Requires Valid Approval Token)"]
    end

    subgraph Core["3. Core Application & AI Consultant Services (TypeScript Server-Only)"]
        ORCH["AI Orchestrator\n(@google/genai — Single Model Layer)"]
        TRANS["Translation Engine\n(Detect, Translate, Glossary)"]
        CONS["Consultant Agent\n(Intent, Guided Info Collection, Drafts)"]
        KB["Knowledge Retrieval Service\n(Approved KB Documents & Chunks)"]
        SCREEN["Screening Agent\n(Tokutei Eligibility & Scoring)"]
        FOLLOW["Follow-up Agent\n(Care Schedules & Reminders)"]
        RISK["Risk Guard\n(Anti-Hallucination, Legal & Policy Blocker)"]
        APPR["Approval Engine\n(Content Hash Binding & Invalidation)"]
        PROF["Candidate Profile Service\n(Suggested vs Approved Mutations)"]
        AUDIT["Audit Logging Service\n(Immutable Append-Only Trail)"]
    end

    subgraph UI["4. Staff SaaS Administration UI (Next.js + Tailwind)"]
        INBOX["Multilingual Consultant Inbox\n(Original + VI Translation + AI Draft)"]
        APPR_UI["Approval Center\n(Approve / Edit-Reapprove / Reject)"]
        DASH["Overview, Candidates, Job Orders,\nApplications, Analytics, Settings"]
    end

    subgraph Data["5. Data & Automation Infrastructure"]
        SUPA[("Supabase PostgreSQL\n22 Tables + pgvector + RLS/RBAC")]
        AUTH["Supabase Auth\n(JWT + Role Middleware)"]
        GEMINI["Google Gemini API\n(gemini-3.5-flash-lite / gemini-4-hydrogen)"]
        N8N["n8n Automation Engine\n(Candidate Intake, Reminders, Alerts)"]
    end

    WEB & WA & META & ZALO & TG --> WH_GUARD --> ADAPTERS
    ADAPTERS --> ORCH
    ORCH --> TRANS & CONS & SCREEN & FOLLOW
    CONS --> KB
    ORCH --> RISK
    RISK --> APPR
    APPR -->|"Explicit Human Approval\n(Exact Version Hash)"| DELIVERY --> ADAPTERS
    PROF --> APPR
    UI --> AUTH --> Core
    Core --> SUPA
    ORCH --> GEMINI
    Core <--> N8N
    Core --> AUDIT --> SUPA
```

---

## 3. End-to-End Message Lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant C as Candidate (id / vi / ja)
    participant H as Omnichannel Hub
    participant O as AI Orchestrator
    participant T as Translation Engine
    participant K as Knowledge Retrieval
    participant R as Risk Guard
    participant A as Approval Engine
    participant S as Human Staff (VI Review)
    participant D as Message Delivery Service

    C->>H: Sends message (e.g. Bahasa Indonesia)
    H->>H: Verify webhook + idempotency (channel_webhook_events)
    H->>H: Persist raw inbound message (messages)
    H->>O: Trigger AI processing (ai_tasks)
    O->>T: Detect language ('id') + translate to Vietnamese ('vi')
    T-->>O: Save message_translations (original preserved)
    O->>K: Retrieve approved KB chunks (knowledge_chunks)
    O->>O: Consultant Agent drafts reply ('id') + VI translation + profile suggestions
    O->>R: Evaluate legal/policy/hallucination/promise risks
    R-->>A: Create ai_draft_revisions (v1, content_sha256) + pending approval
    A-->>S: Notify staff in Consultant Inbox & Approval Center
    S->>A: Reviews VI translation & candidate-language draft
    alt Approved as-is
        S->>A: Approve revision v1 (binds approval to content_sha256)
    else Edited by staff
        S->>A: Edit draft -> creates revision v2 (invalidates prior approval) -> re-approve v2
    else Rejected / Escalated
        S->>A: Reject draft or take over manually
    end
    A->>D: Dispatch ONLY verified approved revision
    D->>H: Deliver via official ChannelAdapter
    H-->>C: Candidate receives approved reply in their language
    D->>D: Write message_delivery_logs + audit_logs
```

---

## 4. Twelve Modular Core Components

Detailed contracts are documented in [docs/AI_RECRUITMENT_CONSULTANT.md](file:///Users/tranquyet/Projects/recruitment-os/docs/AI_RECRUITMENT_CONSULTANT.md):

| # | Component | Module Path (Target) | Core Responsibility |
| :-: | :--- | :--- | :--- |
| 1 | **AI Orchestrator** | `src/lib/ai/orchestrator.ts` | Single entry point for `@google/genai`, model routing, token budgets, retries, `ai_tasks` lifecycle |
| 2 | **Translation Engine** | `src/lib/ai/translation.ts` | Language detection, bidirectional translation, domain glossary preservation, `message_translations` |
| 3 | **Consultant Agent** | `src/lib/ai/consultant-agent.ts` | Intent classification, guided info collection, KB-grounded reply drafts, conversation summarization |
| 4 | **Knowledge Retrieval Service** | `src/modules/knowledge/retrieval.ts` | Retrieves ONLY `approved` chunks from `knowledge_documents` / `knowledge_chunks` (FTS + `pgvector`) |
| 5 | **Screening Agent** | `src/lib/ai/screening-agent.ts` | Tokutei eligibility scoring, stage recommendation, bilingual summaries *(existing — integrate with Orchestrator)* |
| 6 | **Candidate Profile Service** | `src/modules/candidates/service.ts` | Candidate CRUD + staging AI-suggested profile updates behind Approval Engine *(existing — extend)* |
| 7 | **Follow-up Agent** | `src/lib/ai/followup-agent.ts` | Proposes follow-up care schedules and reminder drafts (drafts require approval before sending) |
| 8 | **Risk Guard** | `src/lib/ai/risk-guard.ts` | Deterministic + AI policy gate blocking promises (salary/fees/visa), legal rulings, and ungrounded answers |
| 9 | **Approval Engine** | `src/modules/approvals/engine.ts` | State machine, `SHA-256` content version binding, automatic invalidation on edit, RBAC sign-off |
| 10 | **Omnichannel Communication Hub** | `src/modules/omnichannel/hub.ts` | Unified thread/message persistence, adapter registry, webhook ingestion & idempotency |
| 11 | **Message Delivery Service** | `src/modules/omnichannel/delivery.ts` | Outbound gatekeeper: refuses delivery unless a valid, non-invalidated approval matches `content_sha256` |
| 12 | **Audit Logging Service** | `src/modules/audit/service.ts` | Immutable append-only `audit_logs` for every AI run, translation, approval decision, edit, and delivery |

---

## 5. API Boundaries

| Boundary | Routes | Auth & Policy |
| :--- | :--- | :--- |
| **Auth & Session** | `/login`, `/api/auth/*`, `src/middleware.ts` | Supabase Auth JWT cookies; blocks unauthenticated dashboard access |
| **Omnichannel Inbound** | `POST /api/channels/[provider]/webhook`, `POST /api/channels/website/messages` | Provider signature verification + `channel_webhook_events` idempotency |
| **Consultant Inbox & Drafts** | `GET /api/conversations`, `GET /api/conversations/[id]/messages`, `POST /api/conversations/[id]/drafts` | Authenticated staff (RLS enforced) |
| **Approval Engine** | `GET /api/approvals`, `POST /api/approvals/[id]/approve`, `POST /api/approvals/[id]/reject`, `POST /api/drafts/[id]/revisions` | `admin` / `manager` / authorized reviewer; verifies `content_sha256` |
| **Outbound Delivery** | `POST /api/messages/[id]/deliver` | Internal/staff trigger; hard-gated by `ApprovalEngine.verifyDeliveryGrant()` |
| **Knowledge Base** | `GET/POST/PATCH /api/knowledge/documents` | `admin` / `manager` approval required before chunks become retrievable |
| **n8n Automation** | `POST /api/webhooks/n8n/candidate-intake`, `GET /api/webhooks/n8n/executions` | HMAC-SHA256 / secret header + idempotency *(existing — preserve)* |
| **Health & Diagnostics** | `GET /api/health`, `GET /api/supabase/test`, `GET /api/ai/test` | Server-only checks, zero key exposure *(existing — preserve)* |

---

## 6. Related Architecture Documents

- [docs/IMPLEMENTATION_PLAN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/IMPLEMENTATION_PLAN.md) — Phased v2.0 roadmap & acceptance criteria
- [docs/AI_RECRUITMENT_CONSULTANT.md](file:///Users/tranquyet/Projects/recruitment-os/docs/AI_RECRUITMENT_CONSULTANT.md) — Detailed 12-component design & prompt/risk guardrails
- [docs/DATABASE_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/DATABASE_DESIGN.md) — Existing 9 tables + 13 new tables, conflict resolution, ERD, RLS & retention
- [docs/APPROVAL_WORKFLOW.md](file:///Users/tranquyet/Projects/recruitment-os/docs/APPROVAL_WORKFLOW.md) — Approval-First state machine, content-version binding & invalidation rules
- [docs/MULTILINGUAL_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/MULTILINGUAL_DESIGN.md) — Config-driven `id`/`vi`/`ja`+ translation architecture & terminology preservation
- [docs/OMNICHANNEL_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/OMNICHANNEL_DESIGN.md) — Official-API provider adapters & Website Chat Phase 1 design
- [docs/SECURITY_AND_PRIVACY.md](file:///Users/tranquyet/Projects/recruitment-os/docs/SECURITY_AND_PRIVACY.md) — Security model, PII compliance, RBAC/RLS & prompt-injection defenses
