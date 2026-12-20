import * as Storage from "../storage";
import type { OutboxEvent } from "../types";
import {
    ackUserOutboxEvents, countUserOutboxEvents, flushOutboxWrites,
    listUserOutboxEvents, outboxVersion
} from "./outbox";

interface SyncReply extends Storage.ServerSyncDelta {
    userId: string;
    revision: number;
}

type SendBatch = (userId: string, events: OutboxEvent[], since: number) => Promise<SyncReply>;

export function revisionKey(userId: string): string {
    return `mimi_u:${userId}:sync_revision`;
}

export async function exchangeProgress(userId: string, send: SendBatch): Promise<boolean> {
    const key = revisionKey(userId);
    const since = Number(localStorage.getItem(key)) || 0;
    while (Storage.getActiveUserId() === userId) {
        const version = outboxVersion();
        await flushOutboxWrites();
        const events = await listUserOutboxEvents(userId, 100);
        if (Storage.getActiveUserId() !== userId) return false;
        const reply = await send(userId, events, since);
        if (reply?.userId !== userId || !Number.isSafeInteger(reply.revision) ||
            reply.revision < since || !Array.isArray(reply.vocabStates) ||
            !Array.isArray(reply.studyDays) || !Array.isArray(reply.completedBatches)) {
            throw new Error("Phản hồi đồng bộ không hợp lệ.");
        }

        // The server committed the entire batch. Retry with the same IDs on a lost response.
        if (events.length) {
            await ackUserOutboxEvents(userId, events.map(event => event.eventId));
        }
        if (Storage.getActiveUserId() !== userId) return false;
        // A later edit must reach the server before the reply can replace local values.
        if (await countUserOutboxEvents(userId) || version !== outboxVersion()) continue;
        if (Storage.getActiveUserId() !== userId) return false;
        if (reply.revision <= Number(localStorage.getItem(key))) return false;
        Storage.applyServerSyncDelta(userId, reply);
        localStorage.setItem(key, String(reply.revision));
        return true;
    }
    return false;
}
