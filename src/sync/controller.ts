import { getSupabaseClient } from "../auth/supabase-client";
import { getAuthSnapshot, setSyncStatus, subscribeAuthState } from "../auth/auth-manager";
import type { SyncStatusSnapshot } from "../types";
import { countUserOutboxEvents, subscribeOutboxChanges } from "./outbox";
import { exchangeProgress, revisionKey } from "./progress";

export type SyncErrorCategory = NonNullable<SyncStatusSnapshot["errorCategory"]>;

export interface ClassifiedSyncError {
    category: SyncErrorCategory;
    statusKind: "offline" | "reauth" | "error";
    retryable: boolean;
    message: string;
}

export const MAX_AUTO_SYNC_RETRIES = 5;
export const BASE_RETRY_DELAY_MS = 2000;
export const MAX_RETRY_DELAY_MS = 60000;

export function computeBackoffDelayMs(attempt: number): number {
    const safeAttempt = Math.max(1, Math.floor(attempt));
    return Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** (safeAttempt - 1));
}

export function classifySyncError(error: unknown, isOnline = true): ClassifiedSyncError {
    const err = (error && typeof error === "object" ? error : {}) as {
        code?: string;
        status?: number;
        statusCode?: number;
        name?: string;
        message?: string;
        details?: string;
    };
    const code = String(err.code || "").trim().toUpperCase();
    const status = Number(err.status ?? err.statusCode ?? 0);
    const msg = String(err.message || (typeof error === "string" ? error : "")).trim();
    const low = msg.toLowerCase();

    if (!isOnline || low === "offline") {
        return {
            category: "offline",
            statusKind: "offline",
            retryable: false,
            message: "Đang ngoại tuyến. Tiến độ đã lưu trên máy và sẽ tự đồng bộ khi có mạng."
        };
    }

    if (low === "configuration" || code === "PGRST202") {
        return {
            category: "config",
            statusKind: "error",
            retryable: false,
            message:
                code === "PGRST202"
                    ? "Supabase chưa có hàm sync_progress. Cần áp dụng bản cập nhật cơ sở dữ liệu."
                    : "Chưa cấu hình kết nối Supabase cho đồng bộ."
        };
    }

    if (
        status === 401 ||
        status === 403 ||
        code === "PGRST301" ||
        code === "PGRST302" ||
        code === "PGRST303" ||
        code === "42501" ||
        /jwt|token.*expired|invalid.*token|not authenticated|unauthorized|session.*expired|account changed|unexpected event owner/.test(
            low
        )
    ) {
        return {
            category: "auth",
            statusKind: "reauth",
            retryable: false,
            message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục đồng bộ."
        };
    }

    if (
        status === 400 ||
        status === 422 ||
        code === "22P02" ||
        code === "22003" ||
        code === "22007" ||
        code === "22008" ||
        code === "23514" ||
        code === "P0001" ||
        /invalid sync request|inconsistent study date|future study date|invalid review|unknown study event|invalid study activity|invalid timezone/.test(
            low
        )
    ) {
        return {
            category: "validation",
            statusKind: "error",
            retryable: false,
            message:
                "Có thay đổi không hợp lệ với máy chủ nên tạm dừng gửi lại tự động. Tiến độ trên máy vẫn được giữ nguyên."
        };
    }

    return {
        category: "network",
        statusKind: "error",
        retryable: true,
        message: "Chưa thể kết nối máy chủ đồng bộ. Hệ thống sẽ tự thử lại."
    };
}

let activeId: string | null = null;
let timer: number | undefined;
let running = false;
let requested = false;
let autoRetryAttempt = 0;
let autoRetryPausedReason: SyncErrorCategory | null = null;
let refreshProgress: (() => void) | null = null;
let syncChannel: BroadcastChannel | null = null;

function isNavigatorOnline(): boolean {
    return typeof navigator === "undefined" || navigator.onLine !== false;
}

function schedule(delay: number): void {
    if (!activeId) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
        void syncNow(false);
    }, delay);
}

function notifyOtherTabsSynced(userId: string): void {
    try {
        syncChannel?.postMessage({ type: "synced", userId });
    } catch {
        // BroadcastChannel optional
    }
}

export async function syncNow(manual = true): Promise<void> {
    const uid = activeId;
    if (!uid) return;
    if (manual) {
        autoRetryAttempt = 0;
        autoRetryPausedReason = null;
    } else if (autoRetryPausedReason === "auth" || autoRetryPausedReason === "validation") {
        return;
    }

    if (running) {
        requested = true;
        return;
    }
    window.clearTimeout(timer);
    running = true;

    try {
        if (!isNavigatorOnline()) {
            const pendingCount = await countUserOutboxEvents(uid);
            if (uid !== activeId) return;
            setSyncStatus(
                uid,
                "offline",
                "Đang ngoại tuyến. Tiến độ đã lưu trên máy và sẽ tự đồng bộ khi có mạng.",
                pendingCount,
                "offline"
            );
            return;
        }

        const client = getSupabaseClient();
        if (!client) throw new Error("configuration");

        const currentSnap = getAuthSnapshot().syncStatus;
        if (manual || currentSnap.kind !== "synced") {
            setSyncStatus(uid, "syncing", undefined, currentSnap.pendingCount);
        }

        const exchange = () =>
            exchangeProgress(uid, async (owner, events, since) => {
                const { data, error } = await client
                    .rpc("sync_progress", {
                        p_user_id: owner,
                        p_events: events,
                        p_since: since
                    })
                    .abortSignal(AbortSignal.timeout(20000));
                if (error) throw error;
                return data;
            });

        // Tabs share IndexedDB and the revision cursor. Only one tab may advance it at a time.
        const changed = navigator.locks
            ? await navigator.locks.request(revisionKey(uid), exchange)
            : await exchange();
        if (uid !== activeId) return;

        const remaining = await countUserOutboxEvents(uid);
        if (uid !== activeId) return;

        autoRetryAttempt = 0;
        autoRetryPausedReason = null;

        if (changed) {
            refreshProgress?.();
            notifyOtherTabsSynced(uid);
        }

        if (remaining > 0) {
            setSyncStatus(uid, "pending", undefined, remaining);
            schedule(750);
        } else {
            setSyncStatus(uid, "synced", undefined, 0);
        }
    } catch (error) {
        if (uid !== activeId) return;
        const pendingCount = await countUserOutboxEvents(uid);
        if (uid !== activeId) return;

        const classified = classifySyncError(error, isNavigatorOnline());
        if (classified.retryable) {
            autoRetryAttempt += 1;
            if (autoRetryAttempt <= MAX_AUTO_SYNC_RETRIES) {
                const delay = computeBackoffDelayMs(autoRetryAttempt);
                setSyncStatus(
                    uid,
                    "error",
                    `${classified.message} (Lần thử ${autoRetryAttempt}/${MAX_AUTO_SYNC_RETRIES})`,
                    pendingCount,
                    classified.category
                );
                schedule(delay);
            } else {
                autoRetryPausedReason = "network";
                setSyncStatus(
                    uid,
                    "error",
                    "Không thể đồng bộ sau nhiều lần thử. Bấm Thử lại khi mạng ổn định.",
                    pendingCount,
                    "network"
                );
            }
        } else {
            autoRetryPausedReason = classified.category;
            setSyncStatus(
                uid,
                classified.statusKind,
                classified.message,
                pendingCount,
                classified.category
            );
        }
    } finally {
        running = false;
        if (requested) {
            requested = false;
            if (!autoRetryPausedReason) {
                schedule(0);
            }
        }
    }
}

export function initProgressSync(onChanged: () => void): void {
    refreshProgress = onChanged;

    if (typeof BroadcastChannel !== "undefined" && !syncChannel) {
        try {
            syncChannel = new BroadcastChannel("mimi_sync_channel");
            syncChannel.addEventListener("message", (event) => {
                const data = event.data as { type?: string; userId?: string } | null;
                if (data?.type === "synced" && data.userId && data.userId === activeId) {
                    refreshProgress?.();
                    void countUserOutboxEvents(activeId).then((remaining) => {
                        if (activeId === data.userId && remaining === 0) {
                            setSyncStatus(activeId, "synced", undefined, 0);
                        }
                    });
                }
            });
        } catch {
            syncChannel = null;
        }
    }

    subscribeAuthState((snap) => {
        const next = snap.user?.id ?? null;
        if (activeId === next) return;
        activeId = next;
        autoRetryAttempt = 0;
        autoRetryPausedReason = null;
        window.clearTimeout(timer);
        if (activeId) {
            if (!isNavigatorOnline()) {
                const uid = activeId;
                void countUserOutboxEvents(uid).then((count) => {
                    if (activeId === uid) {
                        setSyncStatus(
                            uid,
                            "offline",
                            "Đang ngoại tuyến. Tiến độ đã lưu trên máy và sẽ tự đồng bộ khi có mạng.",
                            count,
                            "offline"
                        );
                    }
                });
            } else {
                schedule(0);
            }
        }
    });

    subscribeOutboxChanges((uid, count) => {
        if (uid !== activeId || !count) return;
        if (!isNavigatorOnline()) {
            setSyncStatus(
                uid,
                "offline",
                "Đang ngoại tuyến. Tiến độ đã lưu trên máy và sẽ tự đồng bộ khi có mạng.",
                count,
                "offline"
            );
            return;
        }
        if (autoRetryPausedReason === "auth") {
            setSyncStatus(
                uid,
                "reauth",
                "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để đồng bộ các thay đổi mới.",
                count,
                "auth"
            );
            return;
        }
        if (autoRetryPausedReason === "network") {
            autoRetryAttempt = 0;
            autoRetryPausedReason = null;
        }
        setSyncStatus(uid, "pending", undefined, count);
        if (autoRetryPausedReason !== "validation") {
            schedule(750);
        }
    });

    window.addEventListener("offline", () => {
        if (!activeId) return;
        const uid = activeId;
        window.clearTimeout(timer);
        void countUserOutboxEvents(uid).then((count) => {
            if (activeId === uid) {
                setSyncStatus(
                    uid,
                    "offline",
                    "Đang ngoại tuyến. Tiến độ đã lưu trên máy và sẽ tự đồng bộ khi có mạng.",
                    count,
                    "offline"
                );
            }
        });
    });

    window.addEventListener("online", () => {
        if (!activeId) return;
        if (autoRetryPausedReason === "offline" || autoRetryPausedReason === "network") {
            autoRetryAttempt = 0;
            autoRetryPausedReason = null;
        }
        if (autoRetryPausedReason !== "auth" && autoRetryPausedReason !== "validation") {
            schedule(0);
        }
    });

    window.addEventListener("focus", () => {
        if (activeId && isNavigatorOnline() && !autoRetryPausedReason) {
            schedule(150);
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && activeId && isNavigatorOnline() && !autoRetryPausedReason) {
            schedule(0);
        }
    });

    window.addEventListener("storage", (event) => {
        if (activeId && event.key === revisionKey(activeId)) {
            refreshProgress?.();
        }
    });

    window.setInterval(() => {
        if (
            activeId &&
            !document.hidden &&
            isNavigatorOnline() &&
            !running &&
            !autoRetryPausedReason
        ) {
            void syncNow(false);
        }
    }, 30000);
}
