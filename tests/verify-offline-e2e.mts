/**
 * Kiểm thử E2E trên trình duyệt Chrome thật (CDP) cho Điều kiện hoàn tất Giai đoạn 1:
 *  1. Chạy bản production dưới đúng đường dẫn Pages `/Vocabulary-mimikra-oberuN3/`.
 *  2. Nạp dữ liệu thử của bản cũ (fixture Giai đoạn 0) trên cùng địa chỉ -> kiểm tra từ đã lưu,
 *     chuỗi ngày học, sổ tay từ sai và quiz đang làm dở (câu 3/5).
 *  3. Đợi Service Worker tải trước toàn bộ học liệu -> TẮT HẲN máy chủ HTTP (mất mạng thật 100%),
 *     ĐÓNG tab cũ -> MỞ tab mới vào lại đường link -> chuyển bài N5 / N4 / N3 -> làm tiếp quiz
 *     đến hết câu 5/5 và xem màn hình tổng kết kết quả khi offline.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { preview } from "vite";
import { getProductionBasePath } from "../src/base-path.ts";

const root = process.cwd();
const PORT = 4179;
const BASE_PATH = getProductionBasePath();
const APP_URL = `http://127.0.0.1:${PORT}${BASE_PATH}`;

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
    throw new Error("Không tìm thấy Chrome hoặc Edge để chạy kiểm thử E2E.");
}

class CdpConnection {
    private ws: WebSocket;
    private nextId = 1;
    private pending = new Map<
        number,
        { resolve: (v: any) => void; reject: (e: Error) => void }
    >();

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
            ws.addEventListener("error", (e) => reject(new Error(`WS error: ${String(e)}`)), {
                once: true
            });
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
            {
                expression,
                awaitPromise: true,
                returnByValue: true
            },
            sessionId
        );
        if (res.exceptionDetails) {
            throw new Error(
                `JS Eval Error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ""}`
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
        const val = await fn();
        if (val) return val;
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timeout waiting for: ${label}`);
}

const previewServer = await preview({
    root,
    preview: { host: "127.0.0.1", port: PORT, strictPort: true }
});

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mimi-phase1-e2e-"));
const browserBin = findBrowserBinary();
const chrome = spawn(
    browserBin,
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
let serverClosed = false;

try {
    await waitFor(async () => (wsEndpoint ? wsEndpoint : null), "Chrome DevTools endpoint", 10000);
    cdp = await CdpConnection.connect(wsEndpoint);

    // 1. Tạo tab đầu tiên & mở đường dẫn Pages
    const { targetId: tab1 } = await cdp.send("Target.createTarget", { url: APP_URL });
    const { sessionId: s1 } = await cdp.send("Target.attachToTarget", {
        targetId: tab1,
        flatten: true
    });
    await cdp.send("Page.enable", {}, s1);
    await cdp.send("Runtime.enable", {}, s1);

    await waitFor(
        () =>
            cdp!.eval<boolean>(
                s1,
                `document.querySelectorAll("#units-container details").length > 0`
            ),
        "Trang chủ tải lần đầu"
    );

    // 2. Bơm bộ dữ liệu bản cũ (Giai đoạn 0) vào cùng origin rồi tải lại
    const fixtureRaw = fs.readFileSync(
        path.join(root, "tests/fixtures/phase0-legacy-storage.json"),
        "utf8"
    );
    await cdp.eval(
        s1,
        `(() => {
            localStorage.clear();
            const data = ${fixtureRaw};
            for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
            location.reload();
        })()`
    );

    await waitFor(
        () =>
            cdp!.eval<boolean>(
                s1,
                `Boolean(document.querySelector('[data-resume-action="resume"]'))`
            ),
        "Hiển thị thẻ Học tiếp quiz đang làm sau nâng cấp"
    );

    const upgradeState = await cdp.eval<{
        mimiGlobals: string[];
        bestStreakText: string;
        savedCountText: string;
        mistakeText: string;
        continueText: string;
        savedDialogWord: string;
    }>(
        s1,
        `(() => {
            const mimiGlobals = Object.keys(window).filter((k) => k.startsWith("Mimi"));
            document.getElementById("saved-vocab-open")?.click();
            const savedDialogWord = document.getElementById("saved-vocab-list")?.textContent?.trim() || "";
            document.getElementById("saved-vocab-dialog")?.close?.();
            return {
                mimiGlobals,
                bestStreakText: document.getElementById("streak-best")?.textContent?.trim() || "",
                savedCountText: document.getElementById("saved-vocab-count")?.textContent?.trim() || "",
                mistakeText: document.getElementById("mistake-banner-count")?.textContent?.trim() || "",
                continueText: document.getElementById("continue-learning-card")?.textContent?.replace(/\\s+/g, " ").trim() || "",
                savedDialogWord
            };
        })()`
    );

    assert.deepEqual(upgradeState.mimiGlobals, []);
    assert.equal(upgradeState.bestStreakText, "2 ngày");
    assert.match(upgradeState.savedCountText, /1/);
    assert.match(upgradeState.savedDialogWord, /男性/);
    assert.equal(upgradeState.mistakeText, "1 từ (N3)");
    assert.match(upgradeState.continueText, /3\/5/);
    console.log("  ✓ Nâng cấp trên cùng địa chỉ: giữ nguyên 1 từ đã lưu (男性), kỷ lục chuỗi 2 ngày, 1 từ sai và quiz đang làm (câu 3/5)");

    // 3. Đợi Service Worker active và cache xong toàn bộ học liệu N5/N4/N3
    const cacheInfo = await waitFor(
        () =>
            cdp!.eval<{ cacheName: string; count: number } | null>(
                s1,
                `(async () => {
                    if (!navigator.serviceWorker) return null;
                    await navigator.serviceWorker.ready;
                    const keys = await caches.keys();
                    const buildKey = keys.find((k) => k.startsWith("mimi-jlpt-build-"));
                    if (!buildKey) return null;
                    const cache = await caches.open(buildKey);
                    const reqs = await cache.keys();
                    // 64 unit JSON + manifest + 3 grammar + shell assets >= 72 entries
                    if (reqs.length < 72) return null;
                    return { cacheName: buildKey, count: reqs.length };
                })()`
            ),
        "Service Worker pre-cache toàn bộ học liệu",
        20000
    );
    console.log(`  ✓ Service Worker (${cacheInfo.cacheName}) đã cache ${cacheInfo.count} tài nguyên học tập`);

    // 4. TẮT HẲN máy chủ HTTP + đóng tab 1 + mở tab 2 mới hoàn toàn khi mất mạng!
    await new Promise<void>((resolve, reject) =>
        previewServer.httpServer.close((err) => (err ? reject(err) : resolve()))
    );
    serverClosed = true;
    await cdp.send("Target.closeTarget", { targetId: tab1 });

    const { targetId: tab2 } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: s2 } = await cdp.send("Target.attachToTarget", {
        targetId: tab2,
        flatten: true
    });
    await cdp.send("Page.enable", {}, s2);
    await cdp.send("Network.enable", {}, s2);
    await cdp.send("Runtime.enable", {}, s2);
    await cdp.send(
        "Network.emulateNetworkConditions",
        {
            offline: true,
            latency: 0,
            downloadThroughput: 0,
            uploadThroughput: 0
        },
        s2
    );

    await cdp.send("Page.navigate", { url: APP_URL }, s2);
    try {
        await waitFor(
            () =>
                cdp!.eval<boolean>(
                    s2,
                    `document.querySelectorAll("#units-container details").length > 0 && Boolean(document.querySelector('[data-resume-action="resume"]'))`
                ),
            "Mở lại đường link trong tab mới khi offline",
            8000
        );
    } catch (err) {
        const diag = await cdp.eval(
            s2,
            `({
                href: location.href,
                title: document.title,
                readyState: document.readyState,
                swController: Boolean(navigator.serviceWorker?.controller),
                unitsHtml: document.getElementById("units-container")?.innerHTML?.slice(0, 300),
                bodyText: document.body?.innerText?.slice(0, 400)
            })`
        );
        console.error("OFFLINE DIAG:", diag);
        throw err;
    }

    const offlineShell = await cdp.eval<{ bodyDisplay: string; coverLoaded: boolean; bambooLoaded: boolean }>(
        s2,
        `(async () => {
            async function loaded(selector, pseudo = null) {
                const style = getComputedStyle(document.querySelector(selector), pseudo);
                const source = style.backgroundImage.match(/url\\("([^"]+)"\\)/)?.[1];
                if (!source) return false;
                const img = new Image();
                img.src = source;
                await img.decode();
                return img.complete && img.naturalWidth > 0;
            }
            return {
                bodyDisplay: getComputedStyle(document.body).display,
                coverLoaded: await loaded(".lib-cover", matchMedia("(max-width: 520px)").matches ? "::before" : null),
                bambooLoaded: await loaded("#daily-word", "::before")
            };
        })()`
    );
    assert.equal(offlineShell.bodyDisplay, "flex");
    assert.equal(offlineShell.coverLoaded, true);
    assert.equal(offlineShell.bambooLoaded, true);
    console.log("  ✓ Đóng tab & mở lại đường link khi offline: giao diện Tailwind + ảnh bìa hiển thị đầy đủ");

    assert.equal(await cdp.eval(s2, `document.querySelector("#word-text")?.textContent.length > 0 &&
        !document.getElementById("library-screen").offsetWidth`), true, "Trang chủ ngoại tuyến có từ của ngày và ẩn thư viện");
    await cdp.eval(s2, `document.getElementById("nav-vocab").click()`);

    // 5. Chuyển cấp độ N5 -> N4 -> N3 khi offline
    for (const [lvl, expectedHeading, expectedSub] of [
        ["n5", "Bài học N5", "25 bài học · 760 từ"],
        ["n4", "Bài học N4", "25 bài học · 600 từ"],
        ["n3", "Bài học N3", "14 unit · 880 từ"]
    ] as const) {
        await cdp.eval(
            s2,
            `document.querySelector('#level-switcher [data-level="${lvl}"]')?.click()`
        );
        const count = await waitFor(
            () =>
                cdp!.eval<string | null>(
                    s2,
                    `(() => {
                        const h = document.getElementById("catalog-heading")?.textContent?.trim();
                        const c = document.getElementById("catalog-count")?.textContent?.trim();
                        return h === ${JSON.stringify(expectedHeading)} && c === ${JSON.stringify(expectedSub)} ? c : null;
                    })()`
                ),
            `Chuyển cấp ${lvl.toUpperCase()} offline`
        );
        console.log(`  ✓ Chọn ${lvl.toUpperCase()} offline: ${expectedHeading} (${count})`);
    }

    // Các công cụ của chặng vẫn truy cập được ngoại tuyến sau khi thu gọn.
    const compact = await cdp.eval(s2, `(() => {
        const row = document.querySelector("#units-container .lesson-row.is-current");
        if (!row) return null;
        const options = row.querySelector(".lesson-more");
        const collapsed = !options.open;
        options.querySelector("summary").click();
        const actions = Array.from(options.querySelectorAll("button"))
            .filter(button => button.getClientRects().length)
            .map(button => button.dataset.unitAction);
        options.querySelector('[data-unit-action="mode"]').click();
        const dialog = document.getElementById("mode-dialog");
        const modeOpen = dialog.open;
        dialog.close();
        return { collapsed, actions, modeOpen, closed: !options.open, resume: row.querySelector(".lesson-start").dataset.unitAction };
    })()`);
    assert.deepEqual(compact, {
        collapsed: true, actions: ["preview", "flashcard-batch", "mode", "quiz-batch"],
        modeOpen: true, closed: true, resume: "resume"
    });
    console.log("  ✓ Học tiếp và các tùy chọn của chặng đang học hoạt động ngoại tuyến");

    await cdp.eval(s2, `document.getElementById("nav-btn-home").click()`);
    // 6. Tiếp tục quiz đang dở (câu 3/5 -> 5/5) khi offline và xem kết quả tổng kết
    await cdp.eval(s2, `document.querySelector('[data-resume-action="resume"]')?.click()`);
    await waitFor(
        () =>
            cdp!.eval<boolean>(
                s2,
                `!document.getElementById("quiz-screen")?.classList.contains("hidden") && document.getElementById("question-counter")?.textContent?.trim() === "3/5"`
            ),
        "Mở tiếp câu 3/5 của quiz đang làm dở"
    );

    for (const expectedQ of ["3/5", "4/5", "5/5"]) {
        const qCounter = await cdp.eval<string>(
            s2,
            `document.getElementById("question-counter")?.textContent?.trim() || ""`
        );
        assert.equal(qCounter, expectedQ);
        await cdp.eval(s2, `document.querySelector('[data-quiz-option="0"]')?.click()`);
        await waitFor(
            () =>
                cdp!.eval<boolean>(
                    s2,
                    `!document.getElementById("explanation-card")?.classList.contains("hidden")`
                ),
            `Giải thích câu ${expectedQ}`
        );
        await cdp.eval(s2, `document.getElementById("next-btn")?.click()`);
    }

    const summary = await waitFor(
        () =>
            cdp!.eval<{ total: string; correct: string; wrong: string; accuracy: string } | null>(
                s2,
                `(() => {
                    const el = document.getElementById("summary-screen");
                    if (!el || el.classList.contains("hidden")) return null;
                    return {
                        total: document.getElementById("sum-total")?.textContent?.trim() || "",
                        correct: document.getElementById("sum-correct")?.textContent?.trim() || "",
                        wrong: document.getElementById("sum-wrong")?.textContent?.trim() || "",
                        accuracy: document.getElementById("sum-accuracy")?.textContent?.trim() || ""
                    };
                })()`
            ),
        "Màn hình tổng kết quiz offline"
    );

    assert.equal(summary.total, "5");
    assert.equal(summary.correct, "4");
    assert.equal(summary.wrong, "1");
    assert.match(summary.accuracy, /80%/);
    console.log(
        `  ✓ Hoàn thành quiz khi offline: Tổng ${summary.total} câu · Đúng ${summary.correct} · Sai ${summary.wrong} (${summary.accuracy})`
    );
    // A single due card in this isolated Chrome profile, with the HTTP server still stopped.
    const key = "mimi_fsrs:n3:1";
    const activityCount = () => cdp!.eval<number>(s2, `
        Object.values(JSON.parse(localStorage.getItem("mimi_daily_study_log") || "{}"))
            .reduce((total, value) => total + value, 0)
    `);
    const initialActivity = await activityCount();
    await cdp.eval(s2, `
        localStorage.setItem("mimi_review_schedule", JSON.stringify({
            1: { due: Date.now(), stage: 1 },
            2: { due: Date.now() + 86400000, stage: 2 }
        }));
        document.getElementById("nav-cards").focus();
        document.getElementById("nav-cards").click();
    `);
    assert.equal(await cdp.eval(s2, 'document.getElementById("due-flashcard").textContent'), "Ôn tập đến hạn (1)");
    await cdp.eval(s2, 'document.getElementById("due-flashcard").click()');
    assert.equal(await cdp.eval(s2, 'document.querySelector("[data-fc-rating]").getClientRects().length'), 0);
    assert.equal(await cdp.eval(s2, "document.activeElement.id"), "fc-card");
    await cdp.eval(s2, 'document.dispatchEvent(new KeyboardEvent("keydown", { key: " " }))');
    assert.equal(await cdp.eval(s2, 'localStorage.getItem("mimi_fsrs:n3:1")'), null);
    assert.equal(await cdp.eval(s2, `Array.from(document.querySelectorAll("[data-fc-delay]"))
        .filter(el => el.getClientRects().length && el.textContent.trim()).length`), 4);
    await cdp.eval(s2, `
        const button = document.querySelector('[data-fc-rating="3"]');
        button.click();
        button.click();
    `);
    await waitFor(() => cdp!.eval(s2, '!document.getElementById("fc-complete-wrap").classList.contains("hidden")'), "Hoàn thành ôn đến hạn");
    const entry = await cdp.eval<string>(s2, `localStorage.getItem("${key}")`);
    assert.equal(JSON.parse(entry).reviews.length, 1);
    assert.equal(await activityCount(), initialActivity + 1, "Chấm FSRS ghi nhận một lượt học");
    await cdp.eval(s2, 'document.getElementById("fc-undo-btn").click()');
    await waitFor(() => cdp!.eval(s2, `localStorage.getItem("${key}") === null`), "Hoàn tác thẻ cuối");
    await cdp.eval(s2, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "4" }))`);
    const saved = await waitFor(() => cdp!.eval<string>(s2, `localStorage.getItem("${key}")`), "Chấm lại bằng phím 4");
    assert.equal(JSON.parse(saved).reviews[0].rating, 4);
    assert.equal(await activityCount(), initialActivity + 1, "Hoàn tác rồi chấm lại không tính trùng");
    const { targetId: tab3 } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: s3 } = await cdp.send("Target.attachToTarget", { targetId: tab3, flatten: true });
    await cdp.send("Page.navigate", { url: APP_URL }, s3);
    await waitFor(() => cdp!.eval(s3, '!!document.querySelector("#units-container .lesson-row")'), "Mở lại Flashcard offline");
    assert.equal(await cdp.eval(s3, `localStorage.getItem("${key}")`), saved);
    await cdp.eval(s3, 'document.getElementById("nav-cards").click()');
    assert.equal(await cdp.eval(s3, 'document.getElementById("due-flashcard").textContent'), "Ôn tập đến hạn (0)");
    console.log("  ✓ FSRS offline: lọc hạn, lật, chấm một lần, hoàn tác, phím tắt và mở lại");
    await cdp.eval(s3, `
        document.getElementById("cards-dialog").close();
        localStorage.setItem("mimi_n3_wrong_vocab_ids", "[3,4]");
        localStorage.setItem("mimi_n3_mastered_ids", "[4]");
        document.getElementById("mistake-banner-view-btn").click();
        document.getElementById("mistake-page-flashcard-btn").click();
    `);
    const wrongIds = () => cdp!.eval<number[]>(s3, 'JSON.parse(localStorage.getItem("mimi_n3_wrong_vocab_ids"))');
    const masteredIds = () => cdp!.eval<number[]>(s3, 'JSON.parse(localStorage.getItem("mimi_n3_mastered_ids"))');
    const rate = (grade: number) => cdp!.eval(s3, `document.querySelector('[data-fc-rating="${grade}"]').click()`);
    const waitForNext = () => waitFor(() => cdp!.eval(s3, 'document.getElementById("fc-counter").textContent === "Thẻ 2 / 2"'), "Chuyển thẻ từ sai");
    await cdp.eval(s3, 'document.getElementById("fc-card").click()');
    await rate(3);
    await waitForNext();
    assert.deepEqual(await wrongIds(), [4], "Nhớ bỏ từ khỏi sổ tay từ sai");
    assert.deepEqual(await masteredIds(), [4, 3], "Từ gỡ khỏi sổ vẫn được tính là đã học");
    await cdp.eval(s3, 'document.getElementById("fc-undo-btn").focus()');
    assert.equal(await cdp.eval(s3, "document.activeElement.id"), "fc-undo-btn");
    const space = { key: " ", code: "Space", windowsVirtualKeyCode: 32 };
    await cdp.send("Input.dispatchKeyEvent", { ...space, type: "keyDown" }, s3);
    assert.equal(await cdp.eval(s3, 'document.getElementById("fc-card").classList.contains("is-flipped")'),
        false, "Space trên nút hoàn tác không lật thẻ kế tiếp");
    await cdp.send("Input.dispatchKeyEvent", { ...space, type: "keyUp" }, s3);
    await waitFor(() => cdp!.eval(s3, 'document.getElementById("fc-counter").textContent === "Thẻ 1 / 2"'), "Hoàn tác từ sai");
    assert.deepEqual((await wrongIds()).sort(), [3, 4]);
    assert.deepEqual(await masteredIds(), [4], "Hoàn tác giữ nguyên trạng thái đã thuộc trước đó");
    assert.equal(await cdp.eval(s3, 'localStorage.getItem("mimi_fsrs:n3:3")'), null);
    await rate(4);
    await waitForNext();
    assert.deepEqual(await wrongIds(), [4], "Dễ bỏ từ khỏi sổ tay từ sai");
    assert.deepEqual(await masteredIds(), [4, 3]);
    await cdp.eval(s3, 'document.getElementById("fc-card").click()');
    await rate(1);
    await waitFor(() => cdp!.eval(s3, '!!document.querySelector("[data-fc-retry-again]")'), "Luyện lại thẻ Quên");
    const retryKey = "mimi_fsrs:n3:4";
    const beforeRetry = await cdp.eval<string>(s3, `localStorage.getItem("${retryKey}")`);
    assert.equal(JSON.parse(beforeRetry).reviews.length, 1);
    await cdp.eval(s3, `
        document.querySelector("[data-fc-retry-again]").click();
        document.getElementById("fc-card").click();
    `);
    assert.equal(await cdp.eval(s3, 'document.querySelectorAll("[data-fc-rating]:enabled").length'), 0);
    assert.equal(await cdp.eval(s3, 'document.querySelector("[data-fc-action=mark-known]")?.getClientRects().length > 0'),
        true, "Có thể luyện tự do bằng nút khi thẻ chưa đến hạn");
    await cdp.eval(s3, 'document.querySelector("[data-fc-action=mark-known]").click()');
    assert.deepEqual(await wrongIds(), []);
    assert.equal(await cdp.eval(s3, `localStorage.getItem("${retryKey}")`), beforeRetry);
    console.log("  ✓ Hoạt động học, từ sai, Space trên nút hoàn tác, luyện lại giữ lịch FSRS");

    // The word has a future legacy review and has never been rated with FSRS.
    const futureLegacy = { 2: { due: Date.now() + 86400000, stage: 2 } };
    await cdp.eval(s3, `
        localStorage.setItem("mimi_review_schedule", ${JSON.stringify(JSON.stringify(futureLegacy))});
        localStorage.setItem("mimi_n3_wrong_vocab_ids", "[2]");
        document.getElementById("mistake-banner-view-btn").click();
        document.getElementById("mistake-page-flashcard-btn").click();
        document.getElementById("fc-card").click();
        document.querySelector("[data-fc-action=mark-again]").click();
    `);
    assert.deepEqual(await cdp.eval(s3, 'JSON.parse(localStorage.getItem("mimi_review_schedule"))'), futureLegacy,
        "Luyện tự do không dời lịch ôn cũ về hôm nay");
    assert.equal(await cdp.eval(s3, 'localStorage.getItem("mimi_fsrs:n3:2")'), null);
    await cdp.eval(s3, 'document.getElementById("nav-cards").click()');
    assert.equal(await cdp.eval(s3, 'document.getElementById("due-flashcard").textContent'), "Ôn tập đến hạn (0)");
    console.log("\nHoàn tất kiểm thử E2E Offline & Upgrade Giai đoạn 1!");
} finally {
    cdp?.close();
    chrome.kill();
    if (!serverClosed) {
        previewServer.httpServer.close();
    }
    try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
}
