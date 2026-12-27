import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildLocalImagePrompt,
  buildLocalMarketingContent,
  buildLocalStoryboard,
  buildLocalVideoPrompt,
  LOCAL_FALLBACK_MODEL,
} from "../../src/modules/marketing/fallback.ts";
import { buildMarketingContentSystemPrompt } from "../../src/modules/marketing/prompts.ts";

const ROOT = process.cwd();

const BASE_JOB = {
  order_code: "TBINDOG160",
  title: "Kaigo",
  tokutei_sector: "kaigo",
  sub_sector: "Chăm sóc điều dưỡng",
  prefecture: "Hokkaido",
  city: "Sapporo",
  required_jlpt: "N4",
  accept_jft_basic: true,
  preferred_gender: "male",
  headcount: 5,
  base_salary_jpy: 195000,
  housing_support: true,
  deadline_at: "2026-12-31T00:00:00.000Z",
};

test("Marketing-6: Local fallback generates complete job-aware content + image/video prompts + storyboard in every language", () => {
  for (const language of ["id", "vi", "ja"]) {
    for (const platform of ["facebook", "instagram", "tiktok"]) {
      const content = buildLocalMarketingContent({
        jobOrder: BASE_JOB,
        language,
        platform,
        tone: "friendly",
        extraNotes: "Hotline/Zalo: 0901 234 567, phỏng vấn online tuần tới",
      });

      assert.ok(content.headline.trim().length > 5, `${language}/${platform}: headline`);
      assert.ok(content.caption.includes("TBINDOG160"), `${language}/${platform}: order code in caption`);
      assert.ok(content.caption.includes("Hokkaido"), `${language}/${platform}: prefecture in caption`);
      assert.ok(content.caption.includes("Sapporo"), `${language}/${platform}: city in caption`);
      assert.ok(content.caption.includes("Chăm sóc điều dưỡng"), `${language}/${platform}: sector in caption`);
      assert.ok(content.caption.includes("195,000"), `${language}/${platform}: salary in caption`);
      assert.ok(content.callToAction.trim().length > 10, `${language}/${platform}: CTA`);
      assert.ok(content.vietnameseSummary.includes("TBINDOG160"), `${language}/${platform}: VI summary`);

      assert.ok(content.hashtags.length >= 6 && content.hashtags.length <= 10, `${language}/${platform}: hashtag count`);
      for (const tag of content.hashtags) {
        assert.match(tag, /^#\S+$/, `${language}/${platform}: hashtag format ${tag}`);
      }

      assert.ok(content.imagePrompt.length > 200, `${language}/${platform}: imagePrompt detail`);
      assert.ok(content.imagePrompt.includes("TBINDOG160"), `${language}/${platform}: imagePrompt order code`);
      assert.ok(content.imagePrompt.includes("Hokkaido"), `${language}/${platform}: imagePrompt location`);
      assert.ok(content.imagePrompt.includes("195,000"), `${language}/${platform}: imagePrompt salary`);
      assert.match(content.imagePrompt, /no watermarks?/i);
      assert.match(content.imagePrompt, /no visa guarantee/i);

      assert.ok(content.videoPrompt.length > 150, `${language}/${platform}: videoPrompt detail`);
      assert.ok(content.videoPrompt.includes("Hokkaido"), `${language}/${platform}: videoPrompt location`);
      assert.match(content.videoPrompt, /no watermark/i);

      assert.equal(content.storyboard.length, 3, `${language}/${platform}: 3 storyboard scenes`);
      for (const scene of content.storyboard) {
        assert.ok(scene.second && scene.visual && scene.voiceover);
      }
      assert.equal(content.model, LOCAL_FALLBACK_MODEL);
      assert.equal(content.isFallback, undefined);
    }
  }
});

test("Marketing-7: Local fallback never invents salary/benefits when base_salary_jpy is absent and avoids 100% visa claims", () => {
  const jobWithoutSalary = {
    ...BASE_JOB,
    base_salary_jpy: null,
  };

  for (const language of ["id", "vi", "ja"]) {
    const content = buildLocalMarketingContent({
      jobOrder: jobWithoutSalary,
      language,
      platform: "facebook",
      tone: "urgent",
    });

    assert.doesNotMatch(content.caption, /195,000|¥\s?\d/, `${language}: no invented salary in caption`);
    assert.doesNotMatch(content.imagePrompt, /195,000|¥\s?\d/, `${language}: no invented salary in imagePrompt`);
    assert.doesNotMatch(content.videoPrompt, /195,000|¥\s?\d/, `${language}: no invented salary in videoPrompt`);
    assert.doesNotMatch(content.caption, /100%/, `${language}: no visa guarantee claim`);
    assert.match(content.caption, /TBINDOG160/);
    assert.match(content.caption, /Hokkaido/);
  }
});

test("Marketing-8: Local fallback keeps hotline/extra notes verbatim in caption + image prompt and handles custom topics", () => {
  const note = "Hotline/Zalo: 0901 234 567 - phỏng vấn online 20/12";
  for (const language of ["id", "vi", "ja"]) {
    const content = buildLocalMarketingContent({
      jobOrder: BASE_JOB,
      language,
      platform: "facebook",
      tone: "professional",
      extraNotes: note,
    });
    assert.ok(content.caption.includes(note), `${language}: caption keeps phone/hotline verbatim`);
    assert.ok(content.imagePrompt.includes(note), `${language}: imagePrompt keeps contact footer`);
  }

  const directImage = buildLocalImagePrompt({
    jobOrder: BASE_JOB,
    language: "vi",
    platform: "facebook",
    tone: "friendly",
  });
  assert.match(directImage, /TBINDOG160/);
  assert.match(directImage, /N4/);
  assert.match(directImage, /5/);
  assert.match(directImage, /195,000/);

  const directVideo = buildLocalVideoPrompt({
    jobOrder: BASE_JOB,
    language: "id",
    platform: "tiktok",
    tone: "friendly",
  });
  assert.match(directVideo, /8-10 second/);
  assert.match(directVideo, /TBINDOG160|Lowongan/);

  const scenes = buildLocalStoryboard({
    jobOrder: BASE_JOB,
    language: "vi",
    platform: "tiktok",
    tone: "friendly",
  });
  assert.equal(scenes.length, 3);

  const custom = buildLocalMarketingContent({
    jobOrder: null,
    customTopic: "Lớp luyện thi JFT-Basic miễn phí cho ứng viên Indonesia",
    language: "vi",
    platform: "tiktok",
    tone: "urgent",
  });
  assert.ok(custom.caption.includes("Lớp luyện thi JFT-Basic miễn phí cho ứng viên Indonesia"));
  assert.ok(custom.imagePrompt.length > 150);
  assert.ok(custom.videoPrompt.length > 150);
  assert.equal(custom.storyboard.length, 3);
  assert.equal(custom.headline.includes("Thông tin mới"), true);
});

test("Marketing-9: Content generation uses multi-key Gemini fallback, schema fallback, and offline fallback instead of dead-ending", () => {
  const serviceSrc = fs.readFileSync(
    path.join(ROOT, "src/modules/marketing/service.ts"),
    "utf8"
  );
  const routeSrc = fs.readFileSync(
    path.join(ROOT, "src/app/api/marketing/content/route.ts"),
    "utf8"
  );
  const clientSrc = fs.readFileSync(
    path.join(ROOT, "src/modules/ai-providers/client.ts"),
    "utf8"
  );
  const uiSrc = fs.readFileSync(
    path.join(ROOT, "src/components/marketing/marketing-studio-client.tsx"),
    "utf8"
  );

  // Service: tries every usable Gemini key, tolerates schema 400 by retrying plain JSON, falls back locally.
  assert.match(serviceSrc, /resolveGeminiApiKeys\(userContext\)/);
  assert.match(serviceSrc, /INVALID_REQUEST.*useSchema/);
  assert.match(serviceSrc, /hasStructuredMarketingJson/);
  assert.match(serviceSrc, /buildLocalMarketingContent/);
  assert.match(serviceSrc, /isFallback:\s*true/);
  assert.match(serviceSrc, /LOCAL_QUICK_MODEL/);
  assert.match(serviceSrc, /parseMarketingContentJson\(\s*rawText,\s*`gemini:\$\{model\}`/);

  // Route accepts quick mode and surfaces fallback metadata while keeping ok: true.
  assert.match(routeSrc, /quick:\s*z\.boolean\(\)\.optional\(\)/);
  assert.match(routeSrc, /quick:\s*input\.quick === true/);
  assert.match(routeSrc, /isFallback:\s*Boolean\(result\.isFallback\)/);

  // Client filters placeholder/short Gemini keys before wasting requests.
  assert.match(clientSrc, /isUsableGeminiApiKey/);
  assert.match(clientSrc, /key\.length < 20/);

  // Studio exposes explicit offline generation, fallback retry, and local prompt refill.
  assert.match(uiSrc, /Tạo nhanh Offline \(không cần AI\)/);
  assert.match(uiSrc, /requestContent\(true\)/);
  assert.match(uiSrc, /requestContent\(false\)/);
  assert.match(uiSrc, /handleRefillLocalPrompts/);
  assert.match(uiSrc, /Thử lại Gemini/);
  assert.match(uiSrc, /buildLocalMarketingContent/);
});

test("Marketing-10: System prompt explicitly preserves phone/contact notes without inventing phone numbers", () => {
  const sys = buildMarketingContentSystemPrompt();
  assert.match(sys, /số điện thoại/i);
  assert.match(sys, /không tự đổi số/i);
  assert.match(sys, /KHÔNG BAO GIỜ tự bịa mức lương/);
});

test("Marketing-11: Fallback image/video prompts always stay within the 1500-char API validation limit", () => {
  const longNotes = `Hotline: 0901 234 567 ${"nội dung ghi chú dài ".repeat(60)}`;
  const longSector = {
    ...BASE_JOB,
    sub_sector: "Chế biến thực phẩm và đóng gói công nghiệp Nhật Bản ".repeat(2).trim(),
    city: "Thành phố Sapporo Hokkaido",
  };

  for (const language of ["id", "vi", "ja"]) {
    for (const platform of ["facebook", "instagram", "tiktok"]) {
      const content = buildLocalMarketingContent({
        jobOrder: longSector,
        language,
        platform,
        tone: "urgent",
        extraNotes: longNotes,
      });
      assert.ok(content.imagePrompt.length <= 1500, `${language}/${platform}: imagePrompt ${content.imagePrompt.length} > 1500`);
      assert.ok(content.videoPrompt.length <= 1500, `${language}/${platform}: videoPrompt ${content.videoPrompt.length} > 1500`);
      assert.ok(content.caption.includes("0901 234 567"), `${language}: phone still preserved in caption`);
    }
  }
});
