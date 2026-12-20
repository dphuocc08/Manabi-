/**
 * Giai đoạn 2 – Kiểm thử tự động:
 *  1. Bảo mật khóa API client (chặn service_role / sb_secret_) & xử lý URL OAuth callback / hủy đăng nhập.
 *  2. Tách biệt hoàn toàn dữ liệu localStorage + quiz đang làm + hàng chờ IndexedDB giữa Khách, Tài khoản A và Tài khoản B;
 *     kiểm tra luồng "Để sau", "Nhập vào tài khoản này" và sổ cái chống nhập trùng trên máy dùng chung.
 *  3. Thực thi trực tiếp file migration SQL trên PostgreSQL 16 thật (@electric-sql/pglite) và dùng phiên B
 *     gọi truy vấn đọc / thêm / sửa / xóa dữ liệu của A + thử tự nâng quyền admin để xác nhận RLS chặn 100%.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createServer } from "vite";

const root = process.cwd();
let passed = 0;
function ok(label: string): void {
    passed++;
    console.log(`  ✓ ${label}`);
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
g.location = {
    origin: "https://dphuocc08.github.io",
    href: "https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/"
};
g.history = {
    replaceState(_state: unknown, _title: string, url: string) {
        g.location.href = new URL(url, g.location.origin).toString();
    }
};

function makeFakeJwt(payload: Record<string, unknown>): string {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${h}.${p}.signature`;
}

const vite = await createServer({
    root,
    logLevel: "error",
    server: { middlewareMode: true },
    appType: "custom"
});

try {
    const Config = await vite.ssrLoadModule("/src/config.ts");
    const Storage = await vite.ssrLoadModule("/src/storage.ts");
    const Outbox = await vite.ssrLoadModule("/src/sync/outbox.ts");
    const AuthMgr = await vite.ssrLoadModule("/src/auth/auth-manager.ts");

    // =========================================================================
    // 1. Kiểm tra khóa API & xử lý URL OAuth
    // =========================================================================
    console.log("1) Bảo mật khóa API & xử lý URL Google OAuth");

    assert.equal(Config.isForbiddenSecretKey("sb_publishable_abc123"), false);
    assert.equal(Config.isForbiddenSecretKey(makeFakeJwt({ role: "anon" })), false);
    assert.equal(Config.isForbiddenSecretKey("sb_secret_xyz789"), true);
    assert.equal(Config.isForbiddenSecretKey(makeFakeJwt({ role: "service_role" })), true);
    ok("Chặn khóa bí mật sb_secret_ và JWT service_role trên trình duyệt");

    const cancelNotice = AuthMgr.extractOAuthErrorFromLocation(
        "https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/?error=access_denied&error_description=User+canceled"
    );
    assert.ok(cancelNotice);
    assert.match(cancelNotice.message, /hủy đăng nhập Google/);
    ok("Nhận diện người học bấm Hủy ở màn hình Google (access_denied)");

    const cleaned = AuthMgr.buildCleanLocationUrl(
        "https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/?code=pkce_123&state=st_456&keep=1#access_token=tok_789"
    );
    assert.equal(cleaned.changed, true);
    assert.equal(cleaned.cleanRelativeUrl, "/Vocabulary-mimikra-oberuN3/?keep=1");
    ok("Dọn sạch tham số nhạy cảm (code, state, access_token) khỏi thanh địa chỉ");

    // =========================================================================
    // 2. Tách dữ liệu cục bộ + quiz đang làm + outbox giữa Khách, User A, User B
    // =========================================================================
    console.log("2) Tách dữ liệu cục bộ, quiz dở dang & hàng chờ đồng bộ (Khách / User A / User B)");

    Outbox.initOutboxMutationBridge();

    const USER_A = {
        id: "11111111-1111-4111-8111-111111111111",
        email: "hocvien.a@example.com",
        displayName: "Học viên A",
        avatarUrl: ""
    };
    const USER_B = {
        id: "22222222-2222-4222-8222-222222222222",
        email: "hocvien.b@example.com",
        displayName: "Học viên B",
        avatarUrl: ""
    };

    // Nạp dữ liệu Khách (fixture Giai đoạn 0: saved=[1], wrong=[2], mastered=[3], 1 chặng 90%, 2 ngày học, 1 quiz dở câu 3/5)
    const fixture = JSON.parse(
        fs.readFileSync(path.join(root, "tests/fixtures/phase0-legacy-storage.json"), "utf8")
    ) as Record<string, string>;
    for (const [k, v] of Object.entries(fixture)) g.localStorage.setItem(k, v);

    let authListener: ((event: string, user: any) => void) | null = null;
    let currentMockUser: any = null;
    let switchLog: Array<{ before: string | null; after?: string | null }> = [];

    const mockAdapter = {
        isConfigured: () => true,
        getInitialUser: async () => currentMockUser,
        onAuthStateChange: (cb: (event: string, user: any) => void) => {
            authListener = cb;
            return () => {
                authListener = null;
            };
        },
        signInWithGoogle: async (_redirectTo: string) => ({ error: null }),
        signOut: async () => {
            currentMockUser = null;
            return { error: null };
        }
    };

    // Mô phỏng quay về từ Google khi bấm Hủy
    g.location.href =
        "https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/?error=access_denied&error_description=Canceled";
    await AuthMgr.initAuthManager(
        {
            onBeforeAccountSwitch: (outgoing: string | null) => {
                switchLog.push({ before: outgoing });
            },
            onAfterAccountSwitch: async (incoming: string | null) => {
                if (switchLog.length > 0) switchLog[switchLog.length - 1].after = incoming;
            }
        },
        mockAdapter
    );

    let snap = AuthMgr.getAuthSnapshot();
    assert.equal(snap.user, null);
    assert.ok(snap.notice && /hủy đăng nhập Google/.test(snap.notice.message));
    assert.equal(g.location.href, "https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/");
    assert.deepEqual(Storage.getSavedVocabIds(), [1]);
    assert.equal(Storage.getActiveSession()?.currentIndex, 2);
    ok("Khi hủy ở Google: URL được dọn sạch, hiện thông báo nhẹ và giữ nguyên tiến độ Khách");

    // Đăng nhập Tài khoản A
    currentMockUser = USER_A;
    authListener!("SIGNED_IN", USER_A);
    await new Promise((r) => setTimeout(r, 30));

    snap = AuthMgr.getAuthSnapshot();
    assert.equal(snap.user?.id, USER_A.id);
    assert.equal(Storage.getActiveUserId(), USER_A.id);
    // Trước khi nhập dữ liệu Khách, A hoàn toàn trống và KHÔNG thấy quiz dở của Khách
    assert.deepEqual(Storage.getSavedVocabIds(), []);
    assert.equal(Storage.getActiveSession(), null);
    assert.ok(snap.pendingGuestImport);
    assert.equal(snap.pendingGuestImport.totalVocabTouched, 3);
    assert.equal(snap.pendingGuestImport.completedBatchCount, 1);
    assert.equal(snap.pendingGuestImport.studyDayCount, 2);
    ok("Tài khoản A đăng nhập: tách biệt hoàn toàn với Khách, phát hiện đúng 3 từ · 1 chặng · 2 ngày học Khách");

    // A bấm "Để sau"
    AuthMgr.deferGuestDataImport();
    snap = AuthMgr.getAuthSnapshot();
    assert.equal(snap.pendingGuestImport, null);
    assert.equal(snap.hasManualGuestImport, true);
    assert.deepEqual(Storage.getSavedVocabIds(), []);
    ok("Chọn “Để sau”: ẩn hộp thoại trong phiên hiện tại nhưng vẫn cho phép mở lại thủ công");

    // A mở lại hộp thoại và chọn "Nhập vào tài khoản này"
    assert.equal(AuthMgr.openManualGuestImportPrompt(), true);
    await AuthMgr.confirmGuestDataImport();
    await new Promise((r) => setTimeout(r, 30));

    assert.deepEqual(Storage.getSavedVocabIds(), [1]);
    assert.deepEqual(Storage.getWrongIds(), [2]);
    assert.deepEqual(Storage.getMasteredIds(), [3]);
    assert.equal(Storage.getCompletedBatches()["unit01::Chặng 2 (031~060)"].bestPct, 90);
    // A lưu thêm từ 10 và tạo phiên quiz riêng của A ở câu 1/5
    Storage.setVocabSaved(10, true);
    const guestSession = JSON.parse(fixture.mimi_active_batch_session);
    Storage.saveActiveSession({ ...guestSession, currentIndex: 0 });
    assert.equal(Storage.getActiveSession()?.currentIndex, 0);

    const outboxCountA = await Outbox.countUserOutboxEvents(USER_A.id);
    assert.ok(outboxCountA >= 6, `Outbox của A phải ghi nhận các thay đổi (thực tế: ${outboxCountA})`);
    ok(`Chọn “Nhập vào tài khoản này”: gộp tiến độ vào A và xếp ${outboxCountA} sự kiện vào outbox riêng của A`);

    // Đăng xuất về Khách
    await AuthMgr.signOutCurrentAccount();
    assert.equal(Storage.getActiveUserId(), null);
    assert.deepEqual(Storage.getSavedVocabIds(), [1]); // Không chứa từ 10 của A
    assert.equal(Storage.getActiveSession()?.currentIndex, 2); // Quiz câu 3/5 của Khách vẫn nguyên
    ok("Đăng xuất về Khách: dữ liệu riêng của A (từ #10, quiz 1/5) không rò rỉ sang Khách");

    // Đăng nhập Tài khoản B trên CÙNG máy tính dùng chung
    currentMockUser = USER_B;
    authListener!("SIGNED_IN", USER_B);
    await new Promise((r) => setTimeout(r, 30));

    snap = AuthMgr.getAuthSnapshot();
    assert.equal(snap.user?.id, USER_B.id);
    assert.equal(snap.pendingGuestImport, null, "B không được phép bị gợi ý nhập lại dữ liệu Khách mà A đã nhận!");
    assert.equal(snap.hasManualGuestImport, false);
    assert.deepEqual(Storage.getSavedVocabIds(), []);
    assert.deepEqual(Storage.getWrongIds(), []);
    assert.deepEqual(Storage.getCompletedBatches(), {});
    assert.equal(Storage.getActiveSession(), null);
    assert.equal(await Outbox.countUserOutboxEvents(USER_B.id), 0);
    assert.deepEqual(await Outbox.listUserOutboxEvents(USER_B.id), []);
    assert.equal(await Outbox.countUserOutboxEvents(USER_A.id), outboxCountA);
    ok("Tài khoản B trên cùng trình duyệt: không bị hỏi nhập lại dữ liệu Khách, tiến độ & outbox của B = 0, outbox của A vẫn còn nguyên");

    // B học riêng từ #25 rồi đổi trực tiếp sang A
    Storage.setVocabSaved(25, true);
    assert.equal(await Outbox.countUserOutboxEvents(USER_B.id), 1);

    currentMockUser = USER_A;
    authListener!("SIGNED_IN", USER_A);
    await new Promise((r) => setTimeout(r, 30));

    assert.deepEqual(Storage.getSavedVocabIds(), [1, 10]);
    assert.equal(Storage.getActiveSession()?.currentIndex, 0);
    assert.equal(await Outbox.countUserOutboxEvents(USER_A.id), outboxCountA);
    assert.equal(await Outbox.countUserOutboxEvents(USER_B.id), 1);
    ok("Đổi qua lại giữa B và A: mỗi người chỉ thấy đúng từ đã lưu, quiz dở và hàng chờ đồng bộ của riêng mình");

    await Outbox.resetOutboxConnection();

    // =========================================================================
    // 3. Kiểm thử trực tiếp Migration SQL & RLS trên PostgreSQL 16 thật (PGlite)
    // =========================================================================
    console.log("3) Kiểm thử trực tiếp chính sách PostgreSQL Row Level Security (RLS) bằng phiên B");

    // Xóa mock globalThis.window để Emscripten của PGlite nhận diện đúng môi trường Node.js
    delete g.window;
    const pg = new PGlite();
    try {
        // Khởi tạo hạ tầng auth chuẩn của Supabase (schema auth, bảng auth.users, hàm auth.uid(), role anon & authenticated không có quyền BYPASSRLS)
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
            returns uuid
            language sql
            stable
            as $fn$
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

        // Chạy nguyên văn file migration SQL của dự án
        const migrationSql = fs.readFileSync(
            path.join(root, "supabase/migrations/20261207000001_phase2_auth_and_rls.sql"),
            "utf8"
        );
        await pg.exec(migrationSql);
        ok("Thực thi thành công migration 20261207000001_phase2_auth_and_rls.sql trên PostgreSQL 16");

        // Tạo 2 user A và B trong auth.users (trigger on_auth_user_created tự tạo hồ sơ)
        await pg.query(
            `insert into auth.users (id, email, raw_user_meta_data)
             values ($1, $2, '{"full_name":"Nguyễn Văn A"}'::jsonb),
                    ($3, $4, '{"full_name":"Trần Thị B"}'::jsonb)`,
            [USER_A.id, USER_A.email, USER_B.id, USER_B.email]
        );

        // Helper chạy truy vấn dưới danh nghĩa JWT của một phiên trình duyệt cụ thể (giống hệt PostgREST / Supabase API)
        async function runAsSession<T = any>(
            role: "authenticated" | "anon",
            jwtSub: string | null,
            sql: string,
            params: unknown[] = []
        ) {
            await pg.exec("begin");
            try {
                await pg.exec(`set local role ${role}`);
                await pg.query(`select set_config('request.jwt.claim.sub', $1, true)`, [
                    jwtSub || ""
                ]);
                const res = await pg.query<T>(sql, params);
                await pg.exec("commit");
                return res;
            } catch (err) {
                await pg.exec("rollback");
                throw err;
            }
        }

        // Phiên A ghi dữ liệu học tập của A
        await runAsSession(
            "authenticated",
            USER_A.id,
            `insert into public.user_vocab_states (user_id, vocab_id, is_saved, is_wrong, is_mastered, review_stage, review_due_ms)
             values ($1, 1, true, false, true, 2, 1797000000000)`,
            [USER_A.id]
        );
        await runAsSession(
            "authenticated",
            USER_A.id,
            `insert into public.user_completed_batches (user_id, batch_key, best_pct, total)
             values ($1, 'unit01::Chặng 1 (001~030)', 95, 30)`,
            [USER_A.id]
        );
        await runAsSession(
            "authenticated",
            USER_A.id,
            `insert into public.user_study_days (user_id, local_day, local_date, tz_offset_minutes, study_count)
             values ($1, 20794, '2026-12-07', -420, 15)`,
            [USER_A.id]
        );
        await runAsSession(
            "authenticated",
            USER_A.id,
            `insert into public.sync_applied_events (user_id, event_id, event_type, local_day, local_date)
             values ($1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'vocab_saved', 20794, '2026-12-07')`,
            [USER_A.id]
        );

        const ownCheck = await runAsSession(
            "authenticated",
            USER_A.id,
            `select vocab_id, is_saved from public.user_vocab_states`
        );
        assert.equal(ownCheck.rows.length, 1);
        ok("Phiên A đọc & ghi bình thường dữ liệu thuộc sở hữu của A");

        // Phiên B gọi trực tiếp API cố ĐỌC dữ liệu của A trên cả 5 bảng
        for (const table of [
            "user_profiles",
            "user_vocab_states",
            "user_completed_batches",
            "user_study_days",
            "sync_applied_events"
        ]) {
            const leak = await runAsSession(
                "authenticated",
                USER_B.id,
                `select * from public.${table} where user_id = $1`,
                [USER_A.id]
            );
            assert.equal(leak.rows.length, 0, `Bảng ${table} bị lộ dữ liệu của A cho B!`);
        }
        ok("Phiên B bị chặn ĐỌC 100% dữ liệu của A trên mọi bảng (0 dòng trả về)");

        // Phiên B cố THÊM (INSERT) dữ liệu mạo danh user_id của A
        await assert.rejects(
            () =>
                runAsSession(
                    "authenticated",
                    USER_B.id,
                    `insert into public.user_vocab_states (user_id, vocab_id, is_saved) values ($1, 99, true)`,
                    [USER_A.id]
                ),
            /row-level security policy/i
        );
        ok("Phiên B bị RLS chặn THÊM (INSERT) bản ghi mạo danh user_id của A");

        // Phiên B cố SỬA (UPDATE) dữ liệu của A (kể cả đổi điểm hoặc chiếm quyền sở hữu)
        const updVocab = await runAsSession(
            "authenticated",
            USER_B.id,
            `update public.user_vocab_states set is_saved = false where user_id = $1 returning vocab_id`,
            [USER_A.id]
        );
        assert.equal(updVocab.rows.length, 0);

        const updProfile = await runAsSession(
            "authenticated",
            USER_B.id,
            `update public.user_profiles set display_name = 'B chiếm quyền' where user_id = $1 returning user_id`,
            [USER_A.id]
        );
        assert.equal(updProfile.rows.length, 0);

        // Phiên B cố sửa chính dòng của B nhưng gán user_id sang A (kiểm tra WITH CHECK)
        await runAsSession(
            "authenticated",
            USER_B.id,
            `insert into public.user_vocab_states (user_id, vocab_id, is_saved) values ($1, 5, true)`,
            [USER_B.id]
        );
        await assert.rejects(
            () =>
                runAsSession(
                    "authenticated",
                    USER_B.id,
                    `update public.user_vocab_states set user_id = $1 where user_id = $2 and vocab_id = 5`,
                    [USER_A.id, USER_B.id]
                ),
            /row-level security policy/i
        );
        ok("Phiên B bị RLS chặn SỬA (UPDATE) dữ liệu của A và chặn chuyển user_id sang A");

        // Phiên B cố XÓA (DELETE) dữ liệu của A
        const delBatch = await runAsSession(
            "authenticated",
            USER_B.id,
            `delete from public.user_completed_batches where user_id = $1 returning batch_key`,
            [USER_A.id]
        );
        assert.equal(delBatch.rows.length, 0);

        // Xác nhận dữ liệu của A vẫn nguyên vẹn 100%
        const verifyA = await runAsSession(
            "authenticated",
            USER_A.id,
            `select best_pct from public.user_completed_batches where user_id = $1`,
            [USER_A.id]
        );
        assert.equal(verifyA.rows.length, 1);
        assert.equal(verifyA.rows[0].best_pct, 95);
        ok("Phiên B bị RLS chặn XÓA (DELETE) dữ liệu của A; điểm 95% của A còn nguyên vẹn");

        // Phiên B cố tự cấp quyền admin vào user_roles
        await assert.rejects(
            () =>
                runAsSession(
                    "authenticated",
                    USER_B.id,
                    `insert into public.user_roles (user_id, role) values ($1, 'admin')`,
                    [USER_B.id]
                ),
            /permission denied|row-level security/i
        );
        const bIsAdmin = await runAsSession<{ is_admin: boolean }>(
            "authenticated",
            USER_B.id,
            `select public.is_admin() as is_admin`
        );
        assert.equal(bIsAdmin.rows[0].is_admin, false);

        // Phía máy chủ cấp quyền admin cho A -> A thấy is_admin() = true, B không đọc được role của A
        await pg.query(
            `insert into public.user_roles (user_id, role, granted_by) values ($1, 'admin', 'server-test')`,
            [USER_A.id]
        );
        const aIsAdmin = await runAsSession<{ is_admin: boolean }>(
            "authenticated",
            USER_A.id,
            `select public.is_admin() as is_admin`
        );
        assert.equal(aIsAdmin.rows[0].is_admin, true);
        const bPeekRoles = await runAsSession(
            "authenticated",
            USER_B.id,
            `select * from public.user_roles`
        );
        assert.equal(bPeekRoles.rows.length, 0);
        ok("Vai trò admin chỉ do máy chủ cấp; phiên B không thể tự nâng quyền hay dò danh sách admin");

        // Khách chưa đăng nhập (role anon) không thể đọc/ghi bảng tiến độ
        await assert.rejects(
            () => runAsSession("anon", null, `select * from public.user_vocab_states`),
            /permission denied/i
        );
        ok("Phiên ẩn danh (anon) bị thu hồi toàn bộ quyền truy cập trực tiếp vào bảng tiến độ");

        await pg.exec(fs.readFileSync(path.join(root, "supabase/migrations/20261220000001_sync_progress.sql"), "utf8"));
        const { exchangeProgress } = await vite.ssrLoadModule("/src/sync/progress.ts");
        const syncSql = "select public.sync_progress($1, $2::jsonb, $3) as result";
        const uid = crypto.randomUUID();
        await pg.query("insert into auth.users(id) values ($1)", [uid]);
        async function send(owner: string, events: unknown[], since: number) {
            const response = await runAsSession("authenticated", uid, syncSql, [
                owner, JSON.stringify(events), since
            ]);
            return response.rows[0].result;
        }
        await assert.rejects(() => send(USER_A.id, [], 0), /Account changed/);
        await assert.rejects(() => runAsSession("anon", null, syncSql, [uid, "[]", 0]), /permission denied/i);
        Storage.setActiveUser(uid);
        const phone = new MemoryStorage();
        const desktop = new MemoryStorage();
        g.localStorage = phone;
        Storage.setVocabSaved(77, true);
        Storage.addWrongId(77);
        Storage.scheduleReview(77, false);
        Storage.recordStudyActivity(2);
        Storage.recordBatchCompletion("n3-test", 9, 10);
        Storage.setDailyGoal(50);
        await Outbox.flushOutboxWrites();
        const pending = await Outbox.listUserOutboxEvents(uid);
        assert.ok(pending.length >= 6);
        await assert.rejects(() => send(uid, [...pending, { ...pending[0], userId: USER_A.id }], 0));
        assert.equal((await send(uid, [], 0)).vocabStates.length, 0);
        await assert.rejects(() => exchangeProgress(uid, async (...args: Parameters<typeof send>) => {
            await send(...args);
            throw new Error("lost response");
        }), /lost response/);
        assert.equal(await Outbox.countUserOutboxEvents(uid), pending.length);
        await exchangeProgress(uid, send);
        assert.equal(await Outbox.countUserOutboxEvents(uid), 0);
        g.localStorage = desktop;
        await exchangeProgress(uid, send);
        assert.deepEqual(Storage.getSavedVocabIds(), [77]);
        assert.equal(Storage.getReviewSchedule()[77].stage, -1);
        assert.equal(Storage.getDailyLog()[Storage.formatLocalDateKey()], 2);
        assert.equal(Storage.getDailyGoal(), 50);
        Storage.recordStudyActivity(1);
        Storage.setVocabSaved(77, false);
        Storage.recordBatchCompletion("n3-test", 4, 10);
        Storage.scheduleReview(77, true);
        let inFlight = true;
        await exchangeProgress(uid, async (...args: Parameters<typeof send>) => {
            const reply = await send(...args);
            if (inFlight) {
                inFlight = false;
                Storage.removeWrongId(77);
                Storage.addMasteredId(77);
            }
            return reply;
        });
        g.localStorage = phone;
        await exchangeProgress(uid, send);
        assert.deepEqual(Storage.getSavedVocabIds(), []);
        assert.deepEqual(Storage.getWrongIds(), []);
        assert.deepEqual(Storage.getMasteredIds(), [77]);
        assert.equal(Storage.getCompletedBatches()["n3-test"].bestPct, 90);
        assert.equal(Storage.getDailyLog()[Storage.formatLocalDateKey()], 3);
        assert.equal(Storage.getReviewSchedule()[77].stage, 0);
        assert.equal(await exchangeProgress(uid, send), false);
        assert.equal(await Outbox.countUserOutboxEvents(USER_A.id), outboxCountA);
        ok("Đồng bộ hai máy, gỡ từ, giữ điểm cao, đổi dữ liệu lúc gửi, gửi lại và phân quyền");
    } finally {
        await pg.close();
    }
} finally {
    await vite.close();
}

console.log(`\nHoàn tất Giai đoạn 2: ${passed} nhóm kiểm tra đạt!`);
