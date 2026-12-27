import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  filterDiscoveryCandidates,
  parseMetaDiscoveryPayload,
  parseZaloOADiscoveryPayload,
} from "../../src/modules/omnichannel/social-discovery-parser.ts";

const ROOT = process.cwd();

test("Social-5: Page token discovery extracts Fanpage + linked Instagram without echoing the input token", () => {
  const inputToken = "EAAB_page_token_example_123456";
  const parsed = parseMetaDiscoveryPayload(
    {
      me: {
        id: "109876543210987",
        name: "Tuyển dụng Tokutei Nhật Bản",
        category: "Recruiter",
        instagram_business_account: {
          id: "17841400000000001",
          username: "tokutei.japan.jobs",
        },
      },
      pages: { data: [] },
      businesses: { data: [] },
    },
    inputToken
  );

  assert.equal(parsed.candidates.length, 2);
  const messenger = parsed.candidates.find((c) => c.channelCode === "messenger");
  const instagram = parsed.candidates.find((c) => c.channelCode === "instagram");
  assert.ok(messenger);
  assert.equal(messenger.externalAccountId, "109876543210987");
  assert.equal(messenger.tokenSource, "input");
  assert.equal(messenger.accessToken, undefined);
  assert.ok(instagram);
  assert.equal(instagram.externalAccountId, "17841400000000001");
  assert.equal(instagram.accountName, "@tokutei.japan.jobs");
});

test("Social-6: User/System token discovery lists Pages (with per-page token), IG accounts and WhatsApp numbers", () => {
  const inputToken = "EAAB_user_token_example_123456";
  const parsed = parseMetaDiscoveryPayload(
    {
      me: { id: "user_999", name: "Nguyen Van Admin" },
      pages: {
        data: [
          {
            id: "111222333",
            name: "Fanpage A",
            access_token: "EAAB_page_token_A",
            instagram_business_account: {
              id: "17841400000000002",
              username: "fanpage_a.ig",
            },
          },
          {
            id: "444555666",
            name: "Fanpage B",
            access_token: "EAAB_page_token_B",
          },
        ],
      },
      businesses: {
        data: [
          {
            id: "biz_1",
            name: "Công ty ABC",
            owned_whatsapp_business_accounts: {
              data: [
                {
                  id: "waba_1",
                  name: "WABA ABC",
                  phone_numbers: {
                    data: [
                      {
                        id: "123456789012345",
                        display_phone_number: "+62 812-0000-0000",
                        verified_name: "ABC Recruitment",
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
    inputToken
  );

  const messengers = parsed.candidates.filter((c) => c.channelCode === "messenger");
  const instagrams = parsed.candidates.filter((c) => c.channelCode === "instagram");
  const whatsapps = parsed.candidates.filter((c) => c.channelCode === "whatsapp");

  // The personal user profile must NOT be offered as a Page.
  assert.equal(messengers.length, 2);
  assert.ok(messengers.every((c) => c.externalAccountId !== "user_999"));
  assert.ok(messengers.every((c) => c.tokenSource === "page"));
  assert.equal(
    messengers.find((c) => c.externalAccountId === "111222333")?.accessToken,
    "EAAB_page_token_A"
  );

  assert.equal(instagrams.length, 1);
  assert.equal(instagrams[0].accountName, "@fanpage_a.ig");
  assert.equal(instagrams[0].accessToken, "EAAB_page_token_A");

  assert.equal(whatsapps.length, 1);
  assert.equal(whatsapps[0].externalAccountId, "123456789012345");
  assert.match(whatsapps[0].accountName, /ABC Recruitment/);
  assert.equal(whatsapps[0].tokenSource, "input");
});

test("Social-7: Zalo OA discovery parses getoa payload and rejects error payloads", () => {
  const ok = parseZaloOADiscoveryPayload({
    error: 0,
    data: { oa_id: "4123456789012345678", name: "Tuyển Dụng Nhật Bản OA" },
  });
  assert.equal(ok.candidates.length, 1);
  assert.equal(ok.candidates[0].channelCode, "zalo_oa");
  assert.equal(ok.candidates[0].externalAccountId, "4123456789012345678");
  assert.equal(ok.candidates[0].accountName, "Tuyển Dụng Nhật Bản OA");

  const bad = parseZaloOADiscoveryPayload({
    error: -216,
    message: "Invalid access token",
  });
  assert.equal(bad.candidates.length, 0);
  assert.ok(bad.warnings.length > 0);
});

test("Social-8: Discovery filters by requested provider/channel and gives a helpful WhatsApp hint", () => {
  const all = parseMetaDiscoveryPayload(
    {
      me: {
        id: "page_1",
        name: "Fanpage",
        category: "Recruiter",
        instagram_business_account: { id: "ig_1", username: "ig_user" },
      },
    },
    "EAAB_token_1234567890"
  );

  assert.equal(filterDiscoveryCandidates(all, "meta").candidates.length, 2);
  assert.deepEqual(
    filterDiscoveryCandidates(all, "instagram").candidates.map((c) => c.channelCode),
    ["instagram"]
  );

  const waOnly = filterDiscoveryCandidates(all, "whatsapp");
  assert.equal(waOnly.candidates.length, 0);
  assert.match(waOnly.warnings.join(" "), /Phone Number ID/i);
});

test("Social-9: Discover route is admin-only, rate-limited, no-store, and sends tokens in Authorization header", () => {
  const routeSrc = fs.readFileSync(
    path.join(ROOT, "src/app/api/channels/accounts/discover/route.ts"),
    "utf8"
  );
  assert.match(routeSrc, /requireRole\(\["SUPER_ADMIN",\s*"ADMIN"\]\)/);
  assert.match(routeSrc, /checkRateLimit\(/);
  assert.match(routeSrc, /Cache-Control["']:\s*["']no-store/);

  const serverSrc = fs.readFileSync(
    path.join(ROOT, "src/modules/omnichannel/social-discovery.ts"),
    "utf8"
  );
  assert.match(serverSrc, /import "server-only"/);
  assert.match(serverSrc, /Authorization:\s*`Bearer \$\{accessToken\}`/);
  assert.doesNotMatch(serverSrc, /[?&]access_token=/);

  const uiSrc = fs.readFileSync(
    path.join(ROOT, "src/components/settings/channel-connections-panel.tsx"),
    "utf8"
  );
  assert.match(uiSrc, /\/api\/channels\/accounts\/discover/);
  assert.match(uiSrc, /Kết nối nhanh 1 bước/i);
});
