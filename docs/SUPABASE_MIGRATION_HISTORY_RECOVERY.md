# Khôi phục lịch sử migration trên Supabase

## Tình trạng đã xác nhận

Ngày 10/12/2026, project `odkppsqdxialllbawmyb` (main / production) được kiểm tra bằng các truy vấn chỉ đọc trong Supabase SQL Editor:

- `supabase_migrations.schema_migrations` không tồn tại (`42P01`).
- Các bảng `channel_webhook_events`, `messages`, `profiles`, `user_ai_connections` và `user_ai_profiles` tồn tại.
- Các cột đại diện cho approval/revision và webhook lease có mặt.
- RLS bật trên `candidates`, `messages`, `approvals`, `ai_draft_revisions`, `channel_webhook_events` và `message_delivery_logs`; các bảng này có policy.

Đây là bằng chứng schema đã được triển khai một phần hoặc toàn bộ, nhưng chưa đủ để khẳng định từng câu lệnh trong cả 8 migration đã chạy. Đặc biệt, việc đếm policy không xác nhận nội dung từng policy, function, trigger, GRANT, constraint hoặc dữ liệu backfill.

## Giải pháp

Khôi phục migration history bằng Supabase CLI sau khi đối chiếu đầy đủ schema. `supabase migration repair --status applied` chỉ ghi nhận một version trong bảng lịch sử; lệnh này **không chạy SQL migration**. Không tự tạo bảng `supabase_migrations.schema_migrations` và không tự `INSERT` lịch sử bằng SQL.

## Trình tự an toàn

1. Giữ nguyên các migration trong `supabase/migrations/`; không đổi timestamp hoặc nội dung file đã triển khai.
2. Cài Supabase CLI, đăng nhập, khởi tạo cấu hình nếu repo chưa có, rồi link đúng project `odkppsqdxialllbawmyb`. Trong repo này CLI đã tạo `supabase/config.jsonc`.
3. Chạy `supabase migration list --remote` để xem trạng thái local/remote. Nếu CLI báo thiếu lịch sử, ghi nhận kết quả; không chạy `db push` ở bước này.
4. Tạo bản backup/snapshot có thể khôi phục trước khi sửa ledger.
5. Đối chiếu từng migration `202612080001` đến `202612100008` với database remote. Đối chiếu cả tables/columns/enums, indexes/constraints, policies/RLS, functions/triggers, grants và các backfill liên quan. Chạy bộ kiểm tra migration trên staging trước, đặc biệt với `0004` và `0005`.
6. Chỉ với version đã chứng minh toàn bộ hiệu ứng đã có, đánh dấu riêng version đó là applied:

   ```sh
   supabase migration repair --status applied 202612080001 --remote
   ```

   Thay version bằng timestamp migration đã được xác minh. Lặp lại từng version theo đúng thứ tự; không đánh dấu hàng loạt chỉ dựa trên sự hiện diện của một vài bảng/cột.
7. Chạy lại `supabase migration list --remote`. Khi local và remote khớp, các thay đổi tiếp theo phải đi qua file migration và `supabase db push --remote`, không chạy SQL thay đổi schema trực tiếp trên production.

## Kết quả thực hiện ngày 10/12/2026

- Supabase CLI 3.5.0 đã đăng nhập và liên kết với project `odkppsqdxialllbawmyb` (production).
- Trước khi sửa, `supabase migration list --remote` cho thấy đủ 8 migration local nhưng không có version nào trong remote history.
- Đã đối chiếu catalog: 24 bảng của ứng dụng (cùng 2 bảng ngoài bộ migration), 59 policy, 19 function và 24 trigger; RLS bật trên các bảng. Danh sách policy/trigger và các enum khớp các migration 0001–0007; hàm `current_user_role()` khớp logic nguồn quyền của Revision 3.
- Migration 0008 đã được kiểm tra theo cột, kiểu dữ liệu, default và constraint. Lease timestamp không thiếu trên webhook còn ở trạng thái `received`, và không có attempt count không dương.
- Bảy legacy conversation chưa được chuyển thành thread đều có thời điểm tạo từ 9/12/2026. Mã nguồn các route còn ghi theo mô hình cũ đã được chuyển sang `messages` dưới thread.
- Đã chạy `supabase migration repair --status applied` riêng cho 8 version `202612080001`–`202612100008`. Lệnh chỉ sửa migration ledger, không chạy lại SQL migration.
- Migration `202612100009_backfill_legacy_conversations.sql` bổ sung trạng thái `legacy_unverified` còn thiếu trong constraint production, sau đó giữ nguyên 7 dòng gốc, tạo message/thread kèm provenance, và không gán trạng thái đã gửi cho nội dung outbound cũ.
- Kiểm tra sau backfill: 7 message được tạo; 0 legacy row thiếu message/thread; 0 outbound legacy bị gán trạng thái khác `legacy_unverified`.
- Chạy lại `supabase migration list --remote`: cả 9 version local và remote đã khớp.

**Giới hạn còn lại:** chưa chạy 16 kiểm thử bảo mật/runtime trên staging; đối chiếu lần này xác nhận catalog và các dấu hiệu triển khai, không thay thế kiểm thử hành vi. Hai bảng `public.table_name` và `public.ungvien` nằm ngoài các migration đã rà soát, hiện bật RLS nhưng không có policy; cần xem xét riêng trước khi có nhu cầu truy cập chúng qua API. Mã nguồn mới chưa được deploy, nên production vẫn cần cập nhật ứng dụng để các bản ghi tiếp theo không quay lại mô hình cũ.

`db push` chỉ áp dụng migration 0009 sau dry-run xác nhận đúng một file; migration không xóa bản ghi legacy và không gửi tin nhắn.

## Tài liệu Supabase

- [Deploy database migrations](https://supabase.com/docs/guides/deployment/database-migrations) — lịch sử migration và xử lý lệch giữa local/remote.
- [Supabase CLI: migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair) — lệnh cập nhật trạng thái trong bảng lịch sử.
