import * as Storage from "../storage";
import type { MutationNotification } from "../storage";
import type { OutboxEvent } from "../types";

const DB_NAME = "mimi_sync_db";
const DB_VERSION = 2;
const OUTBOX_STORE = "outbox";
const META_STORE = "sync_meta";

type OutboxChangeListener = (userId: string, pendingCount: number) => void;

let dbPromise: Promise<IDBDatabase> | null = null;
let fallbackSeq = 1;
const memoryFallbackByUser = new Map<string, OutboxEvent[]>();
const listeners = new Set<OutboxChangeListener>();
let bridgeBound = false;
let mutationVersion = 0;
const writing = new Set<Promise<OutboxEvent | null>>();

export function outboxVersion(): number {
    return mutationVersion;
}

export async function flushOutboxWrites(): Promise<void> {
    await Promise.all(writing);
}

function generateUuid(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hasIndexedDb(): boolean {
    return typeof globalThis.indexedDB !== "undefined" && globalThis.indexedDB !== null;
}

function openOutboxDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        if (!hasIndexedDb()) {
            reject(new Error("IndexedDB không khả dụng"));
            return;
        }
        const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
                const store = db.createObjectStore(OUTBOX_STORE, {
                    keyPath: "seq",
                    autoIncrement: true
                });
                store.createIndex("by_user", "userId", { unique: false });
                store.createIndex("by_event_id", "eventId", { unique: true });
            }
            if (!db.objectStoreNames.contains(META_STORE)) {
                db.createObjectStore(META_STORE, { keyPath: "key" });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => {
                try {
                    db.close();
                } catch {
                    // Ignore close error
                }
                dbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => {
            dbPromise = null;
            reject(req.error || new Error("Không thể mở IndexedDB outbox"));
        };
        req.onblocked = () => {
            dbPromise = null;
            reject(new Error("IndexedDB outbox đang bị khóa bởi tab khác"));
        };
    });
    return dbPromise;
}

async function notifyListeners(userId: string): Promise<void> {
    if (!userId || listeners.size === 0) return;
    const count = await countUserOutboxEvents(userId);
    for (const fn of listeners) {
        try {
            fn(userId, count);
        } catch {
            // Ignore listener error
        }
    }
}

export function subscribeOutboxChanges(listener: OutboxChangeListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export async function enqueueOutboxEvent(
    notification: MutationNotification
): Promise<OutboxEvent | null> {
    const userId = String(notification?.userId || "").trim();
    if (!userId) return null;

    const event: OutboxEvent = {
        eventId: generateUuid(),
        userId,
        type: notification.type,
        payload: { ...notification.payload },
        localDay: notification.localDay,
        localDate: notification.localDate,
        tzOffsetMinutes: notification.tzOffsetMinutes,
        createdAt: new Date().toISOString()
    };

    try {
        const db = await openOutboxDb();
        const stored = await new Promise<OutboxEvent>((resolve, reject) => {
            const tx = db.transaction(OUTBOX_STORE, "readwrite");
            const store = tx.objectStore(OUTBOX_STORE);
            const req = store.add(event);
            let seqNum = 0;
            req.onsuccess = () => {
                seqNum = Number(req.result);
            };
            tx.oncomplete = () => resolve({ ...event, seq: seqNum });
            tx.onerror = () => reject(tx.error || new Error("Không thể ghi vào outbox"));
            tx.onabort = () => reject(tx.error || new Error("Giao dịch ghi outbox bị hủy"));
        });
        await notifyListeners(userId);
        return stored;
    } catch {
        const list = memoryFallbackByUser.get(userId) || [];
        const stored: OutboxEvent = { ...event, seq: fallbackSeq++ };
        list.push(stored);
        memoryFallbackByUser.set(userId, list);
        await notifyListeners(userId);
        return stored;
    }
}

export async function listUserOutboxEvents(
    userId: string,
    limit?: number
): Promise<OutboxEvent[]> {
    const cleanUid = String(userId || "").trim();
    if (!cleanUid) return [];

    try {
        const db = await openOutboxDb();
        const persisted = await new Promise<OutboxEvent[]>((resolve, reject) => {
            const tx = db.transaction(OUTBOX_STORE, "readonly");
            const store = tx.objectStore(OUTBOX_STORE);
            const idx = store.index("by_user");
            const req = idx.getAll(IDBKeyRange.only(cleanUid), limit);
            req.onsuccess = () => resolve(req.result as OutboxEvent[]);
            req.onerror = () => reject(req.error || new Error("Không thể đọc outbox"));
        });
        const fallback = memoryFallbackByUser.get(cleanUid);
        if (!fallback?.length) return persisted;
        const rows = persisted.concat(fallback).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return rows.slice(0, limit);
    } catch (error) {
        const rows = (memoryFallbackByUser.get(cleanUid) || []).slice();
        if (!rows.length && hasIndexedDb()) throw error;
        return typeof limit === "number" && limit > 0 ? rows.slice(0, limit) : rows;
    }
}

export async function countUserOutboxEvents(userId: string): Promise<number> {
    const cleanUid = String(userId || "").trim();
    if (!cleanUid) return 0;

    try {
        const db = await openOutboxDb();
        return await new Promise<number>((resolve, reject) => {
            const tx = db.transaction(OUTBOX_STORE, "readonly");
            const idx = tx.objectStore(OUTBOX_STORE).index("by_user");
            const req = idx.count(IDBKeyRange.only(cleanUid));
            req.onsuccess = () => resolve(req.result + (memoryFallbackByUser.get(cleanUid)?.length ?? 0));
            req.onerror = () => reject(req.error || new Error("Không thể đếm outbox"));
        });
    } catch {
        return (memoryFallbackByUser.get(cleanUid) || []).length;
    }
}

export async function ackUserOutboxEvents(
    userId: string,
    eventIds: string[]
): Promise<number> {
    const cleanUid = String(userId || "").trim();
    if (!cleanUid || !Array.isArray(eventIds) || eventIds.length === 0) return 0;
    const idSet = new Set(eventIds);

    const list = memoryFallbackByUser.get(cleanUid) || [];
    const fromMemory = list.filter(e => idSet.has(e.eventId)).length;
    let removed = 0;
    if (fromMemory < idSet.size) {
        const db = await openOutboxDb();
        removed = await new Promise<number>((resolve, reject) => {
            const tx = db.transaction(OUTBOX_STORE, "readwrite");
            const store = tx.objectStore(OUTBOX_STORE);
            const idx = store.index("by_user");
            const cursorReq = idx.openCursor(IDBKeyRange.only(cleanUid));
            let deletedCount = 0;

            cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (!cursor) return;
                const val = cursor.value as OutboxEvent;
                if (val.userId === cleanUid && idSet.has(val.eventId)) {
                    cursor.delete();
                    deletedCount++;
                }
                if (deletedCount < idSet.size - fromMemory) cursor.continue();
            };
            tx.oncomplete = () => resolve(deletedCount);
            tx.onerror = () => reject(tx.error || new Error("Không thể xóa mục đã đồng bộ"));
            tx.onabort = () => reject(tx.error || new Error("Giao dịch xác nhận outbox bị hủy"));
        });
    }
    if (fromMemory) {
        const current = memoryFallbackByUser.get(cleanUid) || [];
        memoryFallbackByUser.set(cleanUid, current.filter(e => !idSet.has(e.eventId)));
    }
    await notifyListeners(cleanUid);
    return removed + fromMemory;
}

export function initOutboxMutationBridge(): void {
    if (bridgeBound) return;
    bridgeBound = true;
    Storage.registerMutationListener((notification) => {
        mutationVersion++;
        const write = enqueueOutboxEvent(notification);
        writing.add(write);
        void write.finally(() => writing.delete(write));
    });
}

export async function resetOutboxConnection(): Promise<void> {
    if (dbPromise) {
        try {
            const db = await dbPromise;
            db.close();
        } catch {
            // Ignore
        }
        dbPromise = null;
    }
    memoryFallbackByUser.clear();
}
