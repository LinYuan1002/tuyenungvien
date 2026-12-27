import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Workspace-1: Candidates and Applications are merged into one sidebar entry", () => {
  const shell = read("src/components/layout/dashboard-shell.tsx");
  assert.match(shell, /href:\s*["']\/candidates["'][^}]*badge:\s*["']Ứng viên & Hồ sơ["']/);
  assert.doesNotMatch(shell, /href:\s*["']\/applications["']/);
  assert.match(shell, /"\/candidates":\s*\{[^}]*Ứng viên & Hồ sơ ứng tuyển/);
});

test("Workspace-2: /applications redirects into the unified applications view and overview links there", () => {
  const page = read("src/app/(dashboard)/applications/page.tsx");
  assert.match(page, /redirect\(["']\/candidates\?view=applications["']\)/);

  const overview = read("src/components/dashboard/overview-client.tsx");
  assert.match(overview, /href:\s*["']\/candidates\?view=applications["']/);

  const candidatesPage = read("src/app/(dashboard)/candidates/page.tsx");
  assert.match(candidatesPage, /view === "applications" \? "applications" : "candidates"/);
});

test("Workspace-3: Applications panel is read-only, role-guarded, RLS-scoped, and no-store", () => {
  const api = read("src/app/api/applications/route.ts");
  assert.match(api, /requirePermission\(["']candidates:read["']\)/);
  assert.match(api, /\.from\(["']applications["']\)/);
  assert.match(api, /candidates\(full_name, candidate_code, jlpt_level\)/);
  assert.match(api, /job_orders\(title, company_name, order_code\)/);
  assert.match(api, /NO_STORE_HEADERS/);
  assert.doesNotMatch(api, /export async function (POST|PUT|PATCH|DELETE)/);

  const panel = read("src/components/applications/applications-panel.tsx");
  assert.match(panel, /fetch\(["']\/api\/applications["'],\s*\{\s*cache:\s*["']no-store["']/);
  assert.match(panel, /PIPELINE_STAGES/);
  assert.match(panel, /\/candidates\/\$\{app\.candidate_id\}/);
});

test("Workspace-4: Unified Candidates client switches views via URL and lazy-loads applications", () => {
  const client = read("src/components/candidates/candidates-client.tsx");
  assert.match(client, /import \{ ApplicationsPanel \} from "@\/components\/applications\/applications-panel"/);
  assert.match(client, /initialView = "candidates"/);
  assert.match(client, /view === "applications" && \(/);
  assert.match(client, /<ApplicationsPanel/);
  assert.match(client, /params\.set\("view", "applications"\)/);
  assert.match(client, /router\.replace\(/);
});
