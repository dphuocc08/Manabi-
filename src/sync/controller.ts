import { getSupabaseClient } from "../auth/supabase-client";
import { getAuthSnapshot, setSyncStatus, subscribeAuthState } from "../auth/auth-manager";
import { subscribeOutboxChanges } from "./outbox";
import { exchangeProgress, revisionKey } from "./progress";

let activeId: string | null = null;
let timer: number | undefined;
let running = false;
let requested = false;
let refreshProgress: () => void;

function schedule(delay: number): void {
    if (!activeId) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(syncNow, delay);
}

export async function syncNow(manual = true): Promise<void> {
    const uid = activeId;
    if (!uid) return;
    if (running) {
        requested = true;
        return;
    }
    window.clearTimeout(timer);
    running = true;
    try {
        if (!navigator.onLine) throw new Error("offline");
        const client = getSupabaseClient();
        if (!client) throw new Error("configuration");
        if (manual || getAuthSnapshot().syncStatus.kind !== "synced") setSyncStatus(uid, "syncing");
        const exchange = () => exchangeProgress(uid, async (owner, events, since) => {
            const { data, error } = await client.rpc("sync_progress", {
                p_user_id: owner,
                p_events: events,
                p_since: since
            }).abortSignal(AbortSignal.timeout(20000));
            if (error) throw error;
            return data;
        });

        // Tabs share IndexedDB and the revision cursor. Only one may advance it at a time.
        const changed = navigator.locks
            ? await navigator.locks.request(revisionKey(uid), exchange)
            : await exchange();
        if (uid !== activeId) return;
        if (changed) refreshProgress();
        setSyncStatus(uid, "synced");
    } catch (error) {
        if (uid !== activeId) return;
        let message = "Chưa thể đồng bộ. Máy sẽ tự thử lại.";
        if (!navigator.onLine) message = "Đang ngoại tuyến. Máy sẽ đồng bộ khi có mạng.";
        if ((error as { code?: string })?.code === "PGRST202") {
            message = "Supabase chưa có hàm sync_progress. Cần cài bản cập nhật cơ sở dữ liệu.";
        }
        setSyncStatus(uid, "error", message);
    } finally {
        running = false;
        if (requested) {
            requested = false;
            schedule(0);
        }
    }
}

export function initProgressSync(onChanged: () => void): void {
    refreshProgress = onChanged;
    subscribeAuthState(snap => {
        const next = snap.user?.id ?? null;
        if (activeId === next) return;
        activeId = next;
        window.clearTimeout(timer);
        schedule(0);
    });
    subscribeOutboxChanges((uid, count) => {
        if (uid !== activeId || !count) return;
        setSyncStatus(uid, "pending", undefined, count);
        schedule(750);
    });
    window.addEventListener("online", () => schedule(0));
    window.addEventListener("focus", () => schedule(150));
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) schedule(0);
    });
    window.addEventListener("storage", event => {
        if (activeId && event.key === revisionKey(activeId)) refreshProgress();
    });
    window.setInterval(() => {
        if (activeId && !document.hidden && navigator.onLine && !running) void syncNow(false);
    }, 30000);
}
