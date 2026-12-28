import * as Audio from "./audio";
import * as Engine from "./quiz-engine";
import {
    escapeHtml,
    findUnitAndBatch,
    getCurrentLevelMeta,
    getCurrentLevelVocab,
    getLevelMetaById,
    showScreen,
    state
} from "./state";
import * as Storage from "./storage";
import { Rating, type Grade } from "ts-fsrs";
import { previewRatings } from "./fsrs";
import { getDueFlashcards, readCard, saveRating, undoRating, type ReviewReceipt } from "./fsrs-storage";
import type { VocabItem } from "./types";

interface FlashcardMeta {
    title: string;
    subtitle: string;
    levelCode: string;
    unitId: string | null;
    part: string | null;
    isMistakeDeck: boolean;
    isDueDeck: boolean;
}

const ENTER_CLASSES = ["is-enter-next", "is-enter-prev", "is-enter-rise", "is-enter-shuffle"] as const;

const deck = {
    allItems: [] as VocabItem[],
    items: [] as VocabItem[],
    index: 0,
    flipped: false,
    grades: new Map<number, "known" | "again">(),
    countedActivity: new Set<number>(),
    showFrontReading: false,
    autoSpeak: false,
    completed: false,
    busy: false,
    lastRating: null as {
        receipt: ReviewReceipt;
        index: number;
        removedMistake: { addedMastery: boolean } | null;
    } | null,
    meta: {
        title: "",
        subtitle: "",
        levelCode: "N3",
        unitId: null,
        part: null,
        isMistakeDeck: false,
        isDueDeck: false
    } as FlashcardMeta
};

let listenersBound = false;
let externalCallbacks: {
    onBackHome: () => void;
    onStartBatchQuiz: (unitId: string, part: string) => void;
    onStartUnitAllQuiz: (unitId: string) => void;
} | null = null;

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
}

function getCurrentItem(): VocabItem | null {
    return deck.items[deck.index] || null;
}

function getPrimaryWordAudio(item: VocabItem | null): string {
    if (!item) return "";
    return Engine.getPrimaryReading(item.reading) || item.word || "";
}

function getExampleAudioText(item: VocabItem | null): string {
    if (!item || !item.sentence) return "";
    return Engine.fillBlank(item.sentence, item.word || "");
}

function speakCurrentWord(isSlow: boolean): void {
    const item = getCurrentItem();
    if (!item) return;
    const reading = getPrimaryWordAudio(item);
    Audio.speakSpecific(reading, {
        rate: isSlow ? Audio.SLOW_RATE : Audio.NORMAL_RATE
    });
}

function speakCurrentSentence(): void {
    const item = getCurrentItem();
    if (!item) return;
    const sentenceText = getExampleAudioText(item);
    if (sentenceText) {
        Audio.speakSpecific(sentenceText, { rate: Audio.NORMAL_RATE });
    }
}

export function resetFlashcardDeck(): void {
    const vp = byId("fc-card-viewport");
    vp?.querySelectorAll(".fc-card-ghost").forEach((el) => el.remove());
    deck.allItems = [];
    deck.items = [];
    deck.index = 0;
    deck.flipped = false;
    deck.grades.clear();
    deck.countedActivity.clear();
    deck.completed = false;
    deck.busy = false;
    deck.lastRating = null;
}

export function openDeck(
    items: VocabItem[],
    meta?: Partial<FlashcardMeta>
): void {
    if (!Array.isArray(items) || items.length === 0) return;

    const safeMeta = meta || {};
    deck.allItems = items.slice();
    deck.items = items.slice();
    deck.index = 0;
    deck.flipped = false;
    deck.grades.clear();
    deck.countedActivity.clear();
    deck.completed = false;
    deck.busy = false;
    deck.lastRating = null;
    deck.meta = {
        title: safeMeta.title || "Flashcard từ vựng",
        subtitle: safeMeta.subtitle || `${items.length} thẻ từ vựng`,
        levelCode: safeMeta.levelCode || state.currentLevel.toUpperCase(),
        unitId: safeMeta.unitId || null,
        part: safeMeta.part || null,
        isMistakeDeck: Boolean(safeMeta.isMistakeDeck),
        isDueDeck: Boolean(safeMeta.isDueDeck)
    };

    const vp = byId("fc-card-viewport");
    vp?.querySelectorAll(".fc-card-ghost").forEach((el) => el.remove());

    showScreen("flashcard-screen");
    transitionToCard("is-enter-rise", null);
    byId("fc-card")?.focus({ preventScroll: true });

    if (deck.autoSpeak) {
        speakCurrentWord(false);
    }
    window.scrollTo?.({ top: 0, behavior: "auto" });
}

export function openBatchFlashcard(unitId: string, partName: string): void {
    const found = findUnitAndBatch(unitId, partName);
    if (!found) return;
    const { levelMeta, unit, batch } = found;
    openDeck(batch.items, {
        title: `${unit.code} · ${batch.part}`,
        subtitle: batch.partTitle || unit.title || `${batch.items.length} từ`,
        levelCode: levelMeta.code,
        unitId: unit.id,
        part: batch.part
    });
}

export function openUnitFlashcard(unitId: string): void {
    const unit = state.units.find((u) => u.id === unitId);
    if (!unit || !Array.isArray(unit.items) || unit.items.length === 0) return;
    const levelMeta = getLevelMetaById(unit.level || state.currentLevel);
    openDeck(unit.items, {
        title: `${unit.code} · Toàn bộ bài`,
        subtitle: unit.title || `${unit.items.length} từ vựng`,
        levelCode: levelMeta ? levelMeta.code : state.currentLevel.toUpperCase(),
        unitId: unit.id,
        part: null
    });
}

export function openFromPreview(): void {
    if (!state.previewBatch) return;
    openBatchFlashcard(state.previewBatch.unitId, state.previewBatch.part);
}

export function openMistakeFlashcard(): void {
    const levelVocab = getCurrentLevelVocab();
    const wrongSet = new Set(Storage.getWrongIds());
    const items = levelVocab.filter((v) => wrongSet.has(v.id));
    if (items.length === 0) return;
    const meta = getCurrentLevelMeta();
    openDeck(items, {
        title: `Sổ tay từ sai ${meta.code}`,
        subtitle: `${items.length} từ cần lật ôn dứt điểm`,
        levelCode: meta.code,
        isMistakeDeck: true
    });
}

export function openRandomFlashcard(count: number = 20): void {
    const pool = getCurrentLevelVocab();
    if (pool.length === 0) return;
    const limit = Math.min(pool.length, Math.max(5, Number(count) || 20));
    const picked = Engine.shuffle(pool).slice(0, limit);
    const meta = getCurrentLevelMeta();
    openDeck(picked, {
        title: `Flashcard ngẫu nhiên ${meta.code}`,
        subtitle: `${picked.length} thẻ trộn ngẫu nhiên toàn cấp`,
        levelCode: meta.code
    });
}

function countGrades() {
    let known = 0;
    let again = 0;
    for (const item of deck.items) {
        const g = deck.grades.get(item.id);
        if (g === "known") known += 1;
        else if (g === "again") again += 1;
    }
    return { known, again, remaining: Math.max(0, deck.items.length - known - again) };
}

function syncFlipState(): void {
    const cardBtn = byId("fc-card");
    const frontEl = byId("fc-face-front") as (HTMLElement & { inert?: boolean }) | null;
    const backEl = byId("fc-face-back") as (HTMLElement & { inert?: boolean }) | null;
    if (cardBtn) {
        cardBtn.classList.toggle("is-flipped", deck.flipped);
        cardBtn.setAttribute(
            "aria-label",
            deck.flipped
                ? "Đang xem mặt sau · Bấm để lật lại mặt trước"
                : "Đang xem mặt trước · Bấm để lật xem nghĩa"
        );
    }
    if (frontEl) {
        frontEl.hidden = false;
        frontEl.setAttribute("aria-hidden", String(deck.flipped));
        if ("inert" in frontEl) frontEl.inert = deck.flipped;
    }
    if (backEl) {
        backEl.hidden = false;
        backEl.setAttribute("aria-hidden", String(!deck.flipped));
        if ("inert" in backEl) backEl.inert = !deck.flipped;
    }
}

function syncStackDepth(): void {
    const viewport = byId("fc-card-viewport");
    if (!viewport) return;
    const cardsAhead = Math.max(0, deck.items.length - 1 - deck.index);
    viewport.classList.toggle("has-stack-1", !deck.completed && cardsAhead >= 1);
    viewport.classList.toggle("has-stack-2", !deck.completed && cardsAhead >= 2);
}

function spawnOutgoingGhost(exitKind: string | null): void {
    if (!exitKind) return;
    const viewport = byId("fc-card-viewport");
    const cardBtn = byId("fc-card");
    const activeFace = byId(deck.flipped ? "fc-face-back" : "fc-face-front");
    if (!viewport || !cardBtn || !activeFace || !activeFace.innerHTML.trim()) return;

    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
    }

    const existingGhosts = viewport.querySelectorAll(".fc-card-ghost");
    if (existingGhosts.length >= 2) {
        existingGhosts[0].remove();
    }

    const ghost = document.createElement("div");
    ghost.className = `fc-card-ghost is-exit-${exitKind}${deck.flipped ? " is-back-surface" : ""}`;
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.minHeight = `${activeFace.offsetHeight}px`;
    // Start the exit at the release point instead of jumping back to the centre.
    if (cardBtn.style.transform) ghost.style.setProperty("--fc-release", cardBtn.style.transform);

    const clonedContent = activeFace.cloneNode(true) as HTMLElement;
    clonedContent.removeAttribute("id");
    clonedContent.removeAttribute("inert");
    clonedContent.className = "fc-ghost-face";
    clonedContent.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));

    if (exitKind === "known" || exitKind === "again") {
        const stamp = document.createElement("span");
        stamp.className = `fc-fly-stamp ${exitKind === "known" ? "is-known" : "is-again"}`;
        stamp.textContent = exitKind === "known" ? "✓ Đã thuộc" : "↻ Ôn lại";
        ghost.appendChild(stamp);
    }

    ghost.appendChild(clonedContent);
    viewport.appendChild(ghost);

    const cleanup = () => {
        if (ghost.parentNode) ghost.remove();
    };
    ghost.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, 480);
}

function transitionToCard(enterClass: string | null, exitKind: string | null): void {
    if (exitKind) {
        spawnOutgoingGhost(exitKind);
    }
    const cardBtn = byId("fc-card");
    if (cardBtn) {
        cardBtn.classList.remove("is-turning", "is-flipped", ...ENTER_CLASSES);
    }
    renderDeck();
    syncStackDepth();
    if (cardBtn) {
        void cardBtn.offsetWidth;
        if (enterClass && !deck.completed) {
            cardBtn.classList.add(enterClass);
        }
    }
}

function renderDeck(): void {
    const levelEl = byId("fc-level-badge");
    const titleEl = byId("fc-deck-title");
    const subtitleEl = byId("fc-deck-subtitle");
    const counterEl = byId("fc-counter");
    const progressEl = byId("fc-progress-fill");
    const tallyKnownEl = byId("fc-tally-known");
    const tallyAgainEl = byId("fc-tally-again");
    const tallyRemEl = byId("fc-tally-remaining");
    const frontReadingBtn = byId("fc-toggle-front-reading");
    const autoSpeakBtn = byId("fc-toggle-autospeak");
    const stageWrap = byId("fc-stage-wrap");
    const completeWrap = byId("fc-complete-wrap");
    const quizJumpBtn = byId("fc-start-quiz-btn");
    byId("flashcard-screen")?.classList.toggle("is-due-deck", deck.meta.isDueDeck);
    const undoBtn = byId<HTMLButtonElement>("fc-undo-btn");
    if (undoBtn) undoBtn.disabled = !deck.lastRating || deck.busy;

    const total = deck.items.length;
    const { known, again, remaining } = countGrades();

    if (levelEl) levelEl.textContent = deck.meta.levelCode;
    if (titleEl) titleEl.textContent = deck.meta.title;
    if (subtitleEl) subtitleEl.textContent = deck.meta.isDueDeck
        ? "Ôn tập đến hạn · FSRS"
        : `Học tự do · ${deck.meta.subtitle}`;
    if (counterEl) {
        counterEl.textContent = deck.completed
            ? `Hoàn thành ${total}/${total}`
            : `Thẻ ${deck.index + 1} / ${total}`;
    }

    const pct =
        total > 0 ? Math.round(((deck.completed ? total : deck.index + 1) / total) * 100) : 0;
    if (progressEl) progressEl.style.width = `${pct}%`;

    if (tallyKnownEl) tallyKnownEl.textContent = `✓ Đã thuộc: ${known}`;
    if (tallyAgainEl) tallyAgainEl.textContent = `↻ Cần ôn: ${again}`;
    if (tallyRemEl) tallyRemEl.textContent = `Chưa chấm: ${remaining}`;

    if (frontReadingBtn) {
        frontReadingBtn.classList.toggle("is-selected", deck.showFrontReading);
        frontReadingBtn.setAttribute("aria-pressed", String(deck.showFrontReading));
    }
    if (autoSpeakBtn) {
        autoSpeakBtn.classList.toggle("is-selected", deck.autoSpeak);
        autoSpeakBtn.setAttribute("aria-pressed", String(deck.autoSpeak));
    }
    if (quizJumpBtn) {
        const hasLinkedQuiz = Boolean(deck.meta.unitId);
        quizJumpBtn.classList.toggle("hidden", !hasLinkedQuiz);
    }

    if (deck.completed) {
        const note = byId("fc-rating-note");
        if (note) note.textContent = "";
        stageWrap?.classList.add("hidden");
        if (completeWrap) {
            completeWrap.classList.remove("hidden");
            renderCompletePanel(completeWrap, { known, again, total });
        }
        return;
    }

    completeWrap?.classList.add("hidden");
    stageWrap?.classList.remove("hidden");
    renderActiveCard();
    syncStackDepth();
}

function formatDelay(due: Date, now: Date): string {
    const minutes = Math.max(1, Math.ceil((due.getTime() - now.getTime()) / 60000));
    if (minutes < 60) return `${minutes} phút`;
    if (minutes < 1440) return `${Math.ceil(minutes / 60)} giờ`;
    return `${Math.ceil(minutes / 1440)} ngày`;
}

function renderRatings(): void {
    const actions = byId("fc-rating-actions");
    const flip = byId("fc-flip-action");
    const item = getCurrentItem();
    if (!actions || !flip || !item) return;
    actions.classList.toggle("hidden", !deck.flipped);
    flip.classList.toggle("hidden", deck.flipped);
    const practice = byId("fc-practice-actions");
    practice?.classList.add("hidden");
    const note = byId("fc-rating-note");
    if (note) note.textContent = "";
    if (!deck.flipped) return;
    try {
        const now = new Date();
        const { card, canRate } = readCard(item, now);
        const options = previewRatings(card, now);
        if (!canRate && !deck.meta.isDueDeck) practice?.classList.remove("hidden");
        actions.querySelectorAll<HTMLButtonElement>("[data-fc-rating]").forEach(button => {
            const rating = Number(button.dataset.fcRating) as Grade;
            const result = options[rating];
            button.disabled = !canRate || deck.busy;
            const label = button.querySelector("[data-fc-delay]");
            if (label) label.textContent = formatDelay(result.card.due, now);
        });
        if (note) note.textContent = canRate
            ? "Chọn mức để lưu lịch FSRS."
            : "Thẻ chưa đến hạn. Luyện tự do giữ nguyên lịch FSRS.";
    } catch {
        actions.querySelectorAll<HTMLButtonElement>("button").forEach(button => button.disabled = true);
        if (note) note.textContent = "Không thể đọc lịch ôn của thẻ này.";
    }
}

function renderActiveCard(): void {
    const item = getCurrentItem();
    if (!item) return;

    const frontEl = byId("fc-face-front");
    const backEl = byId("fc-face-back");
    const prevBtn = byId<HTMLButtonElement>("fc-prev-btn");
    const nextBtn = byId<HTMLButtonElement>("fc-next-btn");

    if (prevBtn) prevBtn.disabled = deck.index <= 0;
    if (nextBtn) {
        nextBtn.textContent = deck.index + 1 >= deck.items.length ? "Tổng kết →" : "Thẻ tiếp →";
    }

    syncFlipState();
    renderRatings();

    const grade = deck.grades.get(item.id);
    const statusPill =
        grade === "known"
            ? `<span class="fc-grade-badge is-known">✓ Đã thuộc</span>`
            : grade === "again"
              ? `<span class="fc-grade-badge is-again">↻ Cần ôn</span>`
              : "";

    const hasDistinctReading = Boolean(item.reading && item.reading !== item.word);
    const frontReadingHtml =
        deck.showFrontReading && hasDistinctReading
            ? `<p class="fc-front-reading jp-text">【${escapeHtml(item.reading)}】</p>`
            : "";

    if (frontEl) {
        frontEl.innerHTML = `
            <div class="fc-card-top">
                <div class="flex flex-wrap items-center gap-1.5">
                    <span class="fc-index-chip">#${deck.index + 1}</span>
                    ${item.pos ? `<span class="fc-pos-chip">${escapeHtml(item.pos)}</span>` : ""}
                    ${statusPill}
                </div>
                <div class="flex items-center gap-1.5">
                    <button type="button" class="lib-audio-chip" data-fc-noflip data-fc-audio="word" title="Nghe phát âm (Phím R)">🔊 Nghe</button>
                    <button type="button" class="lib-audio-chip" data-fc-noflip data-fc-audio="slow" title="Nghe chậm (Phím S)">🐢</button>
                </div>
            </div>
            <div class="fc-front-center">
                <div class="fc-word-main jp-text" lang="ja">${escapeHtml(item.word)}</div>
                ${frontReadingHtml}
            </div>
            <p class="fc-flip-hint">${deck.meta.isDueDeck ? "Chạm để lật" : "← Cần ôn lại · Chạm để lật · Đã thuộc →"}</p>
        `;
    }

    const synonymsText =
        Array.isArray(item.synonyms) && item.synonyms.length > 0
            ? `<p class="fc-synonyms">Đồng nghĩa: ${escapeHtml(item.synonyms.join(", "))}</p>`
            : "";

    const highlightedSentence = item.sentence
        ? Engine.fillBlank(
              escapeHtml(item.sentence),
              `<b class="fc-sentence-word">${escapeHtml(item.word)}</b>`
          )
        : "";

    const exampleHtml =
        highlightedSentence || item.sentenceVi
            ? `<div class="fc-example-box">
                <div class="flex items-start justify-between gap-2">
                    ${highlightedSentence ? `<p class="jp-text fc-example-jp" lang="ja">${highlightedSentence}</p>` : "<span></span>"}
                    ${item.sentence ? `<button type="button" class="lib-audio-chip shrink-0" data-fc-noflip data-fc-audio="sentence" title="Nghe cả câu ví dụ">🔊 Câu</button>` : ""}
                </div>
                ${item.sentenceVi ? `<p class="fc-example-vi">→ ${escapeHtml(item.sentenceVi)}</p>` : ""}
            </div>`
            : "";

    const noteHtml = item.note ? `<p class="fc-note">💡 ${escapeHtml(item.note)}</p>` : "";

    if (backEl) {
        backEl.innerHTML = `
            <div class="fc-card-top">
                <div class="flex flex-wrap items-center gap-1.5">
                    <span class="fc-index-chip">#${deck.index + 1}</span>
                    ${item.pos ? `<span class="fc-pos-chip">${escapeHtml(item.pos)}</span>` : ""}
                    ${statusPill}
                </div>
                <div class="flex items-center gap-1.5">
                    <button type="button" class="lib-audio-chip" data-fc-noflip data-fc-audio="word" title="Nghe phát âm (Phím R)">🔊 Nghe</button>
                    <button type="button" class="lib-audio-chip" data-fc-noflip data-fc-audio="slow" title="Nghe chậm (Phím S)">🐢</button>
                </div>
            </div>
            <div class="fc-back-main">
                <div class="fc-back-head">
                    <span class="fc-back-word jp-text" lang="ja">${escapeHtml(item.word)}</span>
                    ${hasDistinctReading ? `<span class="fc-back-reading jp-text" lang="ja">【${escapeHtml(item.reading)}】</span>` : ""}
                </div>
                <div class="fc-meaning">${escapeHtml(item.meaning)}</div>
                ${synonymsText}
                ${exampleHtml}
                ${noteHtml}
            </div>
            <p class="fc-flip-hint">${deck.meta.isDueDeck ? "← Quên · Nhớ →" : "← Cần ôn lại · Vuốt để luyện tự do · Đã thuộc →"}</p>
        `;
    }
}

function renderCompletePanel(
    container: HTMLElement,
    counts: { known: number; again: number; total: number }
): void {
    const againItems = deck.items.filter((item) => deck.grades.get(item.id) === "again");
    const pct = counts.total > 0 ? Math.round((counts.known / counts.total) * 100) : 0;
    const hasQuizLink = Boolean(deck.meta.unitId);

    container.innerHTML = `
        <div class="fc-complete-card">
            <div class="fc-complete-icon">🃏</div>
            <h2 class="fc-complete-title">${deck.meta.isDueDeck ? "Đã hoàn thành lượt ôn đến hạn!" : "Đã lật xong bộ thẻ!"}</h2>
            <p class="fc-complete-sub">${escapeHtml(deck.meta.title)} · Thuộc ${counts.known}/${counts.total} thẻ (${pct}%)</p>
            <div class="fc-complete-grid">
                <div class="fc-stat-box is-known">
                    <strong>${counts.known}</strong>
                    <small>Đã thuộc</small>
                </div>
                <div class="fc-stat-box is-again">
                    <strong>${counts.again}</strong>
                    <small>Cần ôn lại</small>
                </div>
                <div class="fc-stat-box">
                    <strong>${counts.total}</strong>
                    <small>Tổng số thẻ</small>
                </div>
            </div>
            <div class="fc-complete-actions">
                ${!deck.meta.isDueDeck && againItems.length > 0 ? `<button type="button" class="lib-btn-rust" data-fc-retry-again>↻ Lật lại ${againItems.length} thẻ cần ôn</button>` : ""}
                ${hasQuizLink ? `<button type="button" class="lib-btn-primary" data-fc-go-quiz>📝 Làm bài kiểm tra phần này</button>` : ""}
                <button type="button" class="lib-btn-outline" data-fc-restart>↺ Lật lại từ đầu</button>
                <button type="button" class="lib-btn-outline" data-fc-home>Về trang chủ</button>
            </div>
        </div>
    `;

    const retryBtn = container.querySelector<HTMLButtonElement>("[data-fc-retry-again]");
    if (retryBtn) {
        retryBtn.onclick = () => {
            deck.lastRating = null;
            deck.items = againItems.slice();
            deck.index = 0;
            deck.flipped = false;
            deck.completed = false;
            for (const it of deck.items) {
                deck.grades.delete(it.id);
            }
            transitionToCard("is-enter-rise", null);
            if (deck.autoSpeak) speakCurrentWord(false);
        };
    }

    container.querySelector<HTMLButtonElement>("[data-fc-go-quiz]")?.addEventListener("click", () => {
        startLinkedQuiz();
    });

    container.querySelector<HTMLButtonElement>("[data-fc-restart]")?.addEventListener("click", () => {
        restartDeck();
    });

    container.querySelector<HTMLButtonElement>("[data-fc-home]")?.addEventListener("click", () => {
        closeFlashcard();
    });
}

export function flipCard(): void {
    if (deck.busy || deck.completed || deck.items.length === 0) return;
    const cardBtn = byId("fc-card");
    if (cardBtn) {
        cardBtn.classList.remove(...ENTER_CLASSES);
        cardBtn.classList.add("is-turning");
    }
    deck.flipped = !deck.flipped;
    syncFlipState();
    renderRatings();
}

function advanceOrFinish(exitKind?: string, enterClass?: string): void {
    if (deck.meta.isDueDeck) {
        // Another tab may have reviewed an upcoming card since this deck opened.
        while (deck.items[deck.index + 1] && !getDueFlashcards([deck.items[deck.index + 1]]).length) {
            deck.items.splice(deck.index + 1, 1);
        }
    }
    if (deck.index + 1 < deck.items.length) {
        const outMode = exitKind || "next";
        const inMode = enterClass || "is-enter-next";
        spawnOutgoingGhost(outMode);
        deck.index += 1;
        deck.flipped = false;
        transitionToCard(inMode, null);
        if (deck.autoSpeak) speakCurrentWord(false);
    } else {
        const viewport = byId("fc-card-viewport");
        viewport?.querySelectorAll(".fc-card-ghost").forEach((el) => el.remove());
        deck.completed = true;
        renderDeck();
    }
}

function countStudyActivity(id: number): void {
    if (deck.countedActivity.has(id)) return;
    deck.countedActivity.add(id);
    Storage.recordStudyActivity(1);
}

function clearRememberedMistake(id: number): { addedMastery: boolean } | null {
    if (!deck.meta.isMistakeDeck || !Storage.isWrongId(id)) return null;
    const addedMastery = !Storage.getMasteredIds().includes(id);
    if (addedMastery) Storage.addMasteredId(id);
    Storage.removeWrongId(id);
    return { addedMastery };
}

function markPractice(isKnown: boolean): void {
    const item = getCurrentItem();
    if (!item || deck.completed || deck.busy || deck.meta.isDueDeck) return;

    deck.lastRating = null;
    deck.grades.set(item.id, isKnown ? "known" : "again");
    if (isKnown) {
        if (!clearRememberedMistake(item.id)) Storage.addMasteredId(item.id);
    } else {
        Storage.addWrongId(item.id);
    }
    const legacyReview = Storage.getReviewSchedule()[String(item.id)];
    if (!legacyReview || legacyReview.due <= Date.now()) {
        Storage.scheduleReview(item.id, isKnown);
    }

    countStudyActivity(item.id);
    advanceOrFinish(isKnown ? "known" : "again", "is-enter-rise");
}

function showRatingError(message: string): void {
    const note = byId("fc-rating-note");
    if (note) note.textContent = message;
}

export async function markCard(rating: Grade): Promise<void> {
    const item = getCurrentItem();
    if (!item || deck.completed || !deck.flipped || deck.busy) return;
    const session = deck.items;
    deck.busy = true;
    let receipt: ReviewReceipt | null;
    try {
        const { reviewId } = readCard(item);
        receipt = await saveRating(item, Storage.getActiveUserId(), reviewId, rating);
    } catch {
        showRatingError("Không thể lưu đánh giá. Hãy kiểm tra dung lượng lưu trữ và thử lại.");
        return;
    } finally {
        if (session === deck.items) deck.busy = false;
    }
    if (session !== deck.items) return;
    if (!receipt) {
        if (deck.meta.isDueDeck && !getDueFlashcards([item]).length) advanceOrFinish();
        else renderRatings();
        return;
    }
    const remembered = rating === Rating.Good || rating === Rating.Easy;
    const removedMistake = remembered ? clearRememberedMistake(item.id) : null;
    deck.lastRating = { receipt, index: deck.index, removedMistake };
    countStudyActivity(item.id);
    deck.grades.set(item.id, rating === Rating.Again ? "again" : "known");
    advanceOrFinish(rating === Rating.Again ? "again" : "known", "is-enter-rise");
}

export async function undoLastRating(): Promise<void> {
    if (!deck.lastRating || deck.busy) return;
    const session = deck.items;
    const { receipt, index, removedMistake } = deck.lastRating;
    deck.busy = true;
    let undone: boolean;
    try {
        undone = await undoRating(receipt);
    } catch {
        showRatingError("Không thể hoàn tác đánh giá.");
        return;
    } finally {
        if (session === deck.items) deck.busy = false;
    }
    if (session !== deck.items) return;
    deck.lastRating = null;
    if (!undone) {
        renderDeck();
        showRatingError("Lịch ôn đã thay đổi ở phiên khác.");
        return;
    }
    const id = deck.items[index].id;
    if (removedMistake) {
        Storage.addWrongId(id);
        if (removedMistake.addedMastery) Storage.removeMasteredId(id);
    }
    deck.grades.delete(id);
    deck.completed = false;
    deck.index = index;
    deck.flipped = true;
    transitionToCard("is-enter-prev", null);
}

export function prevCard(): void {
    if (deck.busy || deck.meta.isDueDeck) return;
    if (deck.completed) {
        deck.completed = false;
        deck.index = Math.max(0, deck.items.length - 1);
        deck.flipped = false;
        transitionToCard("is-enter-prev", null);
        return;
    }
    if (deck.index <= 0) return;
    spawnOutgoingGhost("prev");
    deck.index -= 1;
    deck.flipped = false;
    transitionToCard("is-enter-prev", null);
    if (deck.autoSpeak) speakCurrentWord(false);
}

export function nextCard(): void {
    if (deck.busy || deck.meta.isDueDeck) return;
    if (deck.completed) return;
    advanceOrFinish("next", "is-enter-next");
}

export function shuffleDeck(): void {
    if (deck.busy || deck.meta.isDueDeck) return;
    if (deck.items.length <= 1) return;
    spawnOutgoingGhost("shuffle");
    deck.lastRating = null;
    deck.items = Engine.shuffle(deck.items.slice());
    deck.index = 0;
    deck.flipped = false;
    deck.completed = false;
    transitionToCard("is-enter-shuffle", null);
    if (deck.autoSpeak) speakCurrentWord(false);
}

export function restartDeck(): void {
    if (deck.busy || deck.meta.isDueDeck) return;
    spawnOutgoingGhost("prev");
    deck.lastRating = null;
    deck.items = deck.allItems.slice();
    deck.index = 0;
    deck.flipped = false;
    deck.grades.clear();
    deck.completed = false;
    transitionToCard("is-enter-prev", null);
    if (deck.autoSpeak) speakCurrentWord(false);
}

export function toggleFrontReading(): void {
    deck.showFrontReading = !deck.showFrontReading;
    renderDeck();
}

export function toggleAutoSpeak(): void {
    deck.autoSpeak = !deck.autoSpeak;
    renderDeck();
    if (deck.autoSpeak && !deck.completed) {
        speakCurrentWord(false);
    }
}

export function startLinkedQuiz(): void {
    if (!deck.meta.unitId || !externalCallbacks) return;
    if (deck.meta.part) {
        externalCallbacks.onStartBatchQuiz(deck.meta.unitId, deck.meta.part);
    } else {
        externalCallbacks.onStartUnitAllQuiz(deck.meta.unitId);
    }
}

export function closeFlashcard(): void {
    const vp = byId("fc-card-viewport");
    vp?.querySelectorAll(".fc-card-ghost").forEach((el) => el.remove());
    if (externalCallbacks) {
        externalCallbacks.onBackHome();
    } else {
        showScreen("selection-screen");
    }
}

function setupCardSwipe(card: HTMLElement): void {
    let start: { id: number; x: number; y: number; threshold: number; item: VocabItem } | null = null;
    let moved = false;
    let returning: Animation | undefined;

    function canGrade(dx: number, dy: number, threshold: number): boolean {
        return Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.3;
    }

    card.addEventListener("pointerdown", (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        moved = false;
        const item = getCurrentItem();
        if (!item || deck.completed || (event.target as Element).closest("[data-fc-noflip]")) return;
        if (event.pointerType === "mouse") {
            event.preventDefault();
            card.focus({ preventScroll: true });
        }
        returning?.cancel();
        start = {
            id: event.pointerId, x: event.clientX, y: event.clientY, item,
            threshold: Math.min(100, Math.max(46, card.offsetWidth * 0.18))
        };
        card.setPointerCapture(event.pointerId);
    });

    function finish(event?: PointerEvent): void {
        if (!start || (event && start.id !== event.pointerId)) return;
        const { id, item, x, y, threshold } = start;
        start = null;
        if (card.hasPointerCapture(id)) card.releasePointerCapture(id);
        const dx = event ? event.clientX - x : 0;
        const dy = event ? event.clientY - y : 0;
        const released = card.style.transform;
        const grade = !deck.busy && (!deck.meta.isDueDeck || deck.flipped) && event?.type === "pointerup" && item === getCurrentItem() &&
            card.getClientRects().length > 0 && canGrade(dx, dy, threshold);
        if (grade) {
            moved = true;
            if (deck.meta.isDueDeck) void markCard(dx > 0 ? Rating.Good : Rating.Again);
            else markPractice(dx > 0);
        } else if (released && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            returning = card.animate([{ transform: released }, { transform: "none" }], {
                duration: 160, easing: "ease-out"
            });
        }
        card.style.removeProperty("transform");
        delete card.dataset.swipe;
    }

    card.addEventListener("pointermove", (event) => {
        if (!start || start.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (!moved) {
            if (Math.hypot(dx, dy) < 9) return;
            moved = true;
            if (Math.abs(dx) <= Math.abs(dy) * 1.3) return finish();
            card.classList.remove(...ENTER_CLASSES, "is-turning");
        }
        const offset = Math.sign(dx) * Math.min(Math.abs(dx), card.offsetWidth * 0.55);
        card.style.transform = `translateX(${offset}px) rotate(${offset / card.offsetWidth * 10}deg)`;
        if (canGrade(dx, dy, start.threshold)) {
            card.dataset.swipe = dx > 0 ? "known" : "again";
        } else {
            delete card.dataset.swipe;
        }
    });
    card.addEventListener("pointerup", finish);
    card.addEventListener("pointercancel", finish);
    card.addEventListener("lostpointercapture", event => {
        // Chrome can release capture before the first mouse move while the button is still down.
        if (start?.id === event.pointerId && event.pointerType === "mouse" && (event.buttons & 1)) {
            card.setPointerCapture(event.pointerId);
            return;
        }
        finish(event);
    });
    window.addEventListener("blur", () => finish());
    // Browsers can dispatch a click after pointerup, even after a drag.
    card.addEventListener("click", (event) => {
        if (moved && event.detail > 0) event.stopPropagation();
    });
}

export function setupFlashcardListeners(callbacks: {
    onBackHome: () => void;
    onStartBatchQuiz: (unitId: string, part: string) => void;
    onStartUnitAllQuiz: (unitId: string) => void;
}): void {
    externalCallbacks = callbacks;
    if (listenersBound) return;
    listenersBound = true;

    const screen = byId("flashcard-screen");
    if (!screen) return;
    const card = byId("fc-card");
    if (card) setupCardSwipe(card);
    window.addEventListener("storage", () => {
        if (screen.classList.contains("hidden") || deck.busy || deck.completed) return;
        const item = getCurrentItem();
        if (!item) return;
        if (deck.meta.isDueDeck && !getDueFlashcards([item]).length) advanceOrFinish();
        else renderRatings();
    });

    screen.addEventListener("animationend", (event) => {
        const target = event.target as HTMLElement | null;
        if (target && target.id === "fc-card") {
            target.classList.remove(...ENTER_CLASSES);
        }
    });

    screen.addEventListener("click", (event) => {
        const el = event.target as HTMLElement;
        const audioBtn = el.closest<HTMLButtonElement>("[data-fc-audio]");
        if (audioBtn) {
            event.stopPropagation();
            const kind = audioBtn.dataset.fcAudio;
            if (kind === "slow") speakCurrentWord(true);
            else if (kind === "sentence") speakCurrentSentence();
            else speakCurrentWord(false);
            return;
        }

        const ratingBtn = el.closest<HTMLButtonElement>("[data-fc-rating]");
        if (ratingBtn) {
            void markCard(Number(ratingBtn.dataset.fcRating) as Grade);
            return;
        }

        const actionBtn = el.closest<HTMLButtonElement>("[data-fc-action]");
        if (actionBtn) {
            const act = actionBtn.dataset.fcAction;
            if (act === "close") closeFlashcard();
            else if (act === "toggle-reading") toggleFrontReading();
            else if (act === "toggle-autospeak") toggleAutoSpeak();
            else if (act === "shuffle") shuffleDeck();
            else if (act === "restart") restartDeck();
            else if (act === "undo") void undoLastRating();
            else if (act === "mark-again" || act === "mark-known") {
                if (deck.flipped && !actionBtn.closest(".hidden")) markPractice(act === "mark-known");
            }
            else if (act === "flip") flipCard();
            else if (act === "prev") prevCard();
            else if (act === "next") nextCard();
            else if (act === "start-quiz") startLinkedQuiz();
            return;
        }

        const card = el.closest("#fc-card");
        if (card && !el.closest("[data-fc-noflip]")) {
            flipCard();
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.repeat || screen.classList.contains("hidden") || deck.completed || deck.busy) return;
        if (document.querySelector("dialog[open]") || document.activeElement?.closest("header, #header-nav")) return;
        const tag = document.activeElement ? document.activeElement.tagName : "";
        if (tag === "INPUT" || tag === "TEXTAREA" || e.altKey || e.ctrlKey || e.metaKey) return;

        if (e.key === " ") {
            if (tag === "BUTTON") return;
            e.preventDefault();
            flipCard();
            return;
        }
        if (e.key === "Enter" && document.activeElement?.id === "fc-card") {
            e.preventDefault();
            flipCard();
            return;
        }
        if (["1", "2", "3", "4"].includes(e.key)) {
            e.preventDefault();
            void markCard(Number(e.key) as Grade);
            return;
        }
        if (e.key === "ArrowLeft") {
            e.preventDefault();
            prevCard();
            return;
        }
        if (e.key === "ArrowRight") {
            e.preventDefault();
            nextCard();
            return;
        }
        if (e.key === "r" || e.key === "R") {
            e.preventDefault();
            speakCurrentWord(false);
            return;
        }
        if (e.key === "s" || e.key === "S") {
            e.preventDefault();
            speakCurrentWord(true);
        }
    });
}
