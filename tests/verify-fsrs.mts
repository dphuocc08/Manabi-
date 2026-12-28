import assert from "node:assert/strict";
import { mock } from "node:test";
import { createServer } from "vite";
import { State, Rating, Grades, createEmptyCard, fsrs } from "ts-fsrs";
import { dueQueue, previewRatings, reviewCard } from "../src/fsrs.ts";

const now = new Date("2026-05-12T09:15:00.000Z");
mock.timers.enable({ apis: ["Date"], now });
const initial = createEmptyCard(now);
assert.equal(initial.state, State.New);
const preview = previewRatings(null, now);
for (const grade of Grades) {
    const expected = fsrs().next(initial, now, grade);
    const result = reviewCard(null, now, grade);
    assert.deepEqual(result, expected);
    assert.equal(preview[grade].card.due.getTime(), result.card.due.getTime());
    assert.equal(result.card.state, grade === Rating.Easy ? State.Review : State.Learning);
    assert.equal(result.card.reps, 1);
    assert.ok(result.card.due > now);
}
assert.deepEqual(dueQueue([
    { item: "today", due: Date.now() },
    { item: "overdue", due: Date.now() - 1000 },
    { item: "future", due: Date.now() + 1 },
    { item: "lapse", due: Date.now(), state: State.Relearning }
], now), ["lapse", "overdue", "today"]);
console.log("✓ New, Again, Hard, Good, Easy, Learning, Review, preview, thứ tự đến hạn");

const store = new Map<string, string>();
const storage = {
    getItem(key: string) { return store.get(key) ?? null; },
    setItem(key: string, value: string) { store.set(key, value); },
    removeItem(key: string) { store.delete(key); }
};
Object.assign(globalThis, { localStorage: storage, window: new EventTarget() });
const openServer = () => createServer({ optimizeDeps: { noDiscovery: true }, logLevel: "error", server: { middlewareMode: true }, appType: "custom" });
let server = await openServer();
try {
    const api = await server.ssrLoadModule("/src/fsrs-storage.ts");
    const account = await server.ssrLoadModule("/src/storage.ts");
    const a = { level: "n3", id: 1 };
    const b = { level: "n5", id: 1 };
    const legacy = JSON.stringify({ 1: { stage: 2, due: Date.now() }, 2: { stage: 0, due: Date.now() + 100 } });
    storage.setItem("mimi_review_schedule", legacy);
    for (let pass = 0; pass < 2; pass++) {
        assert.deepEqual(api.getDueFlashcards([a, a, { ...a, id: 2 }, { ...a, id: 3 }]), [a]);
        assert.equal(api.readCard(a).card, null);
        assert.equal(storage.getItem("mimi_review_schedule"), legacy);
    }
    assert.equal(await api.saveRating(a, null, null, Rating.Manual), null);
    const future = { ...a, id: 2 };
    assert.equal(api.readCard(future).canRate, false);
    assert.equal(api.readCard({ ...a, id: 3 }).canRate, true);
    assert.equal(await api.saveRating(future, null, null, Rating.Good), null);
    assert.equal(api.readCard(future).card, null);
    assert.equal(storage.getItem("mimi_review_schedule"), legacy);
    const atDue = new Date(Date.now() + 100);
    assert.equal(api.readCard(future, atDue).canRate, true);
    assert.ok(await api.saveRating(future, null, null, Rating.Good, atDue));
    assert.equal(api.readCard(future).card.reps, 1);
    const save = () => api.saveRating(a, null, null, Rating.Easy);
    const [first, duplicate] = await Promise.all([save(), save()]);
    assert.ok(first);
    assert.equal(duplicate, null);
    assert.equal(api.readCard(b).card, null);
    assert.deepEqual(api.getDueFlashcards([a]), []);
    const key = account.fsrsStorageKey(a.level, a.id);
    const after = storage.getItem(key)!;
    assert.equal(JSON.parse(after).reviews.length, 1);
    assert.equal(JSON.parse(after).reviews[0].rating, Rating.Easy);
    assert.equal(JSON.parse(after).reviews[0].review, Date.now());
    assert.equal(storage.getItem("mimi_review_schedule"), legacy);
    console.log("✓ Lịch cũ, lọc thẻ, chống chấm trùng, lịch sử và ID theo cấp độ");

    await server.close();
    server = await openServer();
    const reloaded = await server.ssrLoadModule("/src/fsrs-storage.ts");
    const scope = await server.ssrLoadModule("/src/storage.ts");
    const saved = reloaded.readCard(a);
    assert.deepEqual(saved.card, preview[Rating.Easy].card);
    mock.timers.setTime(saved.card.due.getTime() - 1);
    assert.deepEqual(reloaded.getDueFlashcards([a]), []);
    assert.equal(await reloaded.saveRating(a, null, saved.reviewId, Rating.Again), null);
    mock.timers.tick(1);
    assert.deepEqual(reloaded.getDueFlashcards([a]), [a]);
    const lapse = await reloaded.saveRating(a, null, saved.reviewId, Rating.Again);
    assert.equal(reloaded.readCard(a).card.state, State.Relearning);
    assert.equal(reloaded.readCard(a).card.lapses, 1);
    assert.equal(await reloaded.undoRating(first), false);
    scope.setActiveUser("user-A");
    assert.equal(reloaded.readCard(a).card, null);
    assert.equal(await reloaded.undoRating(lapse), false);
    assert.ok(await reloaded.saveRating(a, "user-A", null, Rating.Hard));
    scope.setActiveUser("user-B");
    assert.equal(reloaded.readCard(a).card, null);
    assert.equal(await reloaded.saveRating(a, "user-A", null, Rating.Hard), null);
    scope.setActiveUser(null);
    assert.ok(await reloaded.undoRating(lapse));
    assert.equal(storage.getItem(key), after);
    assert.ok(await reloaded.undoRating(first));
    assert.equal(reloaded.readCard(a).card, null);
    assert.deepEqual(reloaded.getDueFlashcards([a]), [a]);
    console.log("✓ Nạp lại ngoại tuyến, đồng hồ giả, Relearning, hoàn tác và tách tài khoản");

    storage.setItem(key, '{"version":2}');
    await assert.rejects(reloaded.saveRating(a, null, null, Rating.Good));
    assert.equal(storage.getItem(key), '{"version":2}');
    storage.setItem = () => { throw new Error("quota"); };
    await assert.rejects(reloaded.saveRating(b, null, null, Rating.Good), /quota/);
    assert.equal(reloaded.readCard(b).card, null);
    console.log("✓ Giữ nguyên schema lạ, không ghi dở khi hết dung lượng");
} finally {
    mock.timers.reset();
    await server.close();
}
