/**
 * Kiểm thử E2E Giai đoạn 2 trên trình duyệt Chrome thật (Mobile 390x844 + Desktop 1280x800):
 *  - Chạy luồng PKCE thật của @supabase/supabase-js (`signInWithOAuth`, `detectSessionInUrl`,
 *    `onAuthStateChange`, `signOut`) qua máy chủ OAuth/GoTrue giả lập cục bộ.
 *  - Kiểm tra trên cả khung hình Điện thoại (390x844) và Máy tính (1280x800):
 *      1. Hủy ở màn hình Google (`?error=access_denied`) -> URL sạch, thông báo rõ, giữ nguyên Khách.
 *      2. Khách có tiến độ -> Đăng nhập Tài khoản A -> Hộp thoại hỏi nhập dữ liệu Khách ("Để sau" rồi
 *         "Nhập vào tài khoản này") -> gộp đúng số từ, số chặng, chuỗi ngày học.
 *      3. Đang mở màn hình Quiz -> Đăng xuất -> đóng phiên cũ ngay lập tức, về không gian Khách.
 *      4. Đăng nhập Tài khoản B trên cùng trình duyệt -> không bị hỏi nhập lại dữ liệu Khách,
 *         tiến độ của B tách biệt 100% với A và Khách, tải lại trang vẫn giữ đúng phiên B.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { build, preview } from "vite";
import { getProductionBasePath } from "../src/base-path.ts";

const root = process.cwd();
const AUTH_PORT = 4188;
const APP_PORT = 4189;
const BASE_PATH = getProductionBasePath();
const APP_URL = `http://127.0.0.1:${APP_PORT}${BASE_PATH}`;

const USERS = {
    userA: {
        id: "11111111-1111-4111-8111-111111111111",
        aud: "authenticated",
        role: "authenticated",
        email: "nguyenvana@example.com",
        app_metadata: { provider: "google", providers: ["google"] },
        user_metadata: { full_name: "Phuoc Dang", name: "Phuoc Dang" },
        created_at: "2026-12-07T00:00:00.000Z"
    },
    userB: {
        id: "22222222-2222-4222-8222-222222222222",
        aud: "authenticated",
        role: "authenticated",
        email: "tranthib@example.com",
        app_metadata: { provider: "google", providers: ["google"] },
        user_metadata: { full_name: "Trần Thị B", name: "Trần Thị B" },
        created_at: "2026-12-07T00:00:00.000Z"
    }
} as const;

function makeSessionJwt(sub: string, email: string): string {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const payload = Buffer.from(
        JSON.stringify({ sub, email, role: "authenticated", aud: "authenticated", exp })
    ).toString("base64url");
    return `${header}.${payload}.mock_sig`;
}

function findBrowserBinary(): string {
    const candidates = [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    throw new Error("Không tìm thấy Chrome hoặc Edge.");
}

class CdpConnection {
    private ws: WebSocket;
    private nextId = 1;
    private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

    private constructor(ws: WebSocket) {
        this.ws = ws;
        ws.addEventListener("message", (ev) => {
            const msg = JSON.parse(String(ev.data));
            if (msg.id && this.pending.has(msg.id)) {
                const entry = this.pending.get(msg.id)!;
                this.pending.delete(msg.id);
                if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
                else entry.resolve(msg.result);
            }
        });
    }

    static async connect(wsUrl: string): Promise<CdpConnection> {
        const ws = new WebSocket(wsUrl);
        await new Promise<void>((resolve, reject) => {
            ws.addEventListener("open", () => resolve(), { once: true });
            ws.addEventListener("error", (e) => reject(new Error(String(e))), { once: true });
        });
        return new CdpConnection(ws);
    }

    send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        });
    }

    async eval<T = any>(sessionId: string, expression: string): Promise<T> {
        const res = await this.send(
            "Runtime.evaluate",
            { expression, awaitPromise: true, returnByValue: true },
            sessionId
        );
        if (res.exceptionDetails) {
            throw new Error(
                `Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ""}`
            );
        }
        return res.result?.value as T;
    }

    close(): void {
        try {
            this.ws.close();
        } catch {}
    }
}

async function waitFor<T>(
    fn: () => Promise<T | null | false | undefined>,
    label: string,
    timeoutMs = 15000
): Promise<T> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const val = await fn();
            if (val) return val;
        } catch {
            // Context may be mid-navigation during OAuth 302 redirect; retry cleanly
        }
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timeout waiting for: ${label}`);
}

// 1. Khởi tạo máy chủ Mock Supabase GoTrue OAuth2 PKCE
let nextOAuthBehavior: "cancel" | "userA" | "userB" = "cancel";
let lastAuthorizeRedirectTo = "";
let syncedEvents: string[] = [];

const authServer = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }

    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${AUTH_PORT}`);

    if (reqUrl.pathname === "/rest/v1/rpc/sync_progress" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        syncedEvents.push(...request.p_events.map((event: {type: string}) => event.type));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
            userId: request.p_user_id,
            revision: syncedEvents.length + 1,
            vocabStates: [], completedBatches: [], studyDays: []
        }));
        return;
    }

    if (reqUrl.pathname === "/auth/v1/authorize") {
        const redirectTo = reqUrl.searchParams.get("redirect_to") || APP_URL;
        lastAuthorizeRedirectTo = redirectTo;
        const target = new URL(redirectTo);
        if (nextOAuthBehavior === "cancel") {
            target.searchParams.set("error", "access_denied");
            target.searchParams.set("error_description", "User canceled Google sign in");
        } else {
            target.searchParams.set("code", `pkce_code_${nextOAuthBehavior}`);
        }
        res.writeHead(302, { Location: target.toString() });
        res.end();
        return;
    }

    if (reqUrl.pathname === "/auth/v1/signup" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        const customUser = {
            ...USERS.userB,
            email: String(body.email || USERS.userB.email),
            user_metadata: {
                full_name: String(body.data?.full_name || "Trần Thị B"),
                name: String(body.data?.name || "Trần Thị B")
            }
        };
        const accessToken = makeSessionJwt(customUser.id, customUser.email);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
            JSON.stringify({
                access_token: accessToken,
                token_type: "bearer",
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                refresh_token: "refresh_userB",
                user: customUser
            })
        );
        return;
    }

    if (reqUrl.pathname === "/auth/v1/token" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const bodyText = Buffer.concat(chunks).toString("utf8");
        let parsed: Record<string, any> = {};
        try {
            parsed = JSON.parse(bodyText);
        } catch {
            parsed = Object.fromEntries(new URLSearchParams(bodyText));
        }
        const grantType = reqUrl.searchParams.get("grant_type") || "";
        const authCode = String(parsed.auth_code || parsed.code || "");
        const email = String(parsed.email || "");
        const key: "userA" | "userB" =
            authCode.includes("userB") || (grantType === "password" && email.includes("tranthib"))
                ? "userB"
                : "userA";
        const user = USERS[key];
        const accessToken = makeSessionJwt(user.id, user.email);

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
            JSON.stringify({
                access_token: accessToken,
                token_type: "bearer",
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                refresh_token: `refresh_${key}`,
                user
            })
        );
        return;
    }

    if (reqUrl.pathname === "/auth/v1/user") {
        const authHeader = req.headers.authorization || "";
        const isB = authHeader.includes(Buffer.from(USERS.userB.id).toString("base64url").slice(0, 8));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(isB ? USERS.userB : USERS.userA));
        return;
    }

    if (reqUrl.pathname === "/auth/v1/logout") {
        res.writeHead(204);
        res.end();
        return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
});

await new Promise<void>((resolve) => authServer.listen(AUTH_PORT, "127.0.0.1", () => resolve()));

// 2. Build ứng dụng với VITE_SUPABASE_URL trỏ tới máy chủ OAuth cục bộ
process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${AUTH_PORT}`;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_local_e2e_test_key";
await build({ root, logLevel: "error" });

const previewServer = await preview({
    root,
    preview: { host: "127.0.0.1", port: APP_PORT, strictPort: true }
});

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mimi-phase2-e2e-"));
const chrome = spawn(
    findBrowserBinary(),
    [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${userDataDir}`,
        "--remote-debugging-port=0",
        "about:blank"
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
);

let wsEndpoint = "";
chrome.stderr.setEncoding("utf8");
chrome.stderr.on("data", (chunk: string) => {
    const m = chunk.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsEndpoint = m[1];
});

let cdp: CdpConnection | null = null;

try {
    await waitFor(async () => (wsEndpoint ? wsEndpoint : null), "Chrome DevTools endpoint");
    cdp = await CdpConnection.connect(wsEndpoint);

    // =========================================================================
    // PHẦN A: Khung hình ĐIỆN THOẠI (390x844) — Hủy ở Google & Đăng nhập OAuth
    // =========================================================================
    const { targetId: mobileTab } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: ms } = await cdp.send("Target.attachToTarget", {
        targetId: mobileTab,
        flatten: true
    });
    await cdp.send("Page.enable", {}, ms);
    await cdp.send("Runtime.enable", {}, ms);
    await cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
        ms
    );

    await cdp.send("Page.navigate", { url: APP_URL }, ms);
    await waitFor(
        () =>
            cdp!.eval<boolean>(
                ms,
                `Boolean(document.getElementById("header-login-btn"))`
            ),
        "Nút Tài khoản trên giao diện điện thoại"
    );

    const drawerFit = await cdp.eval(ms, `(() => {
        const drawer = document.getElementById("mobile-sidebar");
        document.getElementById("side-open").click();
        const visible = drawer.open && drawer.querySelector("#header-nav").clientWidth > 0;
        const overflow = drawer.scrollWidth > drawer.clientWidth;
        document.getElementById("nav-settings").click();
        const settings = document.getElementById("mode-dialog");
        const switched = !drawer.open && settings.open;
        settings.close();
        return { visible, overflow, switched };
    })()`);
    assert.deepEqual(drawerFit, { visible: true, overflow: false, switched: true });
    console.log("  ✓ Menu điện thoại mở vừa màn hình và đóng trước khi vào cài đặt");

    const mobileHeaderFit = await cdp.eval<{
        themeRight: number;
        themeHeight: number;
        loginLeft: number;
        loginRight: number;
        loginWidth: number;
        loginHeight: number;
        pageOverflow: boolean;
        navOverflow: boolean;
    }>(
        ms,
        `(() => {
            const theme = document.getElementById("theme-toggle-btn").getBoundingClientRect();
            const login = document.getElementById("header-login-btn").getBoundingClientRect();
            const nav = document.getElementById("header-nav");
            return {
                themeRight: Math.round(theme.right),
                themeHeight: Math.round(theme.height),
                loginLeft: Math.round(login.left),
                loginRight: Math.round(login.right),
                loginWidth: Math.round(login.width),
                loginHeight: Math.round(login.height),
                pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
                navOverflow: Boolean(nav && nav.scrollWidth > nav.clientWidth)
            };
        })()`
    );
    assert.ok(
        mobileHeaderFit.loginWidth >= 44 && mobileHeaderFit.loginHeight >= 44,
        `Vùng chạm nút Tài khoản trên điện thoại phải >= 44x44 (got ${mobileHeaderFit.loginWidth}x${mobileHeaderFit.loginHeight})`
    );
    assert.ok(
        mobileHeaderFit.themeHeight >= 44,
        `Vùng chạm nút Sáng/Tối trên điện thoại phải >= 44px (got ${mobileHeaderFit.themeHeight})`
    );
    assert.ok(
        mobileHeaderFit.loginLeft >= mobileHeaderFit.themeRight,
        `Nút Tài khoản phải nằm bên phải nút Sáng/Tối (themeRight=${mobileHeaderFit.themeRight}, loginLeft=${mobileHeaderFit.loginLeft})`
    );
    assert.ok(
        mobileHeaderFit.loginRight <= 390,
        `Nút Tài khoản tràn khung hình mobile: right=${mobileHeaderFit.loginRight}`
    );
    assert.equal(mobileHeaderFit.pageOverflow, false, "Trang điện thoại 390px không được tràn ngang");
    assert.equal(mobileHeaderFit.navOverflow, false, "Thanh điều hướng điện thoại 390px không được cuộn ngang");
    console.log(
        `  ✓ Giao diện Điện thoại (390x844): nút “Tài khoản” (${mobileHeaderFit.loginWidth}x${mobileHeaderFit.loginHeight}px) nằm bên phải nút Sáng/Tối, vừa khít header (right=${mobileHeaderFit.loginRight}px, không tràn ngang)`
    );

    // Mở hộp thoại Tài khoản trên 390px, kiểm tra cả 2 tab Đăng ký & Đăng nhập rồi bấm Google -> HỦY ở màn hình Google
    nextOAuthBehavior = "cancel";
    await cdp.eval(ms, `document.getElementById("header-login-btn")?.click()`);
    const mobileAuthTabs = await cdp.eval<{
        dialogOpen: boolean;
        registerHeading: string;
        nameVisible: boolean;
        loginHeading: string;
    }>(
        ms,
        `(() => {
            const dlg = document.getElementById("auth-modal-dialog");
            document.getElementById("auth-tab-register")?.click();
            const registerHeading = document.getElementById("auth-modal-heading")?.textContent?.trim() || "";
            const nameVisible = !document.getElementById("auth-field-name-wrap")?.classList.contains("hidden");
            document.getElementById("auth-tab-login")?.click();
            const loginHeading = document.getElementById("auth-modal-heading")?.textContent?.trim() || "";
            return {
                dialogOpen: Boolean(dlg && dlg.open),
                registerHeading,
                nameVisible,
                loginHeading
            };
        })()`
    );
    assert.equal(mobileAuthTabs.dialogOpen, true);
    assert.equal(mobileAuthTabs.registerHeading, "Đăng ký tài khoản");
    assert.equal(mobileAuthTabs.nameVisible, true);
    assert.equal(mobileAuthTabs.loginHeading, "Đăng nhập");
    await cdp.eval(ms, `document.getElementById("google-signin-btn")?.click()`);

    const cancelCheck = await waitFor(
        () =>
            cdp!.eval<{ href: string; banner: string } | null>(
                ms,
                `(() => {
                    const bannerEl = document.getElementById("auth-notice-banner");
                    if (!bannerEl || bannerEl.classList.contains("hidden")) return null;
                    return {
                        href: location.href,
                        banner: document.getElementById("auth-notice-text")?.textContent?.trim() || ""
                    };
                })()`
            ),
        "Thông báo hủy đăng nhập Google trên điện thoại"
    );
    assert.equal(lastAuthorizeRedirectTo, APP_URL);
    assert.equal(cancelCheck.href, APP_URL);
    assert.match(cancelCheck.banner, /hủy đăng nhập Google/);
    console.log("  ✓ Hủy ở màn hình Google trên điện thoại: redirectTo đúng gốc Pages, dọn sạch ?error= và giữ chế độ Khách");

    // Đăng nhập thành công trên Điện thoại với User A
    nextOAuthBehavior = "userA";
    await cdp.eval(ms, `document.getElementById("header-login-btn")?.click()`);
    await cdp.eval(ms, `document.getElementById("google-signin-btn")?.click()`);
    const mobileSignedUser = await waitFor(
        () =>
            cdp!.eval<string | null>(
                ms,
                `document.getElementById("auth-user-menu-btn")?.textContent?.trim() || null`
            ),
        "Đăng nhập PKCE thành công trên điện thoại"
    );
    assert.equal(mobileSignedUser, "Dang");
    assert.equal(await cdp.eval(ms, `document.querySelector("#auth-user-menu-btn img, #auth-user-menu-btn .lib-user-avatar") === null`), true);
    const mobileCleanHref = await cdp.eval<string>(ms, `location.href`);
    assert.equal(mobileCleanHref, APP_URL);
    console.log("  ✓ Đăng nhập Google PKCE trên điện thoại, hiển thị Dang và dọn sạch ?code= khỏi URL");

    // Xóa toàn bộ dữ liệu để bắt đầu kịch bản Máy tính dùng chung từ trạng thái Khách có dữ liệu cũ
    await cdp.eval(ms, `localStorage.clear()`);
    await cdp.send("Target.closeTarget", { targetId: mobileTab });

    // =========================================================================
    // PHẦN B: Khung hình MÁY TÍNH (1280x800) — Khách -> A -> Đăng xuất -> B
    // =========================================================================
    const { targetId: deskTab } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: ds } = await cdp.send("Target.attachToTarget", {
        targetId: deskTab,
        flatten: true
    });
    await cdp.send("Page.enable", {}, ds);
    await cdp.send("Runtime.enable", {}, ds);
    await cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
        ds
    );

    await cdp.send("Page.navigate", { url: APP_URL }, ds);
    await waitFor(
        () => cdp!.eval<boolean>(ds, `document.querySelectorAll("#units-container details").length > 0`),
        "Tải trang chủ trên máy tính"
    );

    const dashboard = await cdp.eval(ds, `(() => {
        const el = id => document.getElementById(id);
        const visible = id => Boolean(el(id).offsetWidth);
        const word = el("word-text").textContent;
        const save = el("word-save");
        const home = visible("daily-word") && !visible("lib-contents");
        save.click();
        const saved = save.getAttribute("aria-pressed") === "true" && !el("saved-vocab-count").hidden;
        save.click();
        const removed = save.getAttribute("aria-pressed") === "false" && el("saved-vocab-count").hidden;
        el("nav-vocab").click();
        const vocab = visible("lib-contents") && !visible("daily-word");
        el("nav-btn-home").click();
        return { home, saved, removed, vocab, stable: !!word && word === el("word-text").textContent && visible("daily-word") };
    })()`);
    assert.deepEqual(dashboard, { home: true, saved: true, removed: true, vocab: true, stable: true });

    const widths = await cdp.eval(ds, `(() => {
        const sidebar = document.getElementById("desktop-sidebar");
        const expanded = sidebar.offsetWidth;
        document.getElementById("side-toggle").click();
        return [expanded, sidebar.offsetWidth];
    })()`);
    assert.deepEqual(widths, [220, 68]);
    await cdp.send("Page.reload", {}, ds);
    await waitFor(() => cdp!.eval<boolean>(ds, `document.getElementById("desktop-sidebar")?.offsetWidth === 68 &&
        Boolean(document.querySelector("#units-container .lesson-row"))`), "Giữ thanh bên thu gọn khi tải lại");
    await cdp.eval(ds, `document.getElementById("side-toggle").click()`);
    assert.equal(await cdp.eval(ds, `document.getElementById("desktop-sidebar").offsetWidth`), 220);
    console.log("  ✓ Thanh bên thu gọn, ghi nhớ khi tải lại và mở rộng");

    // Bơm dữ liệu học Khách (fixture Giai đoạn 0)
    const fixtureRaw = fs.readFileSync(
        path.join(root, "tests/fixtures/phase0-legacy-storage.json"),
        "utf8"
    );
    await cdp.eval(
        ds,
        `(() => {
            localStorage.clear();
            const d = ${fixtureRaw};
            const today = new Date();
            const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000;
            for (const key of Object.keys(d)) {
                if (key.startsWith("mimi_study_day_")) delete d[key];
            }
            d["mimi_study_day_" + localDay] = "1";
            d["mimi_study_day_" + (localDay - 1)] = "1";
            const dateKey = new Date(localDay * 86400000).toISOString().slice(0, 10);
            d.mimi_daily_study_log = JSON.stringify({ [dateKey]: 15 });
            for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v);
            location.reload();
        })()`
    );
    await waitFor(
        () => cdp!.eval<boolean>(ds, `Boolean(document.querySelector('[data-resume-action="resume"]'))`),
        "Dữ liệu Khách hiển thị trước khi đăng nhập"
    );

    // Tài khoản A mở hộp thoại Đăng nhập trên máy tính rồi đăng nhập
    nextOAuthBehavior = "userA";
    await cdp.eval(ds, `document.getElementById("header-login-btn")?.click()`);
    await cdp.eval(ds, `document.getElementById("google-signin-btn")?.click()`);

    const importModalStats = await waitFor(
        () =>
            cdp!.eval<{ open: boolean; vocab: string; batches: string; days: string } | null>(
                ds,
                `(() => {
                    const dlg = document.getElementById("guest-import-dialog");
                    if (!dlg || !dlg.open) return null;
                    return {
                        open: dlg.open,
                        vocab: document.getElementById("guest-import-vocab-count")?.textContent?.trim() || "",
                        batches: document.getElementById("guest-import-batch-count")?.textContent?.trim() || "",
                        days: document.getElementById("guest-import-day-count")?.textContent?.trim() || ""
                    };
                })()`
            ),
        "Hộp thoại hỏi nhập dữ liệu Khách cho Tài khoản A"
    );
    assert.equal(importModalStats.vocab, "3");
    assert.equal(importModalStats.batches, "1");
    assert.equal(importModalStats.days, "2");
    console.log("  ✓ Máy tính (1280x800): Tài khoản A đăng nhập thấy hộp thoại nhập dữ liệu Khách (3 từ · 1 chặng · 2 ngày)");

    // Bấm "Để sau", kiểm tra A vẫn đang trống, rồi mở menu tài khoản nhập vào A
    await cdp.eval(ds, `document.getElementById("guest-import-skip-btn")?.click()`);
    const streakBeforeImport = await cdp.eval<string>(
        ds,
        `document.getElementById("header-streak-count")?.textContent?.trim() || ""`
    );
    assert.equal(streakBeforeImport, "0 ngày");
    assert.equal(await cdp.eval(ds, `document.getElementById("home-greeting").textContent`), "Chào Dang!");

    await cdp.eval(ds, `document.getElementById("auth-user-menu-btn")?.click()`);
    assert.equal(await cdp.eval(ds, `document.getElementById("account-dialog-name")?.textContent`), "Phuoc Dang");
    assert.equal(await cdp.eval(ds, `document.getElementById("auth-user-menu-btn")?.textContent?.trim()`), "Dang");
    assert.equal(await cdp.eval(ds, `document.querySelector("#auth-user-menu-btn img, #auth-user-menu-btn .lib-user-avatar") === null`), true);
    await cdp.eval(ds, `document.getElementById("account-open-guest-import-btn")?.click()`);
    await waitFor(
        () =>
            cdp!.eval<boolean>(
                ds,
                `Boolean(document.getElementById("guest-import-dialog")?.open)`
            ),
        "Mở lại hộp thoại nhập dữ liệu Khách từ menu tài khoản"
    );
    await cdp.eval(ds, `document.getElementById("guest-import-confirm-btn")?.click()`);

    const afterImportA = await waitFor(
        () =>
            cdp!.eval<{ streak: string; mistake: string; syncPill: string } | null>(
                ds,
                `(() => {
                    const st = document.getElementById("streak-best")?.textContent?.trim() || "";
                    const mistake = document.getElementById("mistake-banner-count")?.textContent?.trim() || "";
                    const syncPill = document.getElementById("auth-sync-pill")?.textContent?.replace(/\\s+/g, " ").trim() || "";
                    if (st !== "2 ngày" || mistake !== "1 từ (N3)" || (!syncPill.includes("Chờ đồng bộ") && !syncPill.includes("Đã đồng bộ"))) return null;
                    return { streak: st, mistake, syncPill };
                })()`
            ),
        "Dữ liệu Khách được gộp vào Tài khoản A"
    );
    assert.equal(afterImportA.streak, "2 ngày");
    assert.equal(afterImportA.mistake, "1 từ (N3)");
    assert.match(afterImportA.syncPill, /Chờ đồng bộ|Đã đồng bộ/);
    await waitFor(
        async () => {
            // Trạng thái của phiên trước có thể còn hiển thị khi IndexedDB đang ghi dữ liệu vừa nhập.
            if (!syncedEvents.includes("vocab_saved") || !syncedEvents.includes("batch_completed")) return false;
            if (syncedEvents.filter(type => type === "study_activity").length < 2) return false;
            return cdp!.eval<boolean>(ds, `document.getElementById("auth-sync-pill")?.textContent.includes("Đã đồng bộ")`);
        },
        "Gửi dữ liệu khách sau khi nhập vào tài khoản"
    );
    assert.ok(syncedEvents.includes("vocab_saved") && syncedEvents.includes("batch_completed"));
    assert.equal(syncedEvents.filter(type => type === "study_activity").length, 2);
    console.log(`  ✓ Tài khoản A gộp dữ liệu Khách thành công (streak ${afterImportA.streak}, sổ tay ${afterImportA.mistake}, ${afterImportA.syncPill})`);

    // Kiểm tra cùng một tab Tiến độ khi đổi tài khoản trên máy dùng chung.
    async function readProgress() {
        return cdp!.eval(ds, `(() => {
            document.getElementById("nav-btn-progress").click();
            const screen = document.getElementById("progress-screen");
            if (screen.classList.contains("hidden")) throw new Error("Không mở được Tiến độ");
            const weekly = screen.querySelectorAll(".progress-bars button").length;
            screen.querySelector('[data-days="30"]').click();
            const monthly = screen.querySelectorAll(".progress-bars button").length;
            screen.querySelector('[data-days="7"]').click();
            return {
                weekly,
                monthly,
                best: document.getElementById("progress-best").textContent,
                mistakes: document.getElementById("progress-wrong-count").textContent,
                saved: document.getElementById("progress-saved-count").textContent
            };
        })()`);
    }
    assert.deepEqual(await readProgress(), {
        weekly: 7, monthly: 30, best: "2 ngày", mistakes: "1 từ", saved: "1 từ"
    });
    await cdp.eval(ds, `document.getElementById("nav-btn-home").click()`);

    await cdp.eval(ds, `document.getElementById("nav-vocab").click()`);
    // A mở màn hình Quiz đang học rồi bấm Đăng xuất ngay từ header -> phải đóng màn hình Quiz về trang chủ Khách ngay lập tức!
    await cdp.eval(
        ds,
        `document.querySelector('[data-unit-action="quiz-batch"]')?.click()`
    );
    await waitFor(
        () => cdp!.eval<boolean>(ds, `!document.getElementById("quiz-screen")?.classList.contains("hidden")`),
        "Mở màn hình Quiz của A"
    );

    assert.equal(await cdp.eval(ds, `document.getElementById("desktop-sidebar").offsetWidth`), 0,
        "Ẩn thanh bên trong lúc làm bài");
    await cdp.eval(ds, `document.getElementById("auth-user-menu-btn")?.click()`);
    await cdp.eval(ds, `document.getElementById("account-signout-btn")?.click()`);

    await waitFor(
        () =>
            cdp!.eval<boolean>(
                ds,
                `Boolean(document.getElementById("header-login-btn")) && document.getElementById("quiz-screen")?.classList.contains("hidden") === true`
            ),
        "Đăng xuất đóng ngay phiên Quiz của A và trở về trang chủ Khách"
    );
    console.log("  ✓ Đăng xuất khi đang mở Quiz: đóng ngay phiên cũ của A và cập nhật màn hình về Khách");

    // Tài khoản B bấm nút "Đăng ký" trên CÙNG trình duyệt máy tính và đăng ký bằng Email + Mật khẩu!
    await cdp.eval(ds, `document.getElementById("header-register-btn")?.click()`);
    await cdp.eval(
        ds,
        `(() => {
            (document.getElementById("auth-input-name")).value = "Trần Thị B";
            (document.getElementById("auth-input-email")).value = "tranthib@example.com";
            (document.getElementById("auth-input-password")).value = "matkhau123";
            (document.getElementById("auth-input-confirm")).value = "matkhau123";
            document.getElementById("auth-credentials-form").requestSubmit();
        })()`
    );

    const stateB = await waitFor(
        () =>
            cdp!.eval<{
                userName: string;
                importDialogOpen: boolean;
                streak: string;
                mistake: string;
                hasResumeBtn: boolean;
            } | null>(
                ds,
                `(() => {
                    const name = document.querySelector("#auth-user-menu-btn .lib-user-name")?.textContent?.trim();
                    if (name !== "B" || document.querySelectorAll("#units-container details").length === 0) return null;
                    const dlg = document.getElementById("guest-import-dialog");
                    return {
                        userName: name,
                        importDialogOpen: Boolean(dlg?.open),
                        streak: document.getElementById("header-streak-count")?.textContent?.trim() || "",
                        mistake: document.getElementById("mistake-banner-count")?.textContent?.trim() || "",
                        hasResumeBtn: Boolean(document.querySelector('[data-resume-action="resume"]'))
                    };
                })()`
            ),
        "Tài khoản B đăng nhập trên cùng trình duyệt"
    );

    assert.equal(stateB.userName, "B");
    assert.equal(stateB.importDialogOpen, false);
    assert.equal(stateB.streak, "0 ngày");
    assert.equal(stateB.mistake, "0 từ (N3)");
    assert.equal(stateB.hasResumeBtn, false);
    assert.deepEqual(await readProgress(), {
        weekly: 7, monthly: 30, best: "0 ngày", mistakes: "0 từ", saved: "0 từ"
    });
    console.log("  ✓ Tài khoản B đăng nhập trên cùng trình duyệt: không hỏi nhập lại dữ liệu Khách, chỉ thấy tiến độ trống của riêng B");

    // Mở lại trang (F5 / reload) xác nhận phiên B được giữ nguyên
    await cdp.eval(ds, `location.reload()`);
    const reloadedB = await waitFor(
        () =>
            cdp!.eval<string | null>(
                ds,
                `document.querySelector("#auth-user-menu-btn .lib-user-name")?.textContent?.trim() || null`
            ),
        "Khôi phục phiên B sau khi mở lại trang"
    );
    assert.equal(reloadedB, "B");
    console.log("  ✓ Mở lại trang: phiên đăng nhập của Tài khoản B tự khôi phục chính xác");

    await waitFor(() => cdp!.eval(ds, `!document.getElementById("nav-btn-flashcard").disabled &&
        !!document.querySelector("#units-container .lesson-row")`), "Bộ thẻ đã tải");
    await cdp.eval(ds, `document.getElementById("nav-cards").click();
        document.getElementById("nav-btn-flashcard").click()`);

    async function cardState() {
        return cdp!.eval(ds, `(async () => {
            const card = document.getElementById("fc-card");
            await Promise.all(card.getAnimations({subtree:true}).map(a => a.finished));
            const face = card.querySelector('.fc-face[aria-hidden="false"]');
            const flat = [card, face.parentElement, face].every(el => getComputedStyle(el).transform === "none");
            const count = id => Number(document.getElementById(id).textContent.split(":").pop());
            return [face.id, flat, count("fc-tally-known"), count("fc-tally-again"),
                document.getElementById("fc-counter").textContent];
        })()`);
    }
    async function gesture(dx: number, touch = false, cancel = false, dy = 0) {
        const { x, y } = await cdp!.eval(ds, `(() => {
            const card = document.getElementById("fc-card");
            card.scrollIntoView({block:"center", behavior:"instant"});
            const r = card.getBoundingClientRect();
            return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
        })()`);
        if (touch) {
            await cdp!.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x, y}]}, ds);
            await cdp!.send("Input.dispatchTouchEvent", {type: "touchMove", touchPoints: [{x: x + dx, y: y + dy}]}, ds);
            await cdp!.send("Input.dispatchTouchEvent", {type: cancel ? "touchCancel" : "touchEnd", touchPoints: []}, ds);
        } else {
            await cdp!.send("Input.dispatchMouseEvent", {type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1}, ds);
            if (dx) await cdp!.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: x + dx, y, buttons: 1}, ds);
            await cdp!.send("Input.dispatchMouseEvent", {type: "mouseReleased", x: x + dx, y, button: "left", clickCount: 1}, ds);
        }
        return cardState();
    }
    const front = ["fc-face-front", true, 0, 0, "Thẻ 1 / 20"];
    assert.deepEqual(await cardState(), front);
    assert.deepEqual(await gesture(24), front, "Kéo ngắn không lật hoặc chấm");
    const back = ["fc-face-back", true, 0, 0, "Thẻ 1 / 20"];
    assert.deepEqual(await gesture(0), back);
    assert.deepEqual(await gesture(0), front);
    assert.deepEqual(await gesture(0), back);
    const second = ["fc-face-front", true, 1, 0, "Thẻ 2 / 20"];
    assert.deepEqual(await gesture(150), second, "Kéo phải từ mặt sau chỉ chấm một lần");
    await cdp.send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 2, mobile: true}, ds);
    await cdp.send("Emulation.setTouchEmulationEnabled", {enabled: true}, ds);
    assert.deepEqual(await gesture(-105, true, true), second, "Hủy vuốt giữ nguyên thẻ");
    const third = ["fc-face-front", true, 1, 1, "Thẻ 3 / 20"];
    assert.deepEqual(await gesture(-105, true), third);
    assert.deepEqual(await gesture(10, true, false, -115), third, "Cuộn dọc không chấm thẻ");
    // Let kinetic scrolling settle before the next touch lands on the card.
    let lastScroll = -1;
    await waitFor(async () => {
        const current = await cdp!.eval<number>(ds, "window.scrollY");
        const stable = current === lastScroll;
        lastScroll = current;
        return stable;
    }, "Cuộn dọc đã dừng");
    assert.deepEqual(await gesture(105, true), ["fc-face-front", true, 2, 1, "Thẻ 4 / 20"]);
    console.log("  ✓ Hai mặt thẻ đứng yên không bị biến đổi, kéo chuột phải đã thuộc, vuốt trái cần ôn");

    console.log("\nHoàn tất kiểm thử E2E Trình duyệt (Điện thoại + Máy tính) Giai đoạn 2!");
} finally {
    cdp?.close();
    chrome.kill();
    previewServer.httpServer.close();
    authServer.close();
    try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
    // Build lại bản dist sạch không gắn biến môi trường mock test
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    await build({ root, logLevel: "error" });
}
