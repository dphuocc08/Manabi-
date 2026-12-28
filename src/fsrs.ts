import { createEmptyCard, fsrs, State, type Card, type Grade } from "ts-fsrs";

const scheduler = fsrs({ request_retention: 0.9 });

export function previewRatings(card: Card | null, now: Date) {
    return scheduler.repeat(card ?? createEmptyCard(now), now);
}

export function reviewCard(card: Card | null, now: Date, rating: Grade) {
    return scheduler.next(card ?? createEmptyCard(now), now, rating);
}

export function canReview(due: number | undefined, now: Date): boolean {
    return due === undefined || due <= now.getTime();
}

export function dueQueue<T>(entries: { item: T; due: number; state?: State }[], now: Date): T[] {
    return entries
        .filter(entry => canReview(entry.due, now))
        .sort((a, b) =>
            Number(b.state === State.Relearning) - Number(a.state === State.Relearning) ||
            a.due - b.due
        )
        .map(entry => entry.item);
}
