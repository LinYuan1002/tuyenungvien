-- ============================================================================
-- Seed Data (Development / Staging ONLY — DO NOT run on Production)
-- Idempotent inserts using fixed UUIDs and ON CONFLICT DO NOTHING.
-- ============================================================================

-- 1. Job Orders (Đơn tuyển Tokutei mẫu)
INSERT INTO public.job_orders (
  id, order_code, title, company_name, rso_name, tokutei_sector,
  prefecture, city, required_jlpt, headcount, base_salary_jpy,
  housing_support, status, deadline_at
) VALUES
  (
    '11111111-1111-4111-8111-111111111101',
    'JO-2026-KAIGO-001',
    'Nhân viên Điều dưỡng Tokutei (Kaigo) — Viện dưỡng lão Sakura',
    'Sakura Care Medical Corp.',
    'Nippon Support RSO',
    'kaigo',
    'Osaka',
    'Sakai',
    'N3',
    5,
    215000,
    TRUE,
    'open',
    '2027-03-31'
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'JO-2026-FOOD-002',
    'Chế biến thực phẩm đóng hộp — Nhà máy Aichi Fresh',
    'Aichi Fresh Foods Co., Ltd.',
    'Tokai Global Support',
    'food_beverage_manufacturing',
    'Aichi',
    'Nagoya',
    'N4',
    8,
    198000,
    TRUE,
    'open',
    '2027-02-28'
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'JO-2026-REST-003',
    'Nhân viên Nhà hàng / Bếp — Chuỗi Izakaya Tokyo',
    'Kanto Hospitality Group',
    'Nippon Support RSO',
    'food_service',
    'Tokyo',
    'Shinjuku',
    'N3',
    3,
    225000,
    FALSE,
    'open',
    '2027-04-15'
  )
ON CONFLICT (id) DO NOTHING;

-- 2. Candidates (Ứng viên Tokutei Indonesia mẫu)
INSERT INTO public.candidates (
  id, candidate_code, full_name, full_name_kana, email, phone,
  date_of_birth, gender, nationality, jlpt_level, tokutei_sector, tokutei_cert_passed,
  location_status, current_prefecture, visa_type, visa_expires_at,
  source_channel, stage, ai_match_score, notes
) VALUES
  (
    '22222222-2222-4222-8222-222222222201',
    'CAND-2026-0001',
    'Siti Rahmawati',
    'スィティ・ラフマワティ',
    'siti.rahmawati@example.com',
    '+6281234567001',
    '1999-05-14',
    'female',
    'Indonesia',
    'N3',
    'kaigo',
    TRUE,
    'japan_tts',
    'Osaka',
    'Technical Intern Training 2',
    '2027-02-20',
    'whatsapp',
    'interview',
    92.50,
    'Hoàn thành 3 năm TTS Kaigo tại Osaka, giao tiếp tiếng Nhật tốt.'
  ),
  (
    '22222222-2222-4222-8222-222222222202',
    'CAND-2026-0002',
    'Budi Santoso',
    'ブディ・サントソ',
    'budi.santoso@example.com',
    '+6281234567002',
    '1997-11-02',
    'male',
    'Indonesia',
    'N4',
    'food_beverage_manufacturing',
    TRUE,
    'vietnam',
    NULL,
    NULL,
    NULL,
    'whatsapp',
    'rirekisho',
    86.00,
    'Đã đỗ kỳ thi Tokutei Thực phẩm tại Jakarta, sẵn sàng bay.'
  ),
  (
    '22222222-2222-4222-8222-222222222203',
    'CAND-2026-0003',
    'Agus Pratama',
    'アグス・プラタマ',
    'agus.pratama@example.com',
    '+81801234503',
    '2000-08-22',
    'male',
    'Indonesia',
    'N3',
    'food_service',
    TRUE,
    'japan_student',
    'Tokyo',
    'Student',
    '2027-03-10',
    'line',
    'naitei',
    94.00,
    'Du học sinh Indonesia tốt nghiệp Senmon tại Tokyo, đã có chứng chỉ Ngoại thực.'
  )
ON CONFLICT (id) DO NOTHING;

-- 3. Applications (Ghép ứng viên với đơn tuyển)
INSERT INTO public.applications (
  id, candidate_id, job_order_id, stage, ai_match_score,
  ai_match_reasoning, interview_scheduled_at, naitei_date
) VALUES
  (
    '33333333-3333-4333-8333-333333333301',
    '22222222-2222-4222-8222-222222222201',
    '11111111-1111-4111-8111-111111111101',
    'interview',
    92.50,
    'Khớp 100% ngành Kaigo, đã có JLPT N3 và đang cư trú tại Osaka.',
    '2026-12-15T05:00:00Z',
    NULL
  ),
  (
    '33333333-3333-4333-8333-333333333302',
    '22222222-2222-4222-8222-222222222202',
    '11111111-1111-4111-8111-111111111102',
    'rirekisho',
    86.00,
    'Đạt N4 + chứng chỉ Thực phẩm, cần hoàn thiện bản Rirekisho tiếng Nhật.',
    NULL,
    NULL
  ),
  (
    '33333333-3333-4333-8333-333333333303',
    '22222222-2222-4222-8222-222222222203',
    '11111111-1111-4111-8111-111111111103',
    'naitei',
    94.00,
    'Ứng viên đang ở Tokyo, tiếng Nhật N3 lưu loát, đã nhận Naitei.',
    '2026-12-01T06:00:00Z',
    '2026-12-05'
  )
ON CONFLICT (id) DO NOTHING;

-- 4. Documents (Hồ sơ giấy tờ mẫu)
INSERT INTO public.documents (
  id, candidate_id, application_id, doc_type, file_name,
  storage_path, mime_type, expires_at
) VALUES
  (
    '44444444-4444-4444-8444-444444444401',
    '22222222-2222-4222-8222-222222222201',
    '33333333-3333-4333-8333-333333333301',
    'zairyu_card',
    'siti-rahmawati-zairyu-card.pdf',
    'candidates/22222222-2222-4222-8222-222222222201/zairyu-card.pdf',
    'application/pdf',
    '2027-02-20'
  ),
  (
    '44444444-4444-4444-8444-444444444402',
    '22222222-2222-4222-8222-222222222202',
    '33333333-3333-4333-8333-333333333302',
    'tokutei_certificate',
    'budi-santoso-food-cert.pdf',
    'candidates/22222222-2222-4222-8222-222222222202/food-cert.pdf',
    'application/pdf',
    NULL
  )
ON CONFLICT (id) DO NOTHING;

-- 5. Conversations (Hội thoại mẫu)
INSERT INTO public.conversations (
  id, candidate_id, application_id, channel, direction, sender_name, content
) VALUES
  (
    '55555555-5555-4555-8555-555555555501',
    '22222222-2222-4222-8222-222222222201',
    '33333333-3333-4333-8333-333333333301',
    'whatsapp',
    'outbound',
    'Recruiter Bot',
    'Chào Siti Rahmawati, lịch phỏng vấn với Sakura Care Medical Corp. đã được chốt vào 14:00 giờ Nhật ngày 15/12/2026.'
  )
ON CONFLICT (id) DO NOTHING;

-- 6. Activities (Nhật ký tác nghiệp mẫu)
INSERT INTO public.activities (
  id, candidate_id, job_order_id, application_id, activity_type, title, description
) VALUES
  (
    '66666666-6666-4666-8666-666666666601',
    '22222222-2222-4222-8222-222222222201',
    '11111111-1111-4111-8111-111111111101',
    '33333333-3333-4333-8333-333333333301',
    'interview',
    'Chốt lịch phỏng vấn vòng 1 với Sakura Care',
    'Phỏng vấn online qua Zoom cùng Quản lý viện dưỡng lão và phiên dịch.'
  )
ON CONFLICT (id) DO NOTHING;

-- 7. Approvals (Yêu cầu phê duyệt mẫu)
INSERT INTO public.approvals (
  id, entity_type, entity_id, approval_type, status, request_notes
) VALUES
  (
    '77777777-7777-4777-8777-777777777701',
    'application',
    '33333333-3333-4333-8333-333333333303',
    'coe_submission',
    'pending',
    'Hồ sơ chuyển đổi tư cách lưu trú sang Tokutei của Agus Pratama đã đủ giấy tờ, đề nghị duyệt nộp Cục XNC.'
  )
ON CONFLICT (id) DO NOTHING;

-- 8. Audit Logs (Nhật ký kiểm toán mẫu)
INSERT INTO public.audit_logs (
  id, actor_role, action, entity_type, entity_id, after_data
) VALUES
  (
    '88888888-8888-4888-8888-888888888801',
    'system_seed',
    'SEED_INITIALIZED',
    'system',
    NULL,
    '{"candidates": 3, "job_orders": 3, "applications": 3}'::jsonb
  )
ON CONFLICT (id) DO NOTHING;
