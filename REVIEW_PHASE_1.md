# REVIEW PHASE 1 — Đánh Giá Độc Lập Database v2.0 Migrations (`0004` & `0005`)

> **Ngày review:** 2026-12-08  
> **Phạm vi kiểm tra thực tế (đã đọc toàn bộ mã nguồn):**
> 1. `supabase/migrations/202612080004_schema_expansion.sql` (533 dòng)
> 2. `supabase/migrations/202612080005_security_rls_grants.sql` (456 dòng)
> 3. `docs/MIGRATION_0004_REVIEW.md` (91 dòng)
> 4. `docs/MIGRATION_0005_REVIEW.md` (71 dòng)
> 5. `docs/MIGRATION_ROLLBACK_PLAN.md` (96 dòng)
> *(Đối chiếu chéo với `0001_initial_schema.sql` và `0002_rls_and_rbac.sql`.)*
>
> **Xác nhận STOP CONDITION:** Chỉ đọc và phân tích. Không sửa file hiện có, không chạy SQL, không kết nối Supabase, không bắt đầu Phase 2.

---

## 1. Tổng Quan

Bộ migration Phase 1 đi đúng hướng về mặt kiến trúc: tách `ALTER TYPE ... ADD VALUE` ra khỏi `0005` để tránh lỗi transaction `55P04`, áp dụng chiến lược **Stage A không phá hủy** cho bảng `conversations`, và có ý thức áp dụng nguyên tắc Approval-First + tối thiểu hóa `GRANT`.

Tuy nhiên, qua kiểm tra chi tiết từng dòng SQL và đối chiếu chéo với `0001`/`0002` cũng như tài liệu rollback, phát hiện **3 lỗi Critical, 4 lỗi High, 5 lỗi Medium và 4 lỗi Low**. **Không đạt điều kiện chạy ngay lên Supabase** — cần sửa các lỗi Critical & High trước khi phê duyệt thực thi.

---

## 2. Lỗi Critical (Bắt Buộc Sửa Trước Khi Chạy)

### [CRITICAL-1] Thiếu ràng buộc Approval-First ở tầng DB & `consultant` có thể duyệt sai phạm vi / duyệt bản nháp rủi ro cao
- **File & vị trí:**
  - `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 194–211, policy `approvals_decide_admin_manager`)
  - `supabase/migrations/202612080004_schema_expansion.sql` (dòng 353–360, bảng `approvals` & `ai_draft_revisions`)
- **Đoạn SQL liên quan (`0005`, dòng 195–211):**
  ```sql
  CREATE POLICY "approvals_decide_admin_manager"
    ON public.approvals FOR UPDATE TO authenticated
    USING (
      public.has_role(ARRAY['super_admin', 'admin', 'manager']::public.app_role[])
      OR (public.has_role(ARRAY['consultant']::public.app_role[]) AND approval_type = 'outbound_reply')
    )
  ```
- **Lý do:**
  1. `consultant` có thể `UPDATE` **mọi** bản ghi `approvals` có `approval_type = 'outbound_reply'` — kể cả bản nháp thuộc ứng viên của người khác (không kiểm tra `can_access_candidate`) và kể cả bản nháp có `ai_draft_revisions.risk_level IN ('high', 'blocked')`.
  2. Tầng DB không có `CHECK` / `TRIGGER` bắt buộc khi `status = 'approved'` cho `outbound_reply` / `profile_update` / `followup_reminder` thì: `draft_revision_id IS NOT NULL`, `content_sha256` phải khớp đúng `ai_draft_revisions.content_sha256`, `approved_content_snapshot IS NOT NULL`, và `decided_by = auth.uid()`. Nếu client authenticated gửi trực tiếp `UPDATE` với hash giả hoặc `decided_by` giả, DB vẫn cho phép.
  3. Chưa có DB trigger tự động chuyển trạng thái các approval `approved` trước đó sang `invalidated` khi có bản `ai_draft_revisions` mới (`parent_revision_id IS NOT NULL`) được tạo — nếu chỉ xử lý ở app code sẽ có rủi ro race condition hoặc bỏ sót.
- **Phương án xử lý:**
  - Siết `approvals_decide_admin_manager`: đối với `consultant`, bắt buộc `EXISTS (SELECT 1 FROM public.ai_draft_revisions r WHERE r.id = draft_revision_id AND r.risk_level IN ('low', 'medium') AND public.can_access_candidate(r.candidate_id))` và `WITH CHECK (decided_by = auth.uid())`.
  - Bổ sung `BEFORE UPDATE` trigger trên `public.approvals` xác minh `content_sha256 = ai_draft_revisions.content_sha256`, cấm đổi `draft_revision_id`/`content_sha256` sau khi đã `approved`, và `AFTER INSERT` trigger trên `public.ai_draft_revisions` tự động vô hiệu hóa (`status = 'invalidated'`, `invalidated_at = NOW()`) mọi approval `approved` gắn với `parent_revision_id` hoặc cùng `(conversation_id, trigger_message_id, draft_kind)`.

### [CRITICAL-2] Rò rỉ dữ liệu chéo ứng viên trên bảng `public.approvals`
- **File & vị trí:** `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 177–192, policies `approvals_select_ops` & `approvals_insert_ops`)
- **Đoạn SQL liên quan:**
  ```sql
  CREATE POLICY "approvals_select_ops" ON public.approvals FOR SELECT TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin', 'manager', 'recruiter', 'consultant', 'doc_specialist']::public.app_role[]));
  ```
- **Lý do:** Bất kỳ `recruiter`, `consultant` hay `doc_specialist` nào đều đọc được toàn bộ bản ghi `approvals` của **mọi ứng viên** trong hệ thống — bao gồm `approved_content_snapshot` và `request_notes` chứa thông tin PII/nội dung tư vấn của ứng viên thuộc nhân viên khác. Vi phạm yêu cầu cô lập dữ liệu chéo ứng viên.
- **Phương án xử lý:** Thêm cột `candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE` vào `public.approvals` (hoặc tra cứu qua `draft_revision_id`/`entity_id`) và áp dụng `public.can_access_candidate(candidate_id)` trong `approvals_select_ops` và `approvals_insert_ops`.

### [CRITICAL-3] Hướng dẫn Rollback Scenario A sẽ THẤT BẠI ngay khi thực thi trên PostgreSQL
- **File & vị trí:** `docs/MIGRATION_ROLLBACK_PLAN.md` (dòng 19–24)
- **Nội dung sai lệch:**
  > `1. Re-run supabase/migrations/202612080002_rls_and_rbac.sql (replacing v1.0 policies via DROP POLICY IF EXISTS)`  
  > `2. DROP FUNCTION IF EXISTS public.can_access_candidate(UUID);`
- **Lý do:**
  1. Kiểm tra thực tế `supabase/migrations/202612080002_rls_and_rbac.sql` cho thấy file `0002` **không có bất kỳ câu `DROP POLICY IF EXISTS` nào**. Chạy lại `0002` sẽ lập tức lỗi `42710: policy ... already exists`.
  2. `0005` tạo thêm policy mới (`conversations_update_ops` và policy trên 13 bảng mới) phụ thuộc vào `public.can_access_candidate(UUID)`. Do đó lệnh `DROP FUNCTION IF EXISTS public.can_access_candidate(UUID);` (không drop các policy phụ thuộc trước) sẽ lỗi `2BP01: cannot drop function ... because other objects depend on it`.
- **Phương án xử lý:** Viết kịch bản SQL rollback riêng, tường minh (`DROP POLICY IF EXISTS` cho toàn bộ policy của `0005` trước khi `DROP FUNCTION` và khôi phục policy `0002`).

---

## 3. Lỗi High (Cần Sửa Trước Khi Chạy)

### [HIGH-1] Thiếu nâng cấp RLS cho 3 bảng v1.0 (`job_orders`, `applications`, `activities`) → `super_admin` và `consultant` bị chặn truy cập!
- **File & vị trí:** `supabase/migrations/202612080005_security_rls_grants.sql` (Section 3, dòng 63–226)
- **Lý do:** Section 3 chỉ cập nhật lại policy cho 6 bảng (`profiles`, `candidates`, `documents`, `conversations`, `approvals`, `audit_logs`), **bỏ sót hoàn toàn `job_orders`, `applications`, và `activities`**. Trong `0002_rls_and_rbac.sql`, 3 bảng này chỉ liệt kê `ARRAY['admin', 'manager', 'recruiter', 'doc_specialist', 'viewer']`. Hậu quả: tài khoản có role PostgreSQL `super_admin` hoặc `consultant` sẽ bị chặn (`0` dòng / lỗi `42501`) khi mở Dashboard Overview, Job Orders, Applications hoặc ghi Activities!
- **Phương án xử lý:** Bổ sung `DROP POLICY IF EXISTS` + `CREATE POLICY` cho `job_orders`, `applications` và `activities` trong `0005` có bao gồm `'super_admin'` và `'consultant'` (đồng thời áp dụng `can_access_candidate(candidate_id)` cho `applications` và `activities`).

### [HIGH-2] Lỗ hổng leo thang quyền xem hội thoại qua `conv_participants_insert_ops`
- **File & vị trí:** `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 270–276)
- **Đoạn SQL liên quan:**
  ```sql
  CREATE POLICY "conv_participants_insert_ops"
    ON public.conversation_participants FOR INSERT TO authenticated
    WITH CHECK (public.has_role(ARRAY['super_admin', 'admin', 'manager', 'recruiter', 'consultant']::public.app_role[]));
  ```
- **Lý do:** Không kiểm tra `can_access_candidate` trên `conversation_id`! Một `recruiter` có thể tự `INSERT` mình vào `conversation_participants` của một `conversation_id` thuộc ứng viên của người khác, rồi đọc thông tin tham gia qua `conv_participants_select_scoped` (`profile_id = auth.uid()`).
- **Phương án xử lý:** Bổ sung điều kiện `EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.candidate_id IS NOT NULL AND public.can_access_candidate(c.candidate_id))` vào `WITH CHECK`.

### [HIGH-3] Xung đột `ON DELETE CASCADE` vs `ON DELETE RESTRICT` & thiếu ràng buộc nhất quán trên `message_delivery_logs`
- **File & vị trí:** `supabase/migrations/202612080004_schema_expansion.sql` (dòng 300–301, 328, 354, 388–402)
- **Lý do:**
  1. `candidates` → `ai_draft_revisions` dùng `ON DELETE CASCADE`, nhưng `approvals.draft_revision_id` và `message_delivery_logs.draft_revision_id` dùng `ON DELETE RESTRICT`. Nếu Admin xóa một ứng viên đã từng có draft được duyệt/gửi, lệnh `DELETE FROM candidates` sẽ lỗi khóa ngoại (tốt cho tuân thủ kiểm toán, nhưng cần ghi rõ trong quy trình xóa là phải **anonymize** chứ không hard-delete), trong khi `message_delivery_logs.message_id` lại dùng `ON DELETE CASCADE` (có nguy cơ làm mất log giao nhận nếu xóa message).
  2. `message_delivery_logs` chưa có DB constraint/trigger đảm bảo `approval_id` và `draft_revision_id` thực sự khớp nhau và khớp `verified_content_sha256` với `approvals.content_sha256` tại thời điểm ghi.
- **Phương án xử lý:** Đổi `message_delivery_logs.message_id` sang `ON DELETE RESTRICT` (bảo toàn bằng chứng giao nhận bất biến), và thêm `BEFORE INSERT` trigger trên `message_delivery_logs` kiểm tra `approvals.status = 'approved'`, `approvals.invalidated_at IS NULL`, `approvals.draft_revision_id = NEW.draft_revision_id`, `approvals.content_sha256 = NEW.verified_content_sha256`.

### [HIGH-4] Backfill `channel_id` luôn gán `'internal'` & ràng buộc `conversations.channel` CHECK chặn các kênh mới ở Stage A
- **File & vị trí:** `supabase/migrations/202612080004_schema_expansion.sql` (dòng 447) và `0001_initial_schema.sql` (dòng 290)
- **Lý do:**
  1. Dòng 447 gán cứng `channel_id = (SELECT id FROM communication_channels WHERE code = 'internal')` cho mọi thread backfill, kể cả khi `l.channel = 'zalo'` (nên map sang `zalo_oa` hoặc `messenger` nếu tương ứng, hoặc ghi rõ quy tắc map).
  2. Do `conversations.channel` vẫn giữ CHECK v1.0 `('internal','zalo','line','facebook','email','phone','ai_copilot')`, ở Stage A ứng dụng chưa thể ghi `channel = 'website_chat'` vào `conversations.channel` (chỉ có thể ghi `channel = 'internal'` + `channel_id = website_chat` cho đến khi Stage B gỡ CHECK cũ). Tài liệu `MIGRATION_0004_REVIEW.md` chưa cảnh báo điểm ràng buộc quan trọng này cho đội dev Phase 4.
- **Phương án xử lý:** Bổ sung `CASE` map `l.channel` hợp lý khi backfill (`zalo` → `zalo_oa`, `facebook` → `messenger`, còn lại → `internal`) và ghi rõ hợp đồng ghi `conversations` trong giai đoạn chuyển tiếp Stage A → Stage B.

---

## 4. Lỗi Medium

### [MEDIUM-1] Lệch biểu thức `GROUP BY` so với `uq_conversations_thread_group` trong bước Backfill `10a`
- **File & vị trí:** `supabase/migrations/202612080004_schema_expansion.sql` (dòng 111 vs dòng 454)
- **Lý do:** Unique index dùng `COALESCE(external_thread_id, 'default')`, nhưng `SELECT ... GROUP BY` ở dòng 454 dùng `l.external_thread_id` thô. Nếu cùng một `(candidate_id, channel)` có cả dòng `NULL` và dòng `'default'`, `GROUP BY` tạo 2 nhóm, dòng thứ 2 bị `ON CONFLICT DO NOTHING` bỏ qua làm sai lệch `legacy_message_count` trong metadata.
- **Phương án xử lý:** Đổi `GROUP BY` và `SELECT` thành `COALESCE(l.external_thread_id, 'default')` (hoặc dùng `NULLIF` nhất quán).

### [MEDIUM-2] Backfill `10b` làm mất phân biệt tin nhắn do AI tạo (`ai_copilot`)
- **File & vị trí:** `supabase/migrations/202612080004_schema_expansion.sql` (dòng 477–481)
- **Lý do:** Mọi dòng `direction = 'outbound'` đều bị gán `sender_type = 'staff'`, kể cả bản ghi từ `channel = 'ai_copilot'` với `sender_name = 'Communication AI'`.
- **Phương án xử lý:** Kiểm tra `WHEN l.channel = 'ai_copilot' AND l.direction = 'outbound' THEN 'ai_draft'` (hoặc giữ metadata nguồn rõ ràng).

### [MEDIUM-3] `conversations_update_ops` cho phép sửa cả bản ghi `legacy_message`, và `super_admin`/`admin` không đọc được dòng `candidate_id IS NULL` qua RLS
- **File & vị trí:** `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 146–175)
- **Lý do:**
  1. `conversations_update_ops` không giới hạn `record_kind = 'thread'` → nhân viên có thể ghi đè nội dung bản ghi `legacy_message` cũ.
  2. `conversations_select_ops` yêu cầu `candidate_id IS NOT NULL`, khiến ngay cả `super_admin`/`admin` khi chạy truy vấn kiểm tra bản ghi unmapped qua authenticated client sẽ thấy 0 dòng.
- **Phương án xử lý:** Thêm `AND record_kind = 'thread'` vào `conversations_update_ops`; cho phép `super_admin`/`admin` đọc cả `candidate_id IS NULL` trong `conversations_select_ops`.

### [MEDIUM-4] Thứ tự câu lệnh trong Rollback Scenario B có nguy cơ lỗi khóa ngoại `RESTRICT`
- **File & vị trí:** `docs/MIGRATION_ROLLBACK_PLAN.md` (dòng 45–68)
- **Lý do:** Kịch bản chạy `DELETE FROM public.conversations WHERE record_kind = 'thread'` (dòng 45) **trước** khi drop `message_delivery_logs`, `approvals.draft_revision_id`, `ai_draft_revisions`, và `messages` (dòng 50–64). Nếu tồn tại bất kỳ khóa ngoại `ON DELETE RESTRICT` nào, dòng 45 sẽ thất bại trước khi tới bước drop bảng con.
- **Phương án xử lý:** Đảo thứ tự: `DROP` toàn bộ bảng/cột phụ thuộc trước, sau đó mới `UPDATE` & `DELETE` các dòng `record_kind = 'thread'` trên `public.conversations`.

### [MEDIUM-5] Lệch quyền `GRANT` so với policy `FOR ALL` trên `channel_accounts` và `communication_channels`
- **File & vị trí:** `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 239–251 vs dòng 440–441)
- **Lý do:** Policy dùng `FOR ALL` (gồm cả `DELETE`), nhưng `GRANT` chỉ cấp `SELECT, INSERT, UPDATE` (không có `DELETE`). Dù hạn chế xóa là tốt, nên khai báo policy tường minh theo từng hành động (`FOR SELECT`, `FOR INSERT`, `FOR UPDATE`) cho khớp 1:1 với `GRANT` để tránh hiểu nhầm khi audit.

---

## 5. Lỗi Low

1. **[LOW-1] `supabase/migrations/202612080004_schema_expansion.sql` (dòng 202):** `to_tsvector('simple', content)` trên `knowledge_chunks` hỗ trợ tốt tiếng Indonesia (`id`) và tiếng Việt (`vi`), nhưng tiếng Nhật (`ja`) không có khoảng trắng nên tìm kiếm FTS sẽ kém chính xác cho đến khi bổ sung `pg_trgm` hoặc `pgvector` ở Phase 2.
2. **[LOW-2] `docs/MIGRATION_0005_REVIEW.md` (dòng 47):** Validation Query #1 hardcode `AND tablename NOT IN ('ungvien', 'table_name')` — chỉ đúng với DB dev hiện tại, không mang tính tổng quát cho staging/production sạch.
3. **[LOW-3] `supabase/migrations/202612080004_schema_expansion.sql` (dòng 361–366):** Bảng `approvals` nên có thêm composite index `(entity_type, entity_id, status)` để tra cứu nhanh trạng thái duyệt theo từng hồ sơ/draft.
4. **[LOW-4] `supabase/migrations/202612080005_security_rls_grants.sql` (dòng 440–452):** Chưa có `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;` (dù hiện tất cả PK đều là `UUID`, bổ sung để nhất quán nếu có sequence về sau).

---

## 6. Những Điểm Đạt Yêu Cầu

- **Enum transaction safety (`0004` dòng 21–25):** Đặt `ALTER TYPE ... ADD VALUE IF NOT EXISTS` tách biệt ở đầu `0004` và không sử dụng giá trị mới trong cùng file — tránh hoàn toàn lỗi PostgreSQL `55P04`.
- **Chiến lược không phá hủy `conversations` (`0004` dòng 86–117):** Không `DROP`, không `TRUNCATE`, chưa gỡ `NOT NULL` hay `CHECK` cũ ở Stage A; toàn bộ dữ liệu gốc được giữ nguyên 100%.
- **Idempotency backfill & webhook (`0004` dòng 110, 230, 383, 395):** Có `uq_conversations_thread_group`, `messages.legacy_conversation_id UNIQUE`, `uq_webhook_events_channel_external`, `message_delivery_logs.idempotency_key UNIQUE`.
- **Không lưu raw secret trong DB (`0004` dòng 63):** `channel_accounts` chỉ lưu `credential_env_ref` và khóa `official_api_only = TRUE`.
- **Chặn frontend tự đánh dấu `sent`/`delivered` (`0005` dòng 305–312, 445, 452):** `authenticated` chỉ được `INSERT` trạng thái `received`/`draft`/`pending_approval`, không có `UPDATE`/`DELETE` trên `messages` và `message_delivery_logs`.
- **Append-only `ai_draft_revisions` (`0005` dòng 400–414, 451):** Chỉ cấp `SELECT, INSERT` cho `authenticated`, không cho sửa/xóa revision cũ.
- **Chặn tuyệt đối `anon` (`0005` dòng 431):** `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;`.

---

## 7. Danh Sách Các Điểm Cần Sửa Trước Khi Chạy Migration

1. **[0004]** Thêm cột `candidate_id` (tùy chọn/nullable cho `job_order`) trên `approvals` + thêm trigger DB bảo đảm tính toàn vẹn `SHA-256` khi approve và tự động `invalidated` approval cũ khi tạo revision mới (`CRITICAL-1`, `CRITICAL-2`).
2. **[0004]** Thêm `BEFORE INSERT` trigger trên `message_delivery_logs` xác minh `approval` hợp lệ & khớp `verified_content_sha256`, đồng thời đổi `message_delivery_logs.message_id` sang `ON DELETE RESTRICT` (`HIGH-3`).
3. **[0004]** Sửa `GROUP BY` backfill khớp `COALESCE(external_thread_id, 'default')`, map `channel_id` theo `l.channel` và giữ đúng `sender_type` cho `ai_copilot` (`HIGH-4`, `MEDIUM-1`, `MEDIUM-2`).
4. **[0005]** Bổ sung nâng cấp RLS cho `job_orders`, `applications`, `activities` để `super_admin` và `consultant` không bị chặn (`HIGH-1`).
5. **[0005]** Siết `approvals_select_ops`, `approvals_insert_ops`, `approvals_decide_admin_manager` (kiểm tra `can_access_candidate`, `risk_level IN ('low','medium')` cho `consultant`, `decided_by = auth.uid()`) và siết `conv_participants_insert_ops` (`CRITICAL-1`, `CRITICAL-2`, `HIGH-2`).
6. **[0005]** Siết `conversations_update_ops` chỉ cho `record_kind = 'thread'`, cho `super_admin`/`admin` đọc dòng `candidate_id IS NULL`, và đồng bộ `GRANT` với policy tường minh (`MEDIUM-3`, `MEDIUM-5`).
7. **[Docs]** Sửa `docs/MIGRATION_ROLLBACK_PLAN.md` (kịch bản rollback `0005` tự chứa `DROP POLICY IF EXISTS` và đảo thứ tự drop trước delete ở Scenario B — `CRITICAL-3`, `MEDIUM-4`), bổ sung lưu ý Stage A `conversations.channel` vào `MIGRATION_0004_REVIEW.md` và bỏ tên bảng hardcode trong Validation Query #1 của `MIGRATION_0005_REVIEW.md`.

---

## 8. Kết Luận Riêng Cho Từng Migration

| Đối tượng | Kết luận | Lý do tóm tắt |
| :--- | :---: | :--- |
| **`202612080004_schema_expansion.sql`** | **NEEDS REVISION** *(Chưa chạy)* | Nền tảng tốt, không phá hủy, nhưng cần bổ sung trigger toàn vẹn Approval-First (`SHA-256` + auto-invalidate + delivery gate), sửa `ON DELETE RESTRICT` trên `message_delivery_logs.message_id` và tinh chỉnh 3 chi tiết backfill. |
| **`202612080005_security_rls_grants.sql`** | **FAIL / BLOCKED** *(Không được chạy)* | Có 2 lỗ hổng Critical (`approvals` không cô lập theo ứng viên & `consultant` duyệt được draft rủi ro cao), 2 lỗ hổng High (bỏ sót `job_orders`/`applications`/`activities` làm khóa `super_admin`/`consultant`; `conversation_participants` insert không kiểm tra quyền ứng viên). |
| **Tài liệu Rollback & Review** | **NEEDS REVISION** | Rollback Scenario A (`chạy lại 0002` + `DROP FUNCTION`) sẽ lỗi `42710`/`2BP01`, và Scenario B sai thứ tự `DELETE` trước `DROP`. |
