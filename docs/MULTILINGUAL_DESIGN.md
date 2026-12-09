# Multilingual Architecture — Config-Driven Recruitment Consultant

> **Version:** 2.0.0  
> **Initial Priority Languages:** `id` (Bahasa Indonesia), `vi` (Vietnamese), `ja` (Japanese)  
> **Staff Review Language:** `vi` (Vietnamese — configurable per organization)  
> **Design Rule:** Language behavior is configuration-driven via ISO 639-1 codes; no hardcoded language branches in business logic.

---

## 1. Language Registry & Configuration Model

Instead of scattering `if (lang === 'id')` conditions across services, all supported languages are registered in a central configuration (`src/lib/i18n/languages.ts`, mirrorable to DB configuration):

| ISO Code | Display Name | Priority Tier | Tone / Register Policy | Active in v2.0 |
| :---: | :--- | :---: | :--- | :-: |
| `id` | Bahasa Indonesia | **P0 (Primary)** | Sopan, ramah, jelas (`Anda` / `Bapak/Ibu` / `Kak`) | Yes |
| `vi` | Tiếng Việt | **P0 (Primary & Staff Review)** | Lịch sự, chuyên nghiệp (`anh/chị` / `bạn`) | Yes |
| `ja` | 日本語 (Japanese) | **P1 (Core)** | Polite business Japanese (`丁寧語 / 敬語`) | Yes |
| `en` | English | P2 (Fallback) | Clear, polite international English | Config-ready |
| `my` / `tl` / `km` / `ne` | Burmese / Tagalog / Khmer / Nepali | P3 (Future Tokutei markets) | Added via config + glossary without code rewrite | Extensible |

---

## 2. Translation & Preservation Flow

```mermaid
flowchart LR
    RAW["Inbound Message\n(messages.original_content\n+ original_language = 'id')"] --> DETECT["Language Detection\n(ISO 639-1 + Confidence)"]
    DETECT --> STORE_ORIG["Preserve Original Immutable\n(messages table)"]
    STORE_ORIG --> TRANS_STAFF["Translation Engine\n(id -> vi for Staff Review)"]
    TRANS_STAFF --> SAVE_T1["message_translations\n(source='id', target='vi')"]
    STORE_ORIG --> DRAFT["Consultant Agent\nGenerates Reply Draft in 'id'"]
    DRAFT --> BACK_TRANS["Back-Translation\n(id -> vi for Staff Approval)"]
    BACK_TRANS --> REV["ai_draft_revisions\n(draft_content='id' +\nstaff_translation_vi='vi')"]
    REV -->|"Staff Approves\nExact Hash"| SEND["Delivered in 'id'\n(Final Approved Reply Logged)"]
```

---

## 3. Data Stored Per Interaction

Every multilingual interaction preserves full lineage without overwriting originals:
1. **Original inbound message:** `messages.original_content` (immutable)
2. **Detected language:** `messages.original_language` + confidence in `messages.metadata` + updated `candidate_communication_profiles.detected_languages`
3. **Staff-facing Vietnamese translation:** `message_translations` (`source_language`, `target_language = 'vi'`, `translated_content`, `translator_type`, `model_used`)
4. **Candidate-language draft & Vietnamese review translation:** `ai_draft_revisions` (`target_language`, `draft_content`, `staff_translation_vi`)
5. **Final approved reply:** Immutable snapshot in `approvals.approved_content_snapshot` + `messages` outbound record linked to `approved_revision_id`
6. **Translation history:** Multiple rows allowed in `message_translations` (e.g., initial AI translation + human-corrected translation with `quality_status = 'corrected'`), never deleting prior versions.

---

## 4. Terminology & Entity Preservation Rules

The `Translation Engine` injects a locked **Tokutei Domain Glossary** into every translation prompt and validates preservation post-translation:

| Entity / Term Category | Preservation Rule | Examples |
| :--- | :--- | :--- |
| **Personal & Company Names** | Never translate or alter spelling/Katakana | `Budi Santoso`, `Sakura Care Medical Corp.`, `グエン・ティ・ラン・アイン` |
| **Dates & Deadlines** | Preserve exact calendar dates (ISO / unambiguous format) | `2027-02-20`, `15/12/2026` |
| **Monetary Amounts & Currencies** | Never convert currencies or round numbers | `¥215,000`, `21.5 man JPY`, `IDR`, `VND` |
| **Certifications & Visa Terms** | Keep canonical Japanese/official term + optional localized gloss | `Tokutei Ginou 1 (特定技能1号)`, `JLPT N3`, `JFT-Basic`, `Zairyu Card (在留カード)`, `COE (在留資格認定証明書)`, `Naitei (内定)`, `Rirekisho (履歴書)` |
| **Tokutei 16 Sectors** | Map via canonical sector code (`kaigo`, `food_service`, etc.) | `Kaigo (介護 / Điều dưỡng / Perawat Lansia)` |

---

## 5. Staff Editing in Vietnamese vs. Candidate Language

When a Vietnamese recruiter edits an Indonesian (`id`) draft during review:
- **Option A (Edit VI text):** Staff edits the Vietnamese meaning → `Translation Engine` translates the revised Vietnamese text back into Bahasa Indonesia (`id`) + generates a fresh back-translation → creates `ai_draft_revisions` `v(N+1)` → invalidates prior approval → staff verifies and approves `v(N+1)`.
- **Option B (Direct target-language edit):** Bilingual staff edits the Bahasa Indonesia (`id`) text directly → `Translation Engine` refreshes `staff_translation_vi` → creates `v(N+1)` → requires explicit approval of `v(N+1)`.

---

## 6. Acceptance Criteria
- Indonesian (`id`), Vietnamese (`vi`), and Japanese (`ja`) inbound messages preserve `original_content` verbatim and generate accurate `vi` staff translations.
- Proper nouns, dates, JPY amounts, and Tokutei terms (`COE`, `Naitei`, `Zairyu Card`, `JLPT N4`) survive round-trip translation unaltered.
- Adding a new language (e.g. `tl` Tagalog) requires ONLY a config entry + glossary rows, with zero changes to orchestrator, approval, or delivery code.
