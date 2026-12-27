import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  getActivityTypeLabel,
  getApprovalTypeLabel,
  getContactChannelLabel,
  getDocumentTypeLabel,
  getTokuteiSectorLabel,
  getTokuteiSectorNameVi,
} from "../../src/lib/utils/tokutei.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Detail-Label-1: hyphenated/uppercase sector codes resolve to Vietnamese Tokutei labels", () => {
  assert.equal(
    getTokuteiSectorNameVi("food-beverage-manufacturing"),
    "Chế biến thực phẩm & Đồ uống"
  );
  assert.equal(
    getTokuteiSectorNameVi("Food Service"),
    "Nhà hàng / Ẩm thực"
  );
  assert.equal(
    getTokuteiSectorNameVi("food-manufacturing"),
    "Chế biến thực phẩm & Đồ uống"
  );
  assert.match(getTokuteiSectorLabel("kaigo"), /Điều dưỡng \(Kaigo\)/);
  assert.equal(getTokuteiSectorNameVi("custom_legacy"), "custom_legacy");
});

test("Detail-Label-2: raw channel, document, approval, and activity keys have Vietnamese labels", () => {
  assert.equal(getContactChannelLabel("whatsapp"), "WhatsApp");
  assert.equal(getContactChannelLabel("WHATSAPP"), "WhatsApp");
  assert.equal(getContactChannelLabel("messenger"), "Messenger");
  assert.equal(getContactChannelLabel("facebook"), "Messenger");
  assert.equal(getContactChannelLabel("instagram"), "Instagram");
  assert.equal(getContactChannelLabel("phone"), "Điện thoại");
  assert.equal(getContactChannelLabel("zalo_oa"), "Zalo OA");
  assert.equal(getContactChannelLabel(null), "—");

  assert.equal(getDocumentTypeLabel("zairyu_card"), "Thẻ cư trú (Zairyu Card)");
  assert.equal(getDocumentTypeLabel("tokutei_certificate"), "Chứng chỉ kỹ năng Tokutei");
  assert.equal(getDocumentTypeLabel("unknown_doc"), "unknown_doc");

  assert.equal(getApprovalTypeLabel("candidate_deletion"), "Xóa hồ sơ ứng viên");
  assert.equal(getApprovalTypeLabel("outbound_reply"), "Gửi tin nhắn tư vấn");

  assert.equal(getActivityTypeLabel("follow_up"), "Lịch chăm sóc");
  assert.equal(getActivityTypeLabel("stage_change"), "Đổi trạng thái");
  assert.equal(getActivityTypeLabel("note"), "Ghi chú");
});

test("Detail-Label-3: candidate detail is fully Vietnamese and contact channels are only WhatsApp, Messenger, Instagram", () => {
  const detail = read("src/components/candidates/candidate-detail-client.tsx");
  for (const label of [
    "Tổng quan",
    "Thông tin cá nhân",
    "Tiếng Nhật",
    "Kinh nghiệm",
    "Giấy tờ",
    "Hồ sơ ứng tuyển",
    "Lịch sử tư vấn",
    "Ghi chú & chăm sóc",
  ]) {
    assert.ok(detail.includes(label), `Missing Vietnamese tab: ${label}`);
  }
  assert.doesNotMatch(detail, /label: "(Overview|Personal Information|Japanese Language|Experience|Documents|Conversations|Activities)"/);
  assert.doesNotMatch(detail, /Quay lại danh sách Candidates/);
  assert.doesNotMatch(detail, /AI Match|Private Storage|\(Follow-up\)|Lưu vào Activities/);
  assert.match(detail, /getContactChannelLabel\(item\.channel\)/);
  assert.match(detail, /getDocumentTypeLabel\(doc\.doc_type\)/);
  assert.match(detail, /getApprovalTypeLabel\(ap\.approval_type\)/);
  assert.match(detail, /getActivityTypeLabel\(item\.activity_type\)/);
  assert.match(detail, /CONTACT_CHANNEL_OPTIONS = \[[\s\S]*value: "whatsapp"[\s\S]*value: "messenger"[\s\S]*value: "instagram"/);
  assert.doesNotMatch(detail, /<option value="(zalo|line|phone|email|internal)">/);
  assert.match(detail, /useState\("whatsapp"\)/);

  const badge = read("src/components/shared/data-states.tsx");
  assert.match(badge, /STATUS_LABELS_VI/);
  assert.match(badge, /PIPELINE_STAGES\.map/);
  assert.match(badge, /label \?\? STATUS_LABELS_VI\[value\] \?\? value/);
});

test("Detail-Label-4: conversation schema/service accept and persist WhatsApp, Messenger, Instagram without breaking legacy mapping", () => {
  const schema = read("src/modules/candidates/schema.ts");
  assert.match(schema, /"whatsapp",\s*"messenger",\s*"instagram"/);
  assert.match(schema, /\.default\("whatsapp"\)/);

  const persistence = read("src/modules/omnichannel/thread-persistence.ts");
  assert.match(persistence, /whatsapp: "whatsapp"/);
  assert.match(persistence, /messenger: "messenger"/);
  assert.match(persistence, /instagram: "instagram"/);

  const service = read("src/modules/candidates/service.ts");
  assert.match(service, /externalThreadId: `candidate-log:\$\{input\.channel\}`/);
  assert.match(service, /select\("id, channel, metadata"\)/);
  assert.match(service, /metadata\.channel_code/);
});
