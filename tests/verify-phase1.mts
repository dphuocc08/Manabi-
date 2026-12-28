/**
 * Giai đoạn 1 – kiểm thử tự động:
 *  1. Dữ liệu localStorage của bản cũ (fixture Giai đoạn 0) được bản Vite/TS đọc nguyên vẹn,
 *     kể cả quiz đang làm (mimi_active_batch_session).
 *  2. Service worker sinh từ build bỏ qua yêu cầu xác thực/OAuth/Supabase.
 *  3. dist/ không còn biến toàn cục Mimi*, Tailwind CDN và dùng đúng base Pages.
 *
 * Chạy: npm test   (sau khi đã `npm run build`)
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { getProductionBasePath } from "../src/base-path.ts";
import { createDataFetch } from "./data-fetch.mts";

const root = process.cwd();
let passed = 0;
function ok(label: string): void {
    passed++;
    console.log(`  ✓ ${label}`);
}

// ---------- Môi trường giả lập trình duyệt tối thiểu ----------
class MemoryStorage {
    private map = new Map<string, string>();
    get length() { return this.map.size; }
    key(i: number) { return [...this.map.keys()][i] ?? null; }
    getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
    setItem(k: string, v: string) { this.map.set(k, String(v)); }
    removeItem(k: string) { this.map.delete(k); }
    clear() { this.map.clear(); }
}
const g = globalThis as any;
g.localStorage = new MemoryStorage();
const target = new EventTarget();
g.window = g;
g.addEventListener = target.addEventListener.bind(target);
g.removeEventListener = target.removeEventListener.bind(target);
g.dispatchEvent = target.dispatchEvent.bind(target);

const fixture = JSON.parse(
    fs.readFileSync(path.join(root, "tests/fixtures/phase0-legacy-storage.json"), "utf8")
) as Record<string, string>;
for (const [k, v] of Object.entries(fixture)) g.localStorage.setItem(k, v);
const before = JSON.stringify(fixture);

// ---------- 1. Nâng cấp dữ liệu bản cũ ----------
console.log("1) Dữ liệu bản cũ sau nâng cấp");
const server = await createServer({ root, logLevel: "error", server: { middlewareMode: true }, appType: "custom" });
try {
    g.fetch = createDataFetch(server.config);
    const Storage = await server.ssrLoadModule("/src/storage.ts");
    const State = await server.ssrLoadModule("/src/state.ts");
    const Quiz = await server.ssrLoadModule("/src/quiz-controller.ts");

    assert.deepEqual(Storage.getSavedVocabIds(), [1]);
    ok("Từ đã lưu = [1]");
    assert.deepEqual(Storage.getWrongIds(), [2]);
    ok("Từ sai = [2]");
    assert.deepEqual(Storage.getMasteredIds(), [3]);
    ok("Từ đã thuộc = [3]");

    const schedule = Storage.getReviewSchedule();
    assert.equal(schedule["2"].due, 1796576400000);
    assert.equal(schedule["3"].stage, 0);
    ok("Lịch ôn giữ nguyên");

    const batches = Storage.getCompletedBatches();
    assert.equal(batches["unit01::Chặng 2 (031~060)"].bestPct, 90);
    ok("Chặng hoàn tất giữ điểm 90%");

    const days = Storage.getStudyDays();
    assert.ok(days.includes(20793) && days.includes(20794), `study days: ${days}`);
    const stats = Storage.getStreakStats();
    assert.equal(stats.dailyGoal, 30);
    ok(`Lịch sử ngày học còn đủ (streak hiện tại ${stats.currentStreak} ngày, mục tiêu ${stats.dailyGoal})`);

    const session = Storage.getActiveSession();
    assert.ok(session, "active session phải còn");
    assert.equal(session.currentIndex, 2);
    assert.equal(session.unitId, "unit01");
    assert.equal(session.studyMode, "context_fill");
    ok("Quiz đang làm còn nguyên (câu 3/5)");

    await State.loadLevel("n3");
    const validated = Quiz.validateSavedSessionForLoadedData(session);
    assert.ok(validated, "Quiz đang làm phải hợp lệ với dữ liệu N3 hiện tại");
    assert.equal(validated.rebuiltQuestions.length, 5);
    ok("Quiz đang làm khớp dữ liệu bài N3 → nút “Học tiếp” khả dụng");

    for (const k of Object.keys(fixture)) {
        assert.equal(g.localStorage.getItem(k), fixture[k], `key ${k} bị thay đổi khi chỉ đọc`);
    }
    assert.equal(before, JSON.stringify(fixture));
    ok("Không key cũ nào bị ghi đè chỉ vì mở bản mới (rollback an toàn)");

    const fetchData = createDataFetch(server.config);
    const requests: string[] = [];
    g.fetch = (url: string) => {
        requests.push(url);
        return fetchData(url);
    };
    await Promise.all([State.loadAllLevels(), State.loadLevel("n5")]);
    assert.equal(requests.length, new Set(requests).size);
    assert.equal(State.state.allVocab.length, 2240);
    assert.equal(State.state.currentLevel, "n5");
    ok("Tìm kiếm toàn bộ khi chuyển sang N5 chỉ tải mỗi bài một lần");

    State.state.loadedUnitsById.delete("n5-bai01");
    g.fetch = async () => new Response(null, { status: 503 });
    await assert.rejects(State.loadLevel("n5"), /HTTP 503/);
    g.fetch = fetchData;
    await State.loadLevel("n5");
    assert.ok(State.state.loadedUnitsById.has("n5-bai01"));
    ok("Có thể tải lại bài sau lỗi mạng");
} finally {
    await server.close();
}

// ---------- 2. Service worker ----------
console.log("2) Service worker sinh từ build");
const swPath = path.join(root, "dist/sw.js");
assert.ok(fs.existsSync(swPath), "Hãy chạy `npm run build` trước");
const sw = fs.readFileSync(swPath, "utf8");
const fnSrc = sw.slice(sw.indexOf("function isAuthOrSensitiveRequest"), sw.indexOf("async function cacheAllVocabData"));
const isSensitive = new Function(`${fnSrc}; return isAuthOrSensitiveRequest;`)() as (r: Request, u: URL) => boolean;
const check = (url: string, init?: RequestInit) => isSensitive(new Request(url, init), new URL(url));
const expectedBase = getProductionBasePath();
const base = `https://dphuocc08.github.io${expectedBase}`;

assert.equal(check(base + "data/n3/unit01.json"), false);
assert.equal(check(base + "assets/index.js"), false);
ok("Bài học JSON & asset công khai được cache");
assert.equal(check(base + "data/x.json", { headers: { Authorization: "Bearer t" } }), true);
assert.equal(check("https://abc.supabase.co/rest/v1/progress"), true);
assert.equal(check("https://abc.supabase.co/auth/v1/token"), true);
assert.equal(check(base + "?code=xyz"), true);
assert.equal(check(base + "?access_token=xyz"), true);
assert.equal(check(base + "data/x.json", { method: "POST" }), true);
ok("Bỏ qua Authorization, Supabase, OAuth callback và POST");

assert.match(sw, /const CACHE_PREFIX = "mimi-jlpt-"/);
assert.match(sw, /k\.startsWith\(CACHE_PREFIX\) && k !== CACHE_NAME/);
ok("Chỉ dọn cache có tiền tố mimi-jlpt-");

const assets = fs.readdirSync(path.join(root, "dist/assets"));
for (const a of assets.filter((f) => /\.(js|css)$/.test(f))) {
    assert.ok(sw.includes(`./assets/${a}`), `SW thiếu ${a}`);
}
ok("CORE_ASSETS khớp các file JS/CSS vừa build");
assert.match(sw, /fetch\("\.\/data\/manifest\.json"\)/);
ok("Tải trước dữ liệu theo data/manifest.json");

// ---------- 3. Bản build ----------
console.log("3) Bản build production");
const html = fs.readFileSync(path.join(root, "dist/index.html"), "utf8");
assert.ok(!/cdn\.tailwindcss\.com|onclick=|MimiApp/.test(html));
const escapedBase = expectedBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
assert.match(html, new RegExp(`src="${escapedBase}assets/index-[\\w-]+\\.js"`));
assert.match(html, new RegExp(`href="${escapedBase}assets/index-[\\w-]+\\.css"`));
ok(`index.html dùng base ${expectedBase}, không CDN, không onclick`);
for (const a of assets.filter((f) => f.endsWith(".js"))) {
    const js = fs.readFileSync(path.join(root, "dist/assets", a), "utf8");
    assert.ok(!/window\.Mimi|MimiApp/.test(js), `${a} còn biến Mimi toàn cục`);
}
ok("Bundle không còn biến toàn cục Mimi*");
for (const p of ["data/manifest.json", "data/n3/unit01.json", "data/n5/grammar.json", "icons/icon-192.png", "manifest.webmanifest", ".nojekyll"]) {
    assert.ok(fs.existsSync(path.join(root, "dist", p)), `dist thiếu ${p}`);
}
ok("dist có đủ data/, icons/, manifest, .nojekyll");

console.log(`\nHoàn tất: ${passed} nhóm kiểm tra đạt.`);
