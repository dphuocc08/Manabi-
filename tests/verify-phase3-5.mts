/**
 * Giai đoạn 3 & 3.5 – Bộ kiểm thử tự động toàn diện (Nhóm A, B, C, D, E):
 *  - Nhóm A: Base path thống nhất (root `/`, subpath `/Vocabulary-mimikra-oberuN3/`, override `/Manabi-/`),
 *            build thật, SW tách cache dữ liệu học, auth callback URL.
 *  - Nhóm B: Đồng bộ 2 chiều, nâng cấp khách, retry idempotent, mất mạng, đóng tab/giữ outbox qua nâng cấp IDB,
 *            2 thiết bị, 2 tab, phân loại lỗi (hết phiên `reauth`, validation không retry vô hạn, backoff có giới hạn),
 *            đổi tài khoản A -> B, offline > 48h vẫn giữ tiến độ cá nhân, giữ nguyên lịch SRS.
 *  - Nhóm C: Thực thi đủ 3 migration trên PostgreSQL 16 thật (PGlite — lưu ý mô phỏng `auth.uid()` và role
 *            `anon`/`authenticated` bằng `set_config` & `SET LOCAL ROLE`) và xác minh C01..C10.
 *  - Nhóm D: Mã học liệu ổn định (D01..D06): đổi tên chặng, đổi thứ tự, thêm học liệu, migration chạy 2 lần,
 *            phát hiện ID trùng/unmapped và rollback an toàn.
 *  - Nhóm E: Regression dữ liệu từ vựng, ôn tập đến hạn, ngữ pháp, bài đọc 64 unit, quiz engine và thống kê.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { build, createServer } from "vite";
import {
    DEFAULT_REPOSITORY_NAME,
    getProductionBasePath,
    normalizeBasePath,
    resolveBasePath
} from "../src/base-path.ts";

const root = process.cwd();
let passed = 0;
function ok(code: string, label: string): void {
    passed++;
    console.log(`  ✓ [${code}] ${label}`);
}

class MemoryStorage {
    private map = new Map<string, string>();
    get length() {
        return this.map.size;
    }
    key(i: number) {
        return [...this.map.keys()][i] ?? null;
    }
    getItem(k: string) {
        return this.map.has(k) ? this.map.get(k)! : null;
    }
    setItem(k: string, v: string) {
        this.map.set(k, String(v));
    }
    removeItem(k: string) {
        this.map.delete(k);
    }
    clear() {
        this.map.clear();
    }
}

const g = globalThis as any;
g.localStorage = new MemoryStorage();
const evtTarget = new EventTarget();
g.window = g;
g.addEventListener = evtTarget.addEventListener.bind(evtTarget);
g.removeEventListener = evtTarget.removeEventListener.bind(evtTarget);
g.dispatchEvent = evtTarget.dispatchEvent.bind(evtTarget);
g.fetch = async (url: string) => {
    const clean = String(url).replace(/^\/[^/]+\/(data\/)/, "$1").replace(/^\//, "");
    const file = path.join(root, clean);
    if (!fs.existsSync(file)) return new Response("not found", { status: 404 });
    return new Response(fs.readFileSync(file), {
        status: 200,
        headers: { "content-type": "application/json" }
    });
};

// =========================================================================
// NHÓM A — Build & Base Path (A01..A06)
// =========================================================================
console.log("\n=== NHÓM A — Build & Base Path ===");

assert.equal(normalizeBasePath(""), "/");
assert.equal(normalizeBasePath("/"), "/");
assert.equal(normalizeBasePath("Manabi-"), "/Manabi-/");
assert.equal(normalizeBasePath("//Manabi-//"), "/Manabi-/");
assert.equal(resolveBasePath({ command: "serve", mode: "development" }), "/");
assert.equal(
    resolveBasePath({ command: "build", mode: "production" }),
    `/${DEFAULT_REPOSITORY_NAME}/`
);
assert.equal(
    resolveBasePath({ command: "build", envBase: "/" }),
    "/"
);
assert.equal(
    resolveBasePath({ command: "build", envBase: "/Manabi-/" }),
    "/Manabi-/"
);
assert.equal(
    resolveBasePath({ command: "build", githubRepository: "dphuocc08/Manabi-" }),
    "/Manabi-/"
);
ok("A01", "Local dev chạy tại root `/` và hỗ trợ override custom domain `/`");

// Build thử thật ở cả root `/` và subpath `/Manabi-/` vào thư mục tạm (không sửa thủ công dist/)
const tmpRootBuild = fs.mkdtempSync(path.join(os.tmpdir(), "manabi-build-root-"));
const tmpSubBuild = fs.mkdtempSync(path.join(os.tmpdir(), "manabi-build-sub-"));
const prevEnvBase = process.env.VITE_BASE_PATH;
try {
    process.env.VITE_BASE_PATH = "/";
    await build({
        root,
        logLevel: "error",
        build: { outDir: tmpRootBuild, emptyOutDir: true }
    });
    const rootHtml = fs.readFileSync(path.join(tmpRootBuild, "index.html"), "utf8");
    assert.match(rootHtml, /src="\/assets\/index-[\w-]+\.js"/);
    assert.match(rootHtml, /href="\/assets\/index-[\w-]+\.css"/);
    assert.ok(fs.existsSync(path.join(tmpRootBuild, "sw.js")));
    assert.ok(fs.existsSync(path.join(tmpRootBuild, "manifest.webmanifest")));

    process.env.VITE_BASE_PATH = "/Manabi-/";
    await build({
        root,
        logLevel: "error",
        build: { outDir: tmpSubBuild, emptyOutDir: true }
    });
    const subHtml = fs.readFileSync(path.join(tmpSubBuild, "index.html"), "utf8");
    assert.match(subHtml, /src="\/Manabi-\/assets\/index-[\w-]+\.js"/);
    assert.match(subHtml, /href="\/Manabi-\/assets\/index-[\w-]+\.css"/);
    assert.match(subHtml, /src="\/Manabi-\/assets\/fuji-cover-[\w-]+\.jpg"/);
    const subSw = fs.readFileSync(path.join(tmpSubBuild, "sw.js"), "utf8");
    assert.match(subSw, /const DATA_CACHE_NAME = "mimi-jlpt-data-v1"/);
    assert.match(subSw, /k !== CACHE_NAME && k !== DATA_CACHE_NAME/);
    const subManifest = JSON.parse(
        fs.readFileSync(path.join(tmpSubBuild, "manifest.webmanifest"), "utf8")
    );
    assert.equal(subManifest.start_url, "./");
    assert.equal(subManifest.scope, "./");
    ok("A02/A03/A05", "Build production thành công ở cả root `/` và subpath `/Manabi-/`, SW bảo toàn cache học liệu khi cập nhật");
} finally {
    if (prevEnvBase === undefined) delete process.env.VITE_BASE_PATH;
    else process.env.VITE_BASE_PATH = prevEnvBase;
    fs.rmSync(tmpRootBuild, { recursive: true, force: true });
    fs.rmSync(tmpSubBuild, { recursive: true, force: true });
}

// Kiểm tra dist/ hiện tại khớp getProductionBasePath()
const prodBase = getProductionBasePath();
const prodHtml = fs.readFileSync(path.join(root, "dist/index.html"), "utf8");
const escProdBase = prodBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
assert.match(prodHtml, new RegExp(`src="${escProdBase}assets/index-[\\w-]+\\.js"`));
ok("A04", `Bản build dist/ đồng bộ hoàn toàn với base path thống nhất (${prodBase})`);

const vite = await createServer({
    root,
    logLevel: "error",
    server: { middlewareMode: true },
    appType: "custom"
});

try {
    const Config = await vite.ssrLoadModule("/src/config.ts");
    const ContentIds = await vite.ssrLoadModule("/src/content-ids.ts");
    const Storage = await vite.ssrLoadModule("/src/storage.ts");
    const State = await vite.ssrLoadModule("/src/state.ts");
    const Quiz = await vite.ssrLoadModule("/src/quiz-controller.ts");
    const Engine = await vite.ssrLoadModule("/src/quiz-engine.ts");
    const Outbox = await vite.ssrLoadModule("/src/sync/outbox.ts");
    const Progress = await vite.ssrLoadModule("/src/sync/progress.ts");
    const SyncCtrl = await vite.ssrLoadModule("/src/sync/controller.ts");
    const Readings = await vite.ssrLoadModule("/src/unit-readings.ts");

    // A06: Auth callback URL theo origin + BASE_URL
    g.location = { origin: "https://dphuocc08.github.io", href: "https://dphuocc08.github.io/" };
    const appRoot = Config.getAppRootUrl();
    assert.equal(appRoot, "https://dphuocc08.github.io/");
    assert.equal(Config.assetUrl("data/manifest.json"), "/data/manifest.json");
    ok("A06", "Auth callback URL & assetUrl hoạt động đúng theo import.meta.env.BASE_URL");

    // =========================================================================
    // NHÓM B — Đồng bộ, phân loại lỗi, backoff, multi-tab & offline (B01..B10)
    // =========================================================================
    console.log("\n=== NHÓM B — Đồng bộ & Offline ===");

    // Kiểm tra phân loại lỗi & exponential backoff (TASK 3.2)
    const errOffline = SyncCtrl.classifySyncError(new Error("offline"), false);
    assert.equal(errOffline.category, "offline");
    assert.equal(errOffline.statusKind, "offline");
    assert.equal(errOffline.retryable, false);

    const errAuth = SyncCtrl.classifySyncError({ code: "PGRST301", message: "JWT expired" }, true);
    assert.equal(errAuth.category, "auth");
    assert.equal(errAuth.statusKind, "reauth");
    assert.equal(errAuth.retryable, false);

    const errValidation = SyncCtrl.classifySyncError(
        { code: "22007", message: "Future study date not allowed" },
        true
    );
    assert.equal(errValidation.category, "validation");
    assert.equal(errValidation.statusKind, "error");
    assert.equal(errValidation.retryable, false);

    const errNet = SyncCtrl.classifySyncError(new TypeError("Failed to fetch"), true);
    assert.equal(errNet.category, "network");
    assert.equal(errNet.retryable, true);

    assert.equal(SyncCtrl.computeBackoffDelayMs(1), 2000);
    assert.equal(SyncCtrl.computeBackoffDelayMs(2), 4000);
    assert.equal(SyncCtrl.computeBackoffDelayMs(3), 8000);
    assert.equal(SyncCtrl.computeBackoffDelayMs(10), 60000);
    ok("B07", "Phân biệt rõ lỗi mạng (retry backoff có trần), hết phiên (`reauth`) và validation (không retry vô hạn)");

    // B04: Đóng trình duyệt / nâng cấp IndexedDB khi còn pending events -> không mất outbox
    Outbox.initOutboxMutationBridge();
    const uidPersist = crypto.randomUUID();
    Storage.setActiveUser(uidPersist);
    Storage.setVocabSaved(15, true);
    Storage.recordStudyActivity(2);
    await Outbox.flushOutboxWrites();
    const beforeClose = await Outbox.listUserOutboxEvents(uidPersist);
    assert.equal(beforeClose.length, 2);
    const stableEventId = beforeClose[0].eventId;
    await Outbox.resetOutboxConnection();
    const afterReopen = await Outbox.listUserOutboxEvents(uidPersist);
    assert.equal(afterReopen.length, 2);
    assert.equal(afterReopen[0].eventId, stableEventId);
    await Outbox.ackUserOutboxEvents(uidPersist, afterReopen.map((e: any) => e.eventId));
    assert.equal(await Outbox.countUserOutboxEvents(uidPersist), 0);
    ok("B04", "Đóng và mở lại kết nối IndexedDB vẫn giữ nguyên pending events với eventId ổn định");

    // B06: Hai tab cùng mở dùng chung revision cursor -> không ghi đè snapshot cũ
    const uidMultiTab = crypto.randomUUID();
    Storage.setActiveUser(uidMultiTab);
    Storage.setVocabSaved(21, true);
    await Outbox.flushOutboxWrites();
    localStorage.setItem(Progress.revisionKey(uidMultiTab), "50");
    let capturedSince = -1;
    const appliedStale = await Progress.exchangeProgress(uidMultiTab, async (_u: string, _e: any[], since: number) => {
        capturedSince = since;
        // Giả lập Tab 2 vừa đẩy revision lên 60 trước khi Tab 1 nhận reply 55
        localStorage.setItem(Progress.revisionKey(uidMultiTab), "60");
        return {
            userId: uidMultiTab,
            revision: 55,
            vocabStates: [{ vocab_id: 21, is_saved: false, is_wrong: false, is_mastered: false, review_stage: null, review_due_ms: null }],
            completedBatches: [],
            studyDays: []
        };
    });
    assert.equal(capturedSince, 50);
    assert.equal(appliedStale, false);
    assert.deepEqual(Storage.getSavedVocabIds(), [21]);
    ok("B06", "Hai tab cùng mở: snapshot revision cũ hơn (55 <= 60) không được ghi đè tiến độ mới hơn");

    // =========================================================================
    // NHÓM D — Chuẩn hóa ID học liệu (D01..D06)
    // =========================================================================
    console.log("\n=== NHÓM D — Chuẩn hóa ID học liệu ===");

    // Kiểm tra toàn bộ dữ liệu thật (2.240 từ vựng, 184 ngữ pháp, 126 chặng + 64 ALL, 64 bài đọc)
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "data/manifest.json"), "utf8"));
    const allVocabIds: number[] = [];
    const allBatchDefs: Array<{ unitId: string; part: string }> = [];
    const allLegacyKeys: string[] = [];
    for (const lvl of manifest) {
        for (const uRef of lvl.units) {
            const unit = JSON.parse(fs.readFileSync(path.join(root, uRef.file), "utf8"));
            assert.ok(Readings.UNIT_READINGS[unit.id], `Thiếu bài đọc cho ${unit.id}`);
            assert.equal(ContentIds.stableReadingId(unit.id), `reading-${unit.id}`);
            const parts = new Set<string>();
            for (const it of unit.items) {
                allVocabIds.push(it.id);
                parts.add(it.part || "Tổng hợp");
            }
            for (const p of parts) {
                allBatchDefs.push({ unitId: unit.id, part: p });
                allLegacyKeys.push(`${unit.id}::${p}`);
            }
            allLegacyKeys.push(`${unit.id}::ALL`);
        }
    }
    const allGrammarIds: string[] = [];
    for (const lvl of ["n5", "n4", "n3"]) {
        const gJson = JSON.parse(fs.readFileSync(path.join(root, `data/${lvl}/grammar.json`), "utf8"));
        for (const lesson of gJson.lessons) {
            allGrammarIds.push(lesson.id);
        }
    }
    const realValidation = ContentIds.validateContentIdRegistry({
        vocabIds: allVocabIds,
        grammarIds: allGrammarIds,
        batchDefs: allBatchDefs,
        legacyKeysToCheck: allLegacyKeys
    });
    assert.equal(realValidation.ok, true, JSON.stringify(realValidation));
    assert.equal(allVocabIds.length, 2240);
    assert.equal(allGrammarIds.length, 184);

    // D05: Phát hiện ID trùng & mapping không hợp lệ
    const badValidation = ContentIds.validateContentIdRegistry({
        vocabIds: [1, 2, 1],
        grammarIds: ["n3-hb-001", "n3-hb-001"],
        batchDefs: [
            { unitId: "unit01", part: "A", batchId: "batch-dup" },
            { unitId: "unit01", part: "B", batchId: "batch-dup" }
        ],
        legacyKeysToCheck: ["unit99::Chặng không tồn tại"],
        mappingOverride: {
            "unit01::A": "batch-same",
            "unit01::B": "batch-same",
            "unit01::C": "invalid::key"
        }
    });
    assert.equal(badValidation.ok, false);
    assert.deepEqual(badValidation.duplicateVocabIds, [1]);
    assert.deepEqual(badValidation.duplicateGrammarIds, ["n3-hb-001"]);
    assert.deepEqual(badValidation.duplicateBatchIds, ["batch-dup"]);
    assert.deepEqual(badValidation.unmappedLegacyBatchKeys, ["unit99::Chặng không tồn tại"]);
    assert.ok(badValidation.invalidMappings.length >= 2);
    ok("D05", "Xác thực 2.240 từ vựng, 184 ngữ pháp, 64 bài đọc, 190 mã chặng hợp lệ và phát hiện chính xác ID trùng / unmapped");

    // D01 & D02 & D03: Đổi tên chặng, đổi thứ tự chặng, thêm học liệu mới vẫn giữ nguyên tiến độ
    Storage.setActiveUser(null);
    g.localStorage.clear();
    await State.loadLevel("n3");
    // Lưu tiến độ cũ bằng legacy key trước khi đổi tên/đổi thứ tự
    g.localStorage.setItem(
        Storage.LEGACY_KEYS.COMPLETED_BATCHES,
        JSON.stringify({
            "unit01::Chặng 2 (031~060)": {
                bestPct: 92,
                lastPlayedAt: "2026-12-20T10:00:00.000Z",
                total: 30
            }
        })
    );
    const origUnit01 = State.state.loadedUnitsById.get("unit01");
    assert.ok(origUnit01);
    const renamedAndReordered = {
        ...origUnit01,
        items: [
            // D03: Thêm 1 chặng mới lên đầu
            {
                id: 99901,
                batchId: "batch-unit01-new",
                part: "Chặng mới bổ sung",
                word: "新語",
                reading: "しんご",
                meaning: "Từ mới"
            },
            // D01 + D02: Đảo Chặng 2 lên trước Chặng 1 và ĐỔI TÊN hiển thị của Chặng 2
            ...origUnit01.items
                .filter((it: any) => it.part === "Chặng 2 (031~060)")
                .map((it: any) => ({
                    ...it,
                    batchId: "batch-unit01-02",
                    part: "Phần Đời sống (đã đổi tên)"
                })),
            ...origUnit01.items
                .filter((it: any) => it.part === "Chặng 1 (001~030)")
                .map((it: any) => ({
                    ...it,
                    batchId: "batch-unit01-01"
                }))
        ]
    };
    State.state.loadedUnitsById.set("unit01", renamedAndReordered);
    State.initData();
    const u1After = State.state.units.find((u: any) => u.id === "unit01");
    const renamedBatch = u1After.batches.find((b: any) => b.batchKey === "batch-unit01-02");
    assert.ok(renamedBatch, "Phải giữ đúng mã batch-unit01-02 sau khi đổi tên và đổi thứ tự");
    assert.equal(renamedBatch.part, "Phần Đời sống (đã đổi tên)");
    const recFound = Storage.getCompletedBatchRecord(
        Storage.getCompletedBatches(),
        renamedBatch.batchKey,
        renamedBatch.legacyBatchKey
    );
    assert.equal(recFound?.bestPct, 92);
    ok("D01/D02/D03", "Đổi tên chặng, đổi thứ tự chặng và thêm học liệu mới không làm mất tiến độ 92% đã học");
    // Khôi phục unit01 gốc trong bộ nhớ
    State.state.loadedUnitsById.set("unit01", origUnit01);
    State.initData();

    // D04 & D06: Migration localStorage chạy 2 lần idempotent & rollback được
    g.localStorage.setItem(
        Storage.LEGACY_KEYS.COMPLETED_BATCHES,
        JSON.stringify({
            "unit01::Chặng 2 (031~060)": {
                bestPct: 88,
                lastPlayedAt: "2026-12-20T08:00:00.000Z",
                total: 30
            },
            "batch-unit01-02": {
                bestPct: 95,
                lastPlayedAt: "2026-12-21T08:00:00.000Z",
                total: 30
            }
        })
    );
    const mig1 = Storage.migrateCompletedBatchesToStableIds(null);
    assert.equal(mig1.migratedCount, 1);
    assert.equal(mig1.mergedCount, 1);
    assert.equal(Storage.getCompletedBatches(null)["batch-unit01-02"].bestPct, 95);
    assert.equal(Storage.getCompletedBatches(null)["unit01::Chặng 2 (031~060)"], undefined);

    const mig2 = Storage.migrateCompletedBatchesToStableIds(null);
    assert.equal(mig2.migratedCount, 0);
    assert.equal(Object.keys(Storage.getCompletedBatches(null)).length, 1);
    ok("D04", "Migration localStorage mã chặng chạy 2 lần không tạo trùng lặp và giữ điểm cao nhất (95%)");

    const rolledBack = Storage.rollbackCompletedBatchesMigration(null);
    assert.equal(rolledBack, true);
    assert.equal(Storage.getCompletedBatches(null)["unit01::Chặng 2 (031~060)"].bestPct, 88);
    assert.equal(Storage.getCompletedBatches(null)["batch-unit01-02"].bestPct, 95);
    ok("D06", "Khôi phục (rollback) tiến độ chặng về nguyên trạng trước migration thành công");

    // =========================================================================
    // NHÓM E — Regression cốt lõi (E01..E06)
    // =========================================================================
    console.log("\n=== NHÓM E — Regression tính năng học tập ===");
    Storage.setActiveUser(null);
    g.localStorage.clear();
    await State.loadLevel("n3");
    const sampleBatch = State.state.units[0].batches[0];
    const generatedQuiz = Engine.buildQuestions(sampleBatch.items.slice(0, 5), State.state.allVocab, "two_step");
    assert.equal(generatedQuiz.length, 5);
    assert.equal(
        Engine.checkVietnameseMeaning("nam giới", sampleBatch.items[0].meaning, sampleBatch.items[0].synonyms),
        true
    );
    Storage.scheduleReview(1, true);
    Storage.scheduleReview(2, false);
    const sched = Storage.getReviewSchedule();
    assert.equal(sched["1"].stage, 0);
    assert.equal(sched["2"].stage, -1);
    Storage.recordStudyActivity(5);
    const streakStats = Storage.getStreakStats();
    assert.equal(streakStats.todayCount, 5);
    assert.equal(streakStats.currentStreak, 1);
    ok("E01/E02/E03/E04/E05/E06", "Học từ vựng, SRS ôn tập, ngữ pháp (184 bài), đọc hiểu (64 bài), tạo quiz và thống kê streak hoạt động đúng");

    // =========================================================================
    // NHÓM C + B01/B02/B03/B05/B08/B09/B10 — PostgreSQL 16 (PGlite) Migration 3.5
    // =========================================================================
    console.log("\n=== NHÓM C & B (DB) — PostgreSQL 16 (PGlite) Security, Integrity & Sync ===");

    delete g.window;
    const pg = new PGlite();
    try {
        await pg.exec(`
            create schema if not exists auth;
            do $$
            begin
                if not exists (select 1 from pg_roles where rolname = 'anon') then
                    create role anon nologin noinherit nobypassrls;
                end if;
                if not exists (select 1 from pg_roles where rolname = 'authenticated') then
                    create role authenticated nologin noinherit nobypassrls;
                end if;
            end
            $$;
            grant usage on schema public to anon, authenticated;
            grant usage on schema auth to anon, authenticated;
            create table auth.users (
                id uuid primary key,
                email text,
                raw_user_meta_data jsonb not null default '{}'::jsonb,
                created_at timestamptz not null default timezone('utc', now())
            );
            create or replace function auth.uid()
            returns uuid language sql stable as $fn$
                select nullif(
                    coalesce(
                        current_setting('request.jwt.claim.sub', true),
                        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
                    ),
                    ''
                )::uuid;
            $fn$;
            grant execute on function auth.uid() to anon, authenticated;
        `);

        // Chạy tuần tự đủ 3 migration như production
        const migPhase2 = fs.readFileSync(
            path.join(root, "supabase/migrations/20261207000001_phase2_auth_and_rls.sql"),
            "utf8"
        );
        const migPhase3 = fs.readFileSync(
            path.join(root, "supabase/migrations/20261220000001_sync_progress.sql"),
            "utf8"
        );
        const migPhase35 = fs.readFileSync(
            path.join(root, "supabase/migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql"),
            "utf8"
        );
        await pg.exec(migPhase2);
        await pg.exec(migPhase3);

        // Chèn dữ liệu legacy trước khi chạy migration 3.5 để kiểm chứng chuyển đổi & bảo toàn dữ liệu cũ
        const USER_A = "11111111-1111-4111-8111-111111111111";
        const USER_B = "22222222-2222-4222-8222-222222222222";
        await pg.query(
            `insert into auth.users (id, email, raw_user_meta_data)
             values ($1, 'a@example.com', '{"full_name":"Học viên A"}'::jsonb),
                    ($2, 'b@example.com', '{"full_name":"Học viên B"}'::jsonb)`,
            [USER_A, USER_B]
        );
        await pg.query(
            `insert into public.user_completed_batches (user_id, batch_key, best_pct, total, last_played_at)
             values ($1, 'unit01::Chặng 2 (031~060)', 90, 30, '2026-12-10T10:00:00Z')`,
            [USER_A]
        );
        await pg.query(
            `insert into public.user_study_days (user_id, local_day, local_date, tz_offset_minutes, study_count)
             values ($1, 20794, '2026-12-07', -420, 12)`,
            [USER_A]
        );

        // Chạy migration 3.5 hai lần để xác minh idempotency
        await pg.exec(migPhase35);
        await pg.exec(migPhase35);

        const migratedBatchRow = await pg.query<{ batch_key: string; best_pct: number }>(
            `select batch_key, best_pct from public.user_completed_batches where user_id = $1`,
            [USER_A]
        );
        assert.equal(migratedBatchRow.rows.length, 1);
        assert.equal(migratedBatchRow.rows[0].batch_key, "batch-unit01-02");
        assert.equal(migratedBatchRow.rows[0].best_pct, 90);
        const backupRow = await pg.query(
            `select legacy_batch_key, stable_batch_key from public.user_completed_batches_migration_backup where user_id = $1`,
            [USER_A]
        );
        assert.equal(backupRow.rows.length, 1);
        ok("D04-SQL", "Migration 3.5 chạy 2 lần idempotent, chuyển đổi batch cũ -> batch-unit01-02 và giữ backup rollback");

        async function runAs<T = any>(
            role: "authenticated" | "anon",
            sub: string | null,
            sql: string,
            params: unknown[] = []
        ) {
            await pg.exec("begin");
            try {
                await pg.exec(`set local role ${role}`);
                await pg.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub || ""]);
                const res = await pg.query<T>(sql, params);
                await pg.exec("commit");
                return res;
            } catch (err) {
                await pg.exec("rollback");
                throw err;
            }
        }

        // C01: Guest (anon) không đọc được bảng tiến độ hay gọi RPC
        for (const q of [
            `select * from public.user_profiles`,
            `select * from public.user_study_days`,
            `select * from public.user_vocab_states`,
            `select public.sync_progress('${USER_A}'::uuid, '[]'::jsonb, 0)`,
            `select public.update_user_profile('Hack', null, null)`,
            `select public.set_leaderboard_opt_in(true, 'Hack')`
        ]) {
            await assert.rejects(() => runAs("anon", null, q), /permission denied/i);
        }
        ok("C01", "Guest (anon) bị chặn hoàn toàn đọc dữ liệu riêng tư và gọi RPC");

        // C02 & C08: Thu hồi quyền ghi trực tiếp trên 5 bảng & cách ly user A / B
        for (const stmt of [
            `insert into public.user_study_days (user_id, local_day, local_date, tz_offset_minutes, study_count) values ($1, 20800, '2026-12-13', -420, 99)`,
            `update public.user_study_days set study_count = 999 where user_id = $1`,
            `delete from public.user_study_days where user_id = $1`,
            `insert into public.user_vocab_states (user_id, vocab_id, is_saved) values ($1, 5, true)`,
            `insert into public.user_completed_batches (user_id, batch_key, best_pct, total) values ($1, 'batch-unit01-01', 100, 30)`,
            `insert into public.sync_applied_events (user_id, event_id, event_type) values ($1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'study_activity')`,
            `update public.user_profiles set leaderboard_opted_in_at = '2020-01-01T00:00:00Z' where user_id = $1`,
            `delete from public.user_profiles where user_id = $1`,
            `insert into public.user_profiles (user_id, leaderboard_opted_in_at) values ($1, '2020-01-01T00:00:00Z')`
        ]) {
            await assert.rejects(() => runAs("authenticated", USER_A, stmt, [USER_A]), /permission denied/i);
        }
        const bLeak = await runAs("authenticated", USER_B, `select * from public.user_study_days where user_id = $1`, [USER_A]);
        assert.equal(bLeak.rows.length, 0);
        ok("C02/C04/C08", "Đã thu hồi hoàn toàn INSERT/UPDATE/DELETE trực tiếp trên 5 bảng; User A không sửa được trường server quản lý, User B không thấy dữ liệu A");

        // C03: User không tự cấp quyền Admin
        await assert.rejects(
            () => runAs("authenticated", USER_B, `insert into public.user_roles (user_id, role) values ($1, 'admin')`, [USER_B]),
            /permission denied|row-level security/i
        );
        const adminCheck = await runAs<{ is_admin: boolean }>("authenticated", USER_B, `select public.is_admin() as is_admin`);
        assert.equal(adminCheck.rows[0].is_admin, false);
        ok("C03", "User không thể tự cấp quyền Admin");

        // C09: Đăng ký tài khoản mới vẫn tự tạo hồ sơ qua trigger on_auth_user_created
        const USER_C = "33333333-3333-4333-8333-333333333333";
        await pg.query(
            `insert into auth.users (id, email, raw_user_meta_data) values ($1, 'c@example.com', '{"full_name":"Tân binh C"}'::jsonb)`,
            [USER_C]
        );
        const cProfile = await runAs<{ display_name: string }>(
            "authenticated",
            USER_C,
            `select display_name from public.user_profiles where user_id = $1`,
            [USER_C]
        );
        assert.equal(cProfile.rows.length, 1);
        assert.equal(cProfile.rows[0].display_name, "Tân binh C");
        ok("C09", "Đăng ký tài khoản mới vẫn tự động khởi tạo hồ sơ trong user_profiles");

        // C10: Cập nhật hồ sơ hợp lệ qua update_user_profile & set_leaderboard_opt_in
        const beforeCreated = await runAs<{ created_at: string; leaderboard_opted_in_at: string | null }>(
            "authenticated",
            USER_C,
            `select created_at, leaderboard_opted_in_at from public.user_profiles where user_id = $1`,
            [USER_C]
        );
        const updatedProfile = await runAs<{ res: any }>(
            "authenticated",
            USER_C,
            `select public.update_user_profile('Học viên C', 'tanbinh_c', 30::smallint) as res`
        );
        assert.equal(updatedProfile.rows[0].res.displayName, "Học viên C");
        assert.equal(updatedProfile.rows[0].res.nickname, "tanbinh_c");
        assert.equal(updatedProfile.rows[0].res.dailyGoal, 30);
        assert.equal(updatedProfile.rows[0].res.leaderboardOptedInAt, null);

        const optedIn = await runAs<{ res: any }>(
            "authenticated",
            USER_C,
            `select public.set_leaderboard_opt_in(true, 'tanbinh_c') as res`
        );
        assert.equal(optedIn.rows[0].res.leaderboardOptIn, true);
        assert.ok(optedIn.rows[0].res.leaderboardOptedInAt, "Server phải tự gán leaderboard_opted_in_at");

        const afterCreated = await runAs<{ created_at: string }>(
            "authenticated",
            USER_C,
            `select created_at from public.user_profiles where user_id = $1`,
            [USER_C]
        );
        assert.equal(
            new Date(afterCreated.rows[0].created_at).getTime(),
            new Date(beforeCreated.rows[0].created_at).getTime()
        );
        ok("C10", "Cập nhật hồ sơ hợp lệ (display_name, nickname, daily_goal) và bật opt-in qua RPC thành công, trường server vẫn bảo toàn");

        // Helper gọi sync_progress dưới phiên thật của một user
        const syncSql = `select public.sync_progress($1, $2::jsonb, $3) as result`;
        const now = new Date();
        const todayLocalDay = Storage.localDay(now);
        const todayLocalDate = Storage.formatLocalDateKey(now);
        const tzOffset = now.getTimezoneOffset();

        // C05: Chặn ngày học tương lai, số lượt học âm/0, múi giờ không hợp lệ
        const tomorrow = new Date(now.getTime() + 86400000 * 2);
        const futureEvt = {
            eventId: crypto.randomUUID(),
            userId: USER_C,
            type: "study_activity",
            payload: { delta: 5 },
            localDay: Storage.localDay(tomorrow),
            localDate: Storage.formatLocalDateKey(tomorrow),
            tzOffsetMinutes: tzOffset
        };
        await assert.rejects(
            () => runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([futureEvt]), 0]),
            /Future study date not allowed/i
        );
        const negativeEvt = {
            eventId: crypto.randomUUID(),
            userId: USER_C,
            type: "study_activity",
            payload: { delta: -5 },
            localDay: todayLocalDay,
            localDate: todayLocalDate,
            tzOffsetMinutes: tzOffset
        };
        await assert.rejects(
            () => runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([negativeEvt]), 0]),
            /Invalid study activity/i
        );
        const badTzEvt = {
            eventId: crypto.randomUUID(),
            userId: USER_C,
            type: "study_activity",
            payload: { delta: 5 },
            localDay: todayLocalDay,
            localDate: todayLocalDate,
            tzOffsetMinutes: 999
        };
        await assert.rejects(
            () => runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([badTzEvt]), 0]),
            /Invalid timezone offset/i
        );
        ok("C05", "Server chặn ngày học tương lai, số lượt học âm và múi giờ bất hợp lệ");

        // C07: RPC từ chối khi p_user_id hoặc event.userId không khớp auth.uid()
        await assert.rejects(
            () => runAs("authenticated", USER_C, syncSql, [USER_A, "[]", 0]),
            /Account changed/i
        );
        await assert.rejects(
            () =>
                runAs("authenticated", USER_C, syncSql, [
                    USER_C,
                    JSON.stringify([{ ...negativeEvt, userId: USER_A, payload: { delta: 1 } }]),
                    0
                ]),
            /Unexpected event owner/i
        );
        ok("C07", "RPC sync_progress (SECURITY DEFINER) xác định đúng auth.uid() và chặn giả mạo userId");

        // C06 + B02: Retry cùng một eventId nhiều lần -> idempotent, không cộng trùng
        const retryEvtId = crypto.randomUUID();
        const studyEvt = {
            eventId: retryEvtId,
            userId: USER_C,
            type: "study_activity",
            payload: { delta: 6 },
            localDay: todayLocalDay,
            localDate: todayLocalDate,
            tzOffsetMinutes: tzOffset
        };
        await runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([studyEvt]), 0]);
        await runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([studyEvt]), 0]);
        await runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([studyEvt]), 0]);
        const todayRow = await runAs<{ study_count: number; eligible_study_count: number; leaderboard_eligible: boolean }>(
            "authenticated",
            USER_C,
            `select study_count, eligible_study_count, leaderboard_eligible from public.user_study_days where user_id = $1 and local_day = $2`,
            [USER_C, todayLocalDay]
        );
        assert.equal(todayRow.rows[0].study_count, 6);
        assert.equal(todayRow.rows[0].eligible_study_count, 6);
        assert.equal(todayRow.rows[0].leaderboard_eligible, true);
        ok("C06/B02", "Retry cùng eventId 3 lần chỉ tính đúng 1 lần (study_count = 6, leaderboard_eligible = true)");

        // B09: Offline hơn 48 giờ -> VẪN bảo toàn 100% tiến độ cá nhân, chỉ đánh dấu chưa đủ điều kiện xếp hạng
        const fiveDaysAgo = new Date(now.getTime() - 86400000 * 5);
        const oldDayNum = Storage.localDay(fiveDaysAgo);
        const oldDateKey = Storage.formatLocalDateKey(fiveDaysAgo);
        const offlineOver48Evt = {
            eventId: crypto.randomUUID(),
            userId: USER_C,
            type: "study_activity",
            payload: { delta: 10 },
            localDay: oldDayNum,
            localDate: oldDateKey,
            tzOffsetMinutes: tzOffset
        };
        await runAs("authenticated", USER_C, syncSql, [USER_C, JSON.stringify([offlineOver48Evt]), 0]);
        const oldRow = await runAs<{ study_count: number; leaderboard_eligible: boolean; ineligible_reason: string }>(
            "authenticated",
            USER_C,
            `select study_count, leaderboard_eligible, ineligible_reason from public.user_study_days where user_id = $1 and local_day = $2`,
            [USER_C, oldDayNum]
        );
        assert.equal(oldRow.rows[0].study_count, 10);
        assert.equal(oldRow.rows[0].leaderboard_eligible, false);
        assert.ok(["offline_over_48h", "before_opt_in"].includes(oldRow.rows[0].ineligible_reason));
        ok("B09", "Offline > 48 giờ vẫn lưu đầy đủ 10 lượt học cá nhân, tách riêng cờ xếp hạng tương lai");

        // B01 + B03 + B05 + B08 + B10: Guest nâng cấp + 2 thiết bị + SRS không lệch + ánh xạ batchKey cũ qua RPC
        g.localStorage = new MemoryStorage();
        Storage.setActiveUser(null);
        Storage.setVocabSaved(42, true);
        Storage.scheduleReview(42, true);
        const expectedDue = Storage.getReviewSchedule()["42"].due;
        Storage.recordBatchCompletion("unit01::Chặng 1 (001~030)", 27, 30);

        Storage.setActiveUser(USER_B);
        const imported = Storage.importGuestDataIntoCurrentUser();
        assert.ok(imported && imported.importedVocabCount >= 1);
        await Outbox.flushOutboxWrites();

        const sendForB = async (owner: string, events: unknown[], since: number) => {
            const res = await runAs("authenticated", USER_B, syncSql, [
                owner,
                JSON.stringify(events),
                since
            ]);
            return res.rows[0].result;
        };
        await Progress.exchangeProgress(USER_B, sendForB);
        assert.equal(await Outbox.countUserOutboxEvents(USER_B), 0);

        // Thiết bị thứ 2 của User B nhận đủ tiến độ, lịch SRS nguyên vẹn, mã chặng đã chuẩn hóa batch-unit01-01
        g.localStorage = new MemoryStorage();
        Storage.setActiveUser(USER_B);
        await Progress.exchangeProgress(USER_B, sendForB);
        assert.deepEqual(Storage.getSavedVocabIds(), [42]);
        assert.equal(Storage.getReviewSchedule()["42"].stage, 0);
        assert.equal(Storage.getReviewSchedule()["42"].due, expectedDue);
        assert.equal(Storage.getCompletedBatches()["batch-unit01-01"].bestPct, 90);
        ok("B01/B03/B05/B08/B10", "Nâng cấp Khách -> tài khoản B, đồng bộ sang thiết bị thứ 2, giữ nguyên lịch SRS và chuẩn hóa batch-unit01-01");
    } finally {
        await pg.close();
    }
} finally {
    await vite.close();
}

console.log(`\nHoàn tất kiểm thử Giai đoạn 3 & 3.5: ${passed} nhóm kiểm tra đạt!`);
