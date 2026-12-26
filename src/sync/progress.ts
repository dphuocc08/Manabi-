import * as Storage from "../storage";
import type { OutboxEvent } from "../types";
import {
    ackUserOutboxEvents,
    countUserOutboxEvents,
    flushOutboxWrites,
    listUserOutboxEvents,
    outboxVersion
} from "./outbox";

export interface SyncReply extends Storage.ServerSyncDelta {
    userId: string;
    revision: number;
}

export type SendBatch = (userId: string, events: OutboxEvent[], since: number) => Promise<SyncReply>;

export function revisionKey(userId: string): string {
    return `mimi_u:${userId}:sync_revision`;
}

export function readSyncRevision(userId: string): number {
    try {
        const raw = Number(localStorage.getItem(revisionKey(userId)));
        return Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
    } catch {
        return 0;
    }
}

export async function exchangeProgress(userId: string, send: SendBatch): Promise<boolean> {
    const key = revisionKey(userId);
    let anyApplied = false;

    while (Storage.getActiveUserId() === userId) {
        const since = readSyncRevision(userId);
        const version = outboxVersion();
        await flushOutboxWrites();
        const events = await listUserOutboxEvents(userId, 100);
        if (Storage.getActiveUserId() !== userId) return anyApplied;

        const reply = await send(userId, events, since);
        if (
            reply?.userId !== userId ||
            !Number.isSafeInteger(reply.revision) ||
            reply.revision < since ||
            !Array.isArray(reply.vocabStates) ||
            !Array.isArray(reply.studyDays) ||
            !Array.isArray(reply.completedBatches)
        ) {
            throw new Error("Phản hồi đồng bộ không hợp lệ.");
        }

        // Only remove events from outbox after the server has committed the whole batch.
        // If a response was lost, retrying resends the exact same eventIds (idempotent).
        if (events.length) {
            await ackUserOutboxEvents(userId, events.map((event) => event.eventId));
        }
        if (Storage.getActiveUserId() !== userId) return anyApplied;

        // If more queued events remain (e.g. >100 events or concurrent edit), flush them
        // before applying a server snapshot so newer local mutations aren't rolled back.
        const remaining = await countUserOutboxEvents(userId);
        if (remaining > 0 || version !== outboxVersion()) {
            continue;
        }
        if (Storage.getActiveUserId() !== userId) return anyApplied;

        const latestStoredRevision = readSyncRevision(userId);
        if (reply.revision <= latestStoredRevision) {
            return anyApplied;
        }
        Storage.applyServerSyncDelta(userId, reply);
        localStorage.setItem(key, String(reply.revision));
        anyApplied = true;
        return anyApplied;
    }

    return anyApplied;
}
