import test from "node:test";
import assert from "node:assert/strict";

import { computeDraftContentSha256 } from "../../src/modules/ai/canonical-hash.ts";
import {
  canRoleDecideApproval,
  verifyApprovalForDelivery,
} from "../../src/modules/approvals/rules.ts";

test("Phase3-1: RBAC approval decision authority (6 roles + risk_level boundaries)", () => {
  // SUPER_ADMIN & ADMIN can approve low/medium/high, NEVER blocked
  assert.equal(
    canRoleDecideApproval({ role: "SUPER_ADMIN", approvalType: "outbound_reply", riskLevel: "high", decision: "approved" }).allowed,
    true
  );
  assert.equal(
    canRoleDecideApproval({ role: "ADMIN", approvalType: "candidate_deletion", riskLevel: null, decision: "approved" }).allowed,
    true
  );
  assert.equal(
    canRoleDecideApproval({ role: "SUPER_ADMIN", approvalType: "outbound_reply", riskLevel: "blocked", decision: "approved" }).allowed,
    false
  );

  // CONSULTANT can approve ONLY low/medium outbound_reply
  assert.equal(
    canRoleDecideApproval({ role: "CONSULTANT", approvalType: "outbound_reply", riskLevel: "low", decision: "approved" }).allowed,
    true
  );
  assert.equal(
    canRoleDecideApproval({ role: "CONSULTANT", approvalType: "outbound_reply", riskLevel: "medium", decision: "approved" }).allowed,
    true
  );
  assert.equal(
    canRoleDecideApproval({ role: "CONSULTANT", approvalType: "outbound_reply", riskLevel: "high", decision: "approved" }).allowed,
    false
  );
  assert.equal(
    canRoleDecideApproval({ role: "CONSULTANT", approvalType: "profile_update", riskLevel: "low", decision: "approved" }).allowed,
    false
  );

  // RECRUITER, DOCUMENT_STAFF, VIEWER cannot decide approvals
  for (const role of ["RECRUITER", "DOCUMENT_STAFF", "VIEWER"]) {
    assert.equal(
      canRoleDecideApproval({ role, approvalType: "outbound_reply", riskLevel: "low", decision: "approved" }).allowed,
      false,
      `${role} must NOT be allowed to approve`
    );
  }
});

test("Phase3-2: Delivery Gate enforces exact Hash v1, language, non-invalidated, non-expired approval", () => {
  const draftContent = "Halo Kak, syarat Tokutei Ginou 1 adalah lulus JLPT N4 atau JFT-Basic.";
  const hash = computeDraftContentSha256({
    draftKind: "outbound_reply",
    targetLanguage: "id",
    draftContent,
  });

  const baseRevision = {
    id: "rev-1",
    draft_kind: "outbound_reply",
    target_language: "id",
    draft_content: draftContent,
    suggested_payload: {},
    content_sha256: hash,
    risk_level: "low",
  };

  const baseApproval = {
    id: "appr-1",
    status: "approved",
    approval_type: "outbound_reply",
    draft_revision_id: "rev-1",
    content_sha256: hash,
    decided_by: "staff-1",
    invalidated_at: null,
    expires_at: "2099-01-01T00:00:00Z",
  };

  // 1. Valid approved delivery passes
  const ok = verifyApprovalForDelivery({
    approval: baseApproval,
    revision: baseRevision,
    outboundContent: `  ${draftContent}\r\n`,
    outboundLanguage: "ID",
  });
  assert.equal(ok.ok, true);

  // 2. Unapproved (pending) blocked with 403 APPROVAL_REQUIRED
  const pending = verifyApprovalForDelivery({
    approval: { ...baseApproval, status: "pending" },
    revision: baseRevision,
    outboundContent: draftContent,
    outboundLanguage: "id",
  });
  assert.equal(pending.ok, false);
  if (!pending.ok) {
    assert.equal(pending.httpStatus, 403);
    assert.equal(pending.code, "APPROVAL_REQUIRED");
  }

  // 3. Invalidated (post-edit) blocked with 409 APPROVAL_INVALIDATED
  const invalidated = verifyApprovalForDelivery({
    approval: { ...baseApproval, status: "invalidated", invalidated_at: "2026-12-09T00:00:00Z" },
    revision: baseRevision,
    outboundContent: draftContent,
    outboundLanguage: "id",
  });
  assert.equal(invalidated.ok, false);
  if (!invalidated.ok) {
    assert.equal(invalidated.httpStatus, 409);
    assert.equal(invalidated.code, "APPROVAL_INVALIDATED");
  }

  // 4. Expired approval blocked with 409 APPROVAL_EXPIRED
  const expired = verifyApprovalForDelivery({
    approval: { ...baseApproval, expires_at: "2020-01-01T00:00:00Z" },
    revision: baseRevision,
    outboundContent: draftContent,
    outboundLanguage: "id",
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.httpStatus, 409);
    assert.equal(expired.code, "APPROVAL_EXPIRED");
  }

  // 5. Tampered outbound content blocked with 409 CONTENT_TAMPERED
  const tampered = verifyApprovalForDelivery({
    approval: baseApproval,
    revision: baseRevision,
    outboundContent: `${draftContent} Pasti 100% lolos visa!`,
    outboundLanguage: "id",
  });
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.httpStatus, 409);
    assert.equal(tampered.code, "CONTENT_TAMPERED");
  }

  // 6. Language mismatch blocked with 409 CONTENT_TAMPERED
  const wrongLang = verifyApprovalForDelivery({
    approval: baseApproval,
    revision: baseRevision,
    outboundContent: draftContent,
    outboundLanguage: "vi",
  });
  assert.equal(wrongLang.ok, false);
  if (!wrongLang.ok) {
    assert.equal(wrongLang.httpStatus, 409);
    assert.equal(wrongLang.code, "CONTENT_TAMPERED");
  }

  // 7. Hash mismatch blocked with 409 HASH_MISMATCH
  const hashMismatch = verifyApprovalForDelivery({
    approval: { ...baseApproval, content_sha256: "a".repeat(64) },
    revision: baseRevision,
    outboundContent: draftContent,
    outboundLanguage: "id",
  });
  assert.equal(hashMismatch.ok, false);
  if (!hashMismatch.ok) {
    assert.equal(hashMismatch.httpStatus, 409);
    assert.equal(hashMismatch.code, "HASH_MISMATCH");
  }
});
