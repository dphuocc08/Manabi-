import { Rating, type Card, type Grade, type ReviewLog } from "ts-fsrs";
import { canReview, dueQueue, reviewCard } from "./fsrs";
import { fsrsStorageKey, getActiveUserId, getReviewSchedule } from "./storage";
import type { VocabItem } from "./types";

type VocabKey = Pick<VocabItem, "id" | "level">;
type StoredCard = Omit<Card, "due" | "last_review"> & { due: number; last_review?: number };
type StoredReview = Omit<ReviewLog, "due" | "review"> & { due: number; review: number; id: string };
interface Entry {
    version: 1;
    card: StoredCard;
    reviews: StoredReview[];
}

export interface ReviewReceipt {
    key: string;
    userId: string | null;
    reviewId: string;
    previous: Entry | null;
}

function readEntry(key: string): Entry | null {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const data = JSON.parse(raw) as Entry;
    if (data?.version !== 1 || !Number.isFinite(data.card?.due) || !Array.isArray(data.reviews)) {
        throw new Error("Dữ liệu FSRS không được hỗ trợ.");
    }
    return data;
}

function restoreCard(entry: Entry | null): Card | null {
    if (!entry) return null;
    const { due, last_review, ...rest } = entry.card;
    return { ...rest, due: new Date(due), last_review: last_review === undefined ? undefined : new Date(last_review) };
}

function reviewDue(item: VocabKey, entry: Entry | null, legacy?: ReturnType<typeof getReviewSchedule>) {
    // Keep the old due date until the first real FSRS rating, without inventing a review log.
    return entry?.card.due ?? (legacy ?? getReviewSchedule())[String(item.id)]?.due;
}

export function readCard(item: VocabKey, now = new Date()) {
    const entry = readEntry(fsrsStorageKey(item.level, item.id));
    return {
        card: restoreCard(entry),
        reviewId: entry?.reviews.at(-1)?.id ?? null,
        canRate: canReview(reviewDue(item, entry), now)
    };
}

export function getDueFlashcards(
    items: VocabItem[], now = new Date(), onNextDue?: (delay: number) => void
): VocabItem[] {
    let nextDue = Infinity;
    const legacy = getReviewSchedule();
    const seen = new Set<string>();
    const entries = items.flatMap((item) => {
        const key = fsrsStorageKey(item.level, item.id);
        if (seen.has(key)) return [];
        seen.add(key);
        try {
            const entry = readEntry(key);
            const due = reviewDue(item, entry, legacy);
            if (due > now.getTime()) nextDue = Math.min(nextDue, due);
            return due === undefined ? [] : [{ item, due, state: entry?.card.state }];
        } catch {
            return [];
        }
    });
    if (Number.isFinite(nextDue)) onNextDue?.(nextDue - now.getTime());
    return dueQueue(entries, now);
}

function withCardLock<T>(key: string, callback: () => T): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request(key, callback) : Promise.resolve(callback());
}

export async function saveRating(
    item: VocabKey, userId: string | null, expectedReviewId: string | null, rating: Grade,
    now = new Date()
): Promise<ReviewReceipt | null> {
    if (rating < Rating.Again || rating > Rating.Easy || !Number.isInteger(rating)) return null;
    const key = fsrsStorageKey(item.level, item.id, userId);
    return withCardLock(key, () => {
        if (userId !== getActiveUserId()) return null;
        const previous = readEntry(key);
        if ((previous?.reviews.at(-1)?.id ?? null) !== expectedReviewId) return null;
        if (!canReview(reviewDue(item, previous), now)) return null;

        const result = reviewCard(restoreCard(previous), now, rating);
        const id = crypto.randomUUID();
        const entry: Entry = {
            version: 1,
            card: { ...result.card, due: result.card.due.getTime(), last_review: result.card.last_review?.getTime() },
            reviews: [...previous?.reviews ?? [], { ...result.log, id, due: result.log.due.getTime(), review: now.getTime() }]
        };
        localStorage.setItem(key, JSON.stringify(entry));
        return { key, userId, reviewId: id, previous };
    });
}

export async function undoRating(receipt: ReviewReceipt): Promise<boolean> {
    return withCardLock(receipt.key, () => {
        if (receipt.userId !== getActiveUserId()) return false;
        if (readEntry(receipt.key)?.reviews.at(-1)?.id !== receipt.reviewId) return false;
        if (receipt.previous) {
            localStorage.setItem(receipt.key, JSON.stringify(receipt.previous));
        } else {
            localStorage.removeItem(receipt.key);
        }
        return true;
    });
}
