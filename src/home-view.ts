import * as GrammarView from "./grammar-view";
import {
    escapeHtml,
    findUnitAndBatch,
    formatShortPart,
    getCurrentLevelMeta,
    getCurrentLevelUnits,
    getCurrentLevelVocab,
    getLevelMetaById,
    getNextBatchInLevel,
    getOrderedBatchesForLevel,
    isValidManifestUnit,
    loadLevel,
    showScreen,
    state
} from "./state";
import * as Storage from "./storage";
import * as Study from "./study";
import type { LevelManifestEntry, OrderedBatchEntry, SavedActiveSession, StudyMode } from "./types";

const SHELF_INFO: Record<string, { rank: string; title: string; subtitle: string; cls: string }> = {
    n5: {
        rank: "N5",
        title: "Minna no Nihongo I",
        subtitle: "25 bài · Từ vựng & Ngữ pháp",
        cls: "n5"
    },
    n4: {
        rank: "N4",
        title: "Minna no Nihongo II",
        subtitle: "25 bài · Từ vựng & Ngữ pháp",
        cls: "n4"
    },
    n3: {
        rank: "N3",
        title: "Thư viện N3",
        subtitle: "Từ vựng & Ngữ pháp",
        cls: "n3"
    }
};

export interface HomeViewCallbacks {
    validateSavedSession: (saved: SavedActiveSession) => {
        levelMeta: LevelManifestEntry;
        unit: { code: string };
        batch: { part: string; partTitle: string };
    } | null;
    onResumeSavedSession: () => void;
    onStartGlobalRandomQuiz: (count: number) => void;
    onStartBatchQuiz: (unitId: string, part: string) => void;
    onOpenBatchPreview: (unitId: string, part: string) => void;
    onOpenBatchFlashcard: (unitId: string, part: string) => void;
    onOpenUnitFlashcard: (unitId: string) => void;
    onStartUnitAllQuiz: (unitId: string) => void;
    onOpenMistakeBank: () => void;
    onOpenMistakeFlashcard: () => void;
    onStartMistakeBankQuiz: () => void;
}

let homeCallbacks: HomeViewCallbacks | null = null;
let listenersBound = false;

const STUDY_MODE_LABELS: Record<StudyMode, string> = {
    two_step: "Luyện từ vựng (2 Bước)",
    context_fill: "Điền từ theo ngữ cảnh",
    listen_meaning: "Nghe và chọn nghĩa"
};

function closeStudyModeDetails(restoreFocus = false): void {
    const details = document.getElementById("study-mode-details") as HTMLDetailsElement | null;
    const summary = document.getElementById("study-mode-summary") as HTMLElement | null;
    if (details?.open) {
        details.open = false;
    }
    if (restoreFocus) {
        summary?.focus();
    }
}

function formatBatchMetaLine(part: string, itemCount: number): string {
    const raw = String(part || "").trim();
    const match = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (match) {
        const partLabel = match[1].trim();
        const rangeLabel = match[2].trim().replace(/\s*~\s*/g, "–");
        return `${partLabel} · ${rangeLabel} · ${itemCount} từ`;
    }
    return raw ? `${raw} · ${itemCount} từ` : `${itemCount} từ`;
}

export function setStudyMode(mode: string): void {
    state.studyMode = Storage.setStudyMode(mode);
    renderModeSwitcher();
}

export function renderContinueLoadingState(levelId?: string): void {
    const container = document.getElementById("continue-learning-card");
    if (!container) return;
    const label = (levelId || state.currentLevel || "n3").toUpperCase();
    container.innerHTML = `
        <div class="lib-resume-card is-status" role="status" aria-live="polite">
            <p class="lib-resume-status-text">⏳ Đang tải bài học <strong>JLPT ${escapeHtml(label)}</strong>...</p>
        </div>
    `;
}

export function renderContinueErrorState(message?: string): void {
    const container = document.getElementById("continue-learning-card");
    if (!container) return;
    const label = (state.currentLevel || "n3").toUpperCase();
    const text = message || `Chưa có bài học khả dụng cho JLPT ${label}.`;
    container.innerHTML = `
        <div class="lib-resume-card is-status is-error" role="status" aria-live="polite">
            <p class="lib-resume-status-text">${escapeHtml(text)}</p>
        </div>
    `;
}

export function renderLoadingState(levelId?: string): void {
    renderContinueLoadingState(levelId);
    Study.renderStudyHub({ loading: true, levelId });
    const container = document.getElementById("units-container");
    if (container) {
        const label = (levelId || state.currentLevel || "n3").toUpperCase();
        container.innerHTML = `
            <div class="lib-empty-note">
                ⏳ Đang tải dữ liệu <strong>JLPT ${escapeHtml(label)}</strong>...
            </div>
        `;
    }
}

export async function selectLevel(levelId: string): Promise<void> {
    if (!levelId || state.isLoadingLevel) return;
    if (levelId === state.currentLevel && getCurrentLevelUnits().length > 0) {
        renderHome();
        return;
    }
    renderLoadingState(levelId);
    try {
        await loadLevel(levelId);
        renderHome();
    } catch (err) {
        const msg = err instanceof Error ? err.message : "Không thể tải dữ liệu cấp độ này.";
        renderContinueErrorState(msg);
        const container = document.getElementById("units-container");
        if (container) {
            container.innerHTML = `
                <div class="lib-empty-note is-error">
                    ${escapeHtml(msg)}
                </div>
            `;
        }
    }
}

export async function selectLevelFromHeader(levelId: string): Promise<void> {
    if (!levelId) return;
    showScreen("selection-screen");
    if (levelId === state.currentLevel && getCurrentLevelUnits().length > 0) {
        renderHome();
        return;
    }
    await selectLevel(levelId);
}

export function selectN3Tab(tabName: string): void {
    state.n3SubjectTab = tabName === "grammar" ? "grammar" : "vocab";
    renderCatalogPanels();
}

function setupN3TabKeyboard(): void {
    const tabIds = ["n3-tab-vocab", "n3-tab-grammar"];
    const tabs = tabIds
        .map((id) => document.getElementById(id) as HTMLButtonElement | null)
        .filter((el): el is HTMLButtonElement => Boolean(el));

    tabs.forEach((tab, index) => {
        tab.addEventListener("keydown", (event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
            selectN3Tab(next === 1 ? "grammar" : "vocab");
            tabs[next]?.focus();
        });
    });
}

export function jumpToLibrarySection(sectionId: string): void {
    showScreen("selection-screen");
    renderLevelHeader();
    renderMistakeBanner();
    const el = document.getElementById(sectionId);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function focusGlobalSearch(): void {
    showScreen("selection-screen");
    if (state.n3SubjectTab !== "vocab") {
        state.n3SubjectTab = "vocab";
        renderCatalogPanels();
    }
    renderLevelHeader();
    renderMistakeBanner();
    const input = document.getElementById("global-search-input") as HTMLInputElement | null;
    if (input) {
        input.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => input.focus(), 120);
    }
}

export function renderHome(): void {
    showScreen("selection-screen");
    renderLevelHeader();
    renderContinueCard();
    renderGlobalStats();
    renderLevelSwitcher();
    renderModeSwitcher();
    renderMistakeBanner();
    renderUnitsList();
    Study.renderStudyHub();
    renderCatalogPanels();
}

export function renderLevelHeader(): void {
    const meta = getCurrentLevelMeta();
    const levelPill = document.getElementById("header-level-pill");
    if (levelPill) {
        levelPill.textContent = meta.code;
    }

    const headerLevelBtns = document.querySelectorAll<HTMLElement>("[data-header-level]");
    headerLevelBtns.forEach((btn) => {
        const lvlId = btn.getAttribute("data-header-level");
        const isActive = lvlId === state.currentLevel;
        btn.classList.toggle("is-active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    });
}

function getValidActiveSessionForHome() {
    const saved = Storage.getActiveSession();
    if (!saved) return null;

    if (!isValidManifestUnit(saved.levelId, saved.unitId)) {
        Storage.clearActiveSession();
        return null;
    }

    if (saved.levelId === state.currentLevel && homeCallbacks) {
        const validated = homeCallbacks.validateSavedSession(saved);
        if (!validated) {
            Storage.clearActiveSession();
            return null;
        }
        return {
            session: saved,
            levelCode: validated.levelMeta.code,
            unitCode: validated.unit.code,
            part: validated.batch.part,
            partTitle: validated.batch.partTitle || ""
        };
    }

    const lvlMeta = getLevelMetaById(saved.levelId);
    return {
        session: saved,
        levelCode: lvlMeta ? lvlMeta.code : saved.levelCode,
        unitCode: saved.unitCode,
        part: saved.part,
        partTitle: saved.partTitle || ""
    };
}

type NextRecommendation =
    | { kind: "all_completed"; entry: null; levelMeta: LevelManifestEntry; prevLabel?: string }
    | {
          kind: "next_after_completed" | "next_incomplete" | "first_batch";
          entry: OrderedBatchEntry;
          prevLabel: string;
      };

function getRecommendedNextBatchForCurrentLevel(): NextRecommendation | null {
    const ordered = getOrderedBatchesForLevel(state.currentLevel);
    if (ordered.length === 0) return null;

    const completedBatches = Storage.getCompletedBatches();
    const lastCompleted = Storage.getLastCompletedBatch();

    const newerBatch = lastCompleted && ordered.some(entry => {
        const result = Storage.getCompletedBatchRecord(
            completedBatches,
            entry.batch.batchKey,
            entry.batch.legacyBatchKey
        );
        return result && Date.parse(result.lastPlayedAt) > Date.parse(lastCompleted.completedAt);
    });
    if (lastCompleted && !newerBatch) {
        if (!isValidManifestUnit(lastCompleted.levelId, lastCompleted.unitId)) {
            Storage.clearLastCompletedBatch();
        } else if (lastCompleted.levelId === state.currentLevel) {
            const existsInLevel = findUnitAndBatch(lastCompleted.unitId, lastCompleted.part);
            if (!existsInLevel) {
                Storage.clearLastCompletedBatch();
            } else {
                const nextAfterLast = getNextBatchInLevel(
                    lastCompleted.unitId,
                    lastCompleted.part,
                    state.currentLevel
                );
                if (nextAfterLast) {
                    return {
                        kind: "next_after_completed",
                        entry: nextAfterLast,
                        prevLabel: `${existsInLevel.unit.code} · ${formatShortPart(existsInLevel.batch.part)}`
                    };
                }
                const firstIncomplete = ordered.find(
                    (e) =>
                        !Storage.getCompletedBatchRecord(
                            completedBatches,
                            e.batch.batchKey,
                            e.batch.legacyBatchKey
                        )
                );
                if (firstIncomplete) {
                    return {
                        kind: "next_incomplete",
                        entry: firstIncomplete,
                        prevLabel: `${existsInLevel.unit.code} · ${formatShortPart(existsInLevel.batch.part)}`
                    };
                }
                return {
                    kind: "all_completed",
                    entry: null,
                    levelMeta: getCurrentLevelMeta()
                };
            }
        }
    }

    let latestCompletedEntry: OrderedBatchEntry | null = null;
    let latestTimestamp = -1;
    for (const entry of ordered) {
        const rec = Storage.getCompletedBatchRecord(
            completedBatches,
            entry.batch.batchKey,
            entry.batch.legacyBatchKey
        );
        if (rec) {
            const ts = rec.lastPlayedAt ? Date.parse(rec.lastPlayedAt) : 0;
            const safeTs = Number.isNaN(ts) ? 0 : ts;
            if (safeTs >= latestTimestamp) {
                latestTimestamp = safeTs;
                latestCompletedEntry = entry;
            }
        }
    }

    if (latestCompletedEntry) {
        const nextAfterLatest = getNextBatchInLevel(
            latestCompletedEntry.unit.id,
            latestCompletedEntry.batch.part,
            state.currentLevel
        );
        if (nextAfterLatest) {
            return {
                kind: "next_after_completed",
                entry: nextAfterLatest,
                prevLabel: `${latestCompletedEntry.unit.code} · ${formatShortPart(latestCompletedEntry.batch.part)}`
            };
        }
        const firstIncomplete = ordered.find((e) => !completedBatches[e.batch.batchKey]);
        if (firstIncomplete) {
            return {
                kind: "next_incomplete",
                entry: firstIncomplete,
                prevLabel: `${latestCompletedEntry.unit.code} · ${formatShortPart(latestCompletedEntry.batch.part)}`
            };
        }
        return {
            kind: "all_completed",
            entry: null,
            levelMeta: getCurrentLevelMeta()
        };
    }

    return {
        kind: "first_batch",
        entry: ordered[0],
        prevLabel: ""
    };
}

function describeQuizStep(session: SavedActiveSession): string {
    if (session.studyMode === "context_fill") {
        return session.quizStep === 3 ? "Đang xem giải thích" : "Điền ngữ cảnh";
    }
    if (session.studyMode === "listen_meaning") {
        return session.quizStep === 3 ? "Đang xem giải thích" : "Nghe chọn nghĩa";
    }
    if (session.quizStep === 3) return "Đang xem giải thích";
    if (session.quizStep === 2) return "Bước 2 (Gõ nghĩa)";
    return "Bước 1 (Chọn đọc)";
}

function getStudyModeShortLabel(mode: StudyMode): string {
    if (mode === "context_fill") return "Ngữ cảnh";
    if (mode === "listen_meaning") return "Nghe nghĩa";
    return "2 Bước";
}

export function continueLearning(): void {
    if (state.isLoadingLevel || !homeCallbacks) return;
    if (getValidActiveSessionForHome()) {
        homeCallbacks.onResumeSavedSession();
        return;
    }
    const next = getRecommendedNextBatchForCurrentLevel();
    if (!next) return;
    if (next.kind === "all_completed") {
        homeCallbacks.onStartGlobalRandomQuiz(20);
    } else {
        homeCallbacks.onStartBatchQuiz(next.entry.unit.id, next.entry.batch.part);
    }
}

export function renderContinueCard(): void {
    const container = document.getElementById("continue-learning-card");
    if (!container) return;

    if (state.isLoadingLevel) {
        renderContinueLoadingState(state.currentLevel);
        return;
    }

    const activeInfo = getValidActiveSessionForHome();
    if (activeInfo) {
        const { session, levelCode, unitCode, part, partTitle } = activeInfo;
        const total = session.questions.length;
        const qNum = session.currentIndex + 1;
        const pct = Math.round(((session.quizStep === 3 ? qNum : session.currentIndex) / total) * 100);
        const modeText = getStudyModeShortLabel(session.studyMode);
        const stepText = describeQuizStep(session);
        const shortPart = formatShortPart(part);
        const lessonTitle = partTitle
            ? `${levelCode} · ${unitCode} · ${shortPart} — ${partTitle}`
            : `${levelCode} · ${unitCode} · ${part}`;

        container.innerHTML = `
            <div class="lib-resume-card is-in-progress">
                <div class="lib-resume-main">
                    <div class="lib-resume-copy">
                        <div class="lib-resume-badges">
                            <span class="lib-resume-pill is-live">Đang học · Câu ${qNum}/${total}</span>
                            <span class="lib-resume-score">✓ ${session.correctCount} · ✕ ${session.wrongCount}</span>
                        </div>
                        <p class="lib-resume-heading">${escapeHtml(lessonTitle)}</p>
                        <p class="lib-resume-meta">
                            ${escapeHtml(part)} · ${escapeHtml(modeText)} (${escapeHtml(stepText)})
                        </p>
                        <div class="lib-resume-track" aria-hidden="true">
                            <div class="lib-resume-fill" style="width: ${pct}%"></div>
                        </div>
                    </div>
                    <div class="lib-resume-cta-col">
                        <button id="continue-learning-btn" type="button" data-resume-action="resume" class="lib-resume">
                            <span class="lib-resume-label">Học tiếp</span>
                            <span class="lib-resume-arrow" aria-hidden="true">→</span>
                        </button>
                    </div>
                </div>
            </div>
        `;
        return;
    }

    const recommendation = getRecommendedNextBatchForCurrentLevel();
    if (!recommendation) {
        const meta = getCurrentLevelMeta();
        container.innerHTML = `
            <div class="lib-resume-card is-status" role="status" aria-live="polite">
                <p class="lib-resume-status-text">Chưa có bài học khả dụng cho <strong>JLPT ${escapeHtml(meta.code)}</strong>.</p>
            </div>
        `;
        return;
    }

    if (recommendation.kind === "all_completed") {
        const lvlCode = recommendation.levelMeta.code;
        container.innerHTML = `
            <div class="lib-resume-card is-completed">
                <div class="lib-resume-main">
                    <div class="lib-resume-copy">
                        <div class="lib-resume-badges">
                            <span class="lib-resume-pill is-done">🏆 Hoàn thành ${escapeHtml(lvlCode)}</span>
                        </div>
                        <p class="lib-resume-heading">Đã hoàn thành toàn bộ cấp độ JLPT ${escapeHtml(lvlCode)}</p>
                        <p class="lib-resume-meta">Làm lượt ôn ngẫu nhiên 20 từ trên toàn bộ giáo trình để giữ trí nhớ.</p>
                    </div>
                    <div class="lib-resume-cta-col">
                        <button id="continue-learning-btn" type="button" data-resume-action="random-20" class="lib-resume">
                            <span class="lib-resume-label">Ôn tổng hợp</span>
                            <span class="lib-resume-arrow" aria-hidden="true">→</span>
                        </button>
                    </div>
                </div>
            </div>
        `;
        return;
    }

    const { entry, kind, prevLabel } = recommendation;
    const shortPart = formatShortPart(entry.batch.part);
    const isFirst = kind === "first_batch";
    const ctaLabel = isFirst ? "Bắt đầu học" : "Học tiếp";
    const statusPill = isFirst ? "Chặng đầu tiên" : "Chặng tiếp theo";
    const topicTitle = entry.batch.partTitle || entry.unit.title;
    const lessonHeading = `${entry.levelMeta.code} · ${entry.unit.code} · ${shortPart} — ${topicTitle}`;
    const detailText = prevLabel
        ? `Vừa xong ${prevLabel} · ${entry.batch.items.length} từ trong chặng này`
        : `${entry.unit.title} · ${entry.batch.items.length} từ trong chặng đầu tiên`;

    container.innerHTML = `
        <div class="lib-resume-card">
            <div class="lib-resume-main">
                <div class="lib-resume-copy">
                    <div class="lib-resume-badges">
                        <span class="lib-resume-pill">${escapeHtml(statusPill)}</span>
                        <span class="lib-resume-score">${entry.batch.items.length} từ</span>
                    </div>
                    <p class="lib-resume-heading">${escapeHtml(lessonHeading)}</p>
                    <p class="lib-resume-meta">${escapeHtml(detailText)}</p>
                </div>
                <div class="lib-resume-cta-col">
                    <button id="continue-learning-btn" type="button"
                        data-resume-action="start-batch"
                        data-unit-id="${escapeHtml(entry.unit.id)}"
                        data-batch-part="${escapeHtml(entry.batch.part)}"
                        class="lib-resume">
                        <span class="lib-resume-label">${escapeHtml(ctaLabel)}</span>
                        <span class="lib-resume-arrow" aria-hidden="true">→</span>
                    </button>
                </div>
            </div>
            <div class="lib-resume-secondary-row">
                <button type="button"
                    data-resume-action="preview-batch"
                    data-unit-id="${escapeHtml(entry.unit.id)}"
                    data-batch-part="${escapeHtml(entry.batch.part)}"
                    class="lib-resume-secondary">
                    Xem trước
                </button>
                <button type="button"
                    data-resume-action="flashcard-batch"
                    data-unit-id="${escapeHtml(entry.unit.id)}"
                    data-batch-part="${escapeHtml(entry.batch.part)}"
                    class="lib-resume-secondary">
                    Lật thẻ
                </button>
            </div>
        </div>
    `;
}

export function renderGlobalStats(): void {
    const levelVocab = getCurrentLevelVocab();
    const levelUnits = getCurrentLevelUnits();
    const meta = getCurrentLevelMeta();
    const masteredSet = new Set(Storage.getMasteredIds());
    const completedBatches = Storage.getCompletedBatches();

    const total = levelVocab.length;
    const mastered = levelVocab.filter((v) => masteredSet.has(v.id)).length;
    const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;

    let totalBatches = 0;
    let doneBatches = 0;
    for (const u of levelUnits) {
        for (const b of u.batches || []) {
            totalBatches += 1;
            if (Storage.getCompletedBatchRecord(completedBatches, b.batchKey, b.legacyBatchKey)) {
                doneBatches += 1;
            }
        }
    }

    const statsEl = document.getElementById("lib-progress-summary");
    if (statsEl) {
        statsEl.textContent = `${meta.code}: Đã nắm ${mastered}/${total} từ (${pct}%) · ${doneBatches}/${totalBatches} chặng`;
    }
}

export function renderLevelSwitcher(): void {
    const container = document.getElementById("level-switcher");
    if (!container) return;

    container.innerHTML = state.levels
        .map((lvl) => {
            const isActive = lvl.id === state.currentLevel;
            const info = SHELF_INFO[lvl.id] || {
                rank: lvl.code,
                title: lvl.name,
                subtitle: lvl.subtitle || `${(lvl.units || []).length} bài`,
                cls: "n3"
            };
            const fullTitle = `${info.title} · ${info.subtitle}`;

            return `
                <button type="button"
                    class="lib-level-pill ${info.cls}${isActive ? " is-active" : ""}"
                    data-level="${escapeHtml(lvl.id)}"
                    aria-pressed="${isActive ? "true" : "false"}"
                    title="${escapeHtml(fullTitle)}">
                    ${escapeHtml(info.rank)}
                </button>
            `;
        })
        .join("");
}

export function renderModeSwitcher(): void {
    const modes: StudyMode[] = ["two_step", "context_fill", "listen_meaning"];
    const currentLabel = document.getElementById("study-mode-current-label");
    if (currentLabel) {
        currentLabel.textContent = STUDY_MODE_LABELS[state.studyMode] || STUDY_MODE_LABELS.two_step;
    }

    for (const mode of modes) {
        const btn = document.getElementById(`mode-btn-${mode}`);
        const badge = document.getElementById(`mode-badge-${mode}`);
        const isSelected = state.studyMode === mode;
        if (btn) {
            btn.classList.toggle("is-selected", isSelected);
            btn.setAttribute("aria-pressed", String(isSelected));
        }
        if (badge) {
            badge.classList.toggle("hidden", !isSelected);
        }
    }
}

export function renderMistakeBanner(): void {
    const levelVocabIds = new Set(getCurrentLevelVocab().map((v) => v.id));
    const wrongIds = Storage.getWrongIds().filter((id) => levelVocabIds.has(id));
    const count = wrongIds.length;
    const meta = getCurrentLevelMeta();

    const headerMistakeCount = document.getElementById("header-mistake-count");
    if (headerMistakeCount) {
        headerMistakeCount.textContent = String(count);
        headerMistakeCount.classList.toggle("hidden", count === 0);
    }

    const reviewBadge = document.getElementById("nav-review-badge");
    if (reviewBadge) {
        reviewBadge.textContent = String(count);
        reviewBadge.classList.toggle("hidden", count === 0);
    }

    const countEl = document.getElementById("mistake-banner-count");
    const descEl = document.getElementById("mistake-banner-desc");
    const actionsEl = document.getElementById("mistake-banner-actions");
    const startBtn = document.getElementById("mistake-banner-start-btn") as HTMLButtonElement | null;
    const flashcardBtn = document.getElementById(
        "mistake-banner-flashcard-btn"
    ) as HTMLButtonElement | null;
    const cardEl = document.getElementById("mistake-banner-card");

    if (!cardEl) return;

    cardEl.classList.toggle("has-mistakes", count > 0);
    if (countEl) {
        countEl.textContent = `${count} từ (${meta.code})`;
        countEl.classList.toggle("has-count", count > 0);
    }
    if (descEl) {
        descEl.textContent =
            count > 0
                ? `Bạn có ${count} từ ${meta.code} làm sai cần ôn để tự động xóa khỏi sổ tay.`
                : `Chưa có từ sai nào ở ${meta.code}. Từ làm sai sẽ tự lưu tại đây.`;
    }
    if (actionsEl) {
        actionsEl.classList.toggle("hidden", count === 0);
    }
    if (startBtn) startBtn.disabled = count === 0;
    if (flashcardBtn) flashcardBtn.disabled = count === 0;
}

export function renderCatalogPanels(): void {
    const meta = getCurrentLevelMeta();
    const hasGrammar = ["n5", "n4", "n3"].includes(state.currentLevel);
    const showGrammar = hasGrammar && state.n3SubjectTab === "grammar";

    const headingEl = document.getElementById("catalog-heading");
    const countEl = document.getElementById("catalog-count");
    const tabsBar = document.getElementById("n3-subject-tabs");
    const vocabTab = document.getElementById("n3-tab-vocab");
    const grammarTab = document.getElementById("n3-tab-grammar");
    const vocabPanel = document.getElementById("lib-vocab-panel");
    const grammarPanel = document.getElementById("lib-grammar-panel");

    if (headingEl) {
        headingEl.textContent = `Mục lục ${meta.code}`;
    }

    if (tabsBar) {
        tabsBar.hidden = !hasGrammar;
        tabsBar.classList.toggle("hidden", !hasGrammar);
        tabsBar.setAttribute("aria-label", `Nội dung ${meta.code}`);
    }

    if (vocabTab) {
        vocabTab.setAttribute("aria-selected", String(!showGrammar));
        vocabTab.tabIndex = !showGrammar ? 0 : -1;
    }
    if (grammarTab) {
        grammarTab.setAttribute("aria-selected", String(showGrammar));
        grammarTab.tabIndex = showGrammar ? 0 : -1;
    }

    if (vocabPanel) {
        vocabPanel.hidden = showGrammar;
        vocabPanel.classList.toggle("hidden", showGrammar);
    }
    if (grammarPanel) {
        grammarPanel.hidden = !showGrammar;
        grammarPanel.classList.toggle("hidden", !showGrammar);
    }

    if (showGrammar) {
        if (countEl) {
            const cachedCount = GrammarView.getGrammarCount(state.currentLevel);
            countEl.textContent =
                cachedCount !== null ? `${cachedCount} bài ngữ pháp` : `Ngữ pháp ${meta.code}`;
        }
        void GrammarView.renderGrammarSection(state.currentLevel, Study.explainMistake);
    } else {
        const levelUnits = getCurrentLevelUnits();
        const levelVocab = getCurrentLevelVocab();
        if (countEl) {
            const unitLabel = state.currentLevel === "n3" ? "unit" : "bài học";
            countEl.textContent = `${levelUnits.length} ${unitLabel} · ${levelVocab.length} từ`;
        }
    }
}

function getDefaultOpenUnitId(
    levelUnits: Array<{ id: string }>,
    activeSession: SavedActiveSession | null
): string | null {
    if (!levelUnits || levelUnits.length === 0) return null;
    if (activeSession && activeSession.levelId === state.currentLevel) {
        const found = levelUnits.find((u) => u.id === activeSession.unitId);
        if (found) return found.id;
    }
    const rec = getRecommendedNextBatchForCurrentLevel();
    if (rec && rec.entry && rec.entry.unit) {
        return rec.entry.unit.id;
    }
    return levelUnits[0].id;
}

export function renderUnitsList(): void {
    const container = document.getElementById("units-container");
    if (!container) return;

    const levelUnits = getCurrentLevelUnits();
    const meta = getCurrentLevelMeta();

    if (levelUnits.length === 0) {
        container.innerHTML = `
            <div class="lib-empty-note">
                Chưa có bài học nào cho <strong>${escapeHtml(meta.name)}</strong>.
            </div>
        `;
        return;
    }

    const masteredSet = new Set(Storage.getMasteredIds());
    const completedBatches = Storage.getCompletedBatches();
    const activeSession = Storage.getActiveSession();
    const defaultOpenId = getDefaultOpenUnitId(levelUnits, activeSession);

    container.innerHTML = levelUnits
        .map((unit) => {
            const totalItems = unit.items.length;
            const masteredInUnit = unit.items.filter((i) => masteredSet.has(i.id)).length;
            const masteryPct = totalItems > 0 ? Math.round((masteredInUnit / totalItems) * 100) : 0;
            const isOpen = unit.id === defaultOpenId;

            const batchesHtml = unit.batches
                .map((batch) => {
                    const record = Storage.getCompletedBatchRecord(
                        completedBatches,
                        batch.batchKey,
                        batch.legacyBatchKey
                    );
                    const isActiveBatch = Boolean(
                        activeSession &&
                            activeSession.unitId === unit.id &&
                            activeSession.part === batch.part
                    );

                    let statusBadgeHtml = "";
                    if (isActiveBatch && activeSession) {
                        statusBadgeHtml = `<span class="lib-batch-badge is-active">Đang học ${activeSession.currentIndex + 1}/${activeSession.questions.length}</span>`;
                    } else if (record) {
                        statusBadgeHtml = `<span class="lib-batch-badge is-done">✓ ${record.bestPct}%</span>`;
                    }
                    const metaLine = formatBatchMetaLine(batch.part, batch.items.length);

                    return `
                        <div class="lib-batch-card ${isActiveBatch ? "is-active" : record ? "is-done" : ""}">
                            <div class="lib-batch-head">
                                <div class="lib-batch-title-row">
                                    <div class="lib-batch-title">
                                        ${escapeHtml(batch.partTitle || batch.part || "Nhóm từ vựng")}
                                    </div>
                                    ${statusBadgeHtml}
                                </div>
                                <div class="lib-batch-meta">${escapeHtml(metaLine)}</div>
                            </div>
                            <div class="lib-batch-actions">
                                <button type="button"
                                    data-unit-action="quiz-batch"
                                    data-unit-id="${escapeHtml(unit.id)}"
                                    data-batch-part="${escapeHtml(batch.part)}"
                                    class="lib-btn-primary lib-batch-primary">
                                    Làm bài
                                </button>
                                <button type="button"
                                    data-unit-action="preview"
                                    data-unit-id="${escapeHtml(unit.id)}"
                                    data-batch-part="${escapeHtml(batch.part)}"
                                    class="lib-btn-text">
                                    Xem từ
                                </button>
                                <button type="button"
                                    data-unit-action="flashcard-batch"
                                    data-unit-id="${escapeHtml(unit.id)}"
                                    data-batch-part="${escapeHtml(batch.part)}"
                                    class="lib-btn-text">
                                    Lật thẻ
                                </button>
                            </div>
                        </div>
                    `;
                })
                .join("");

            return `
                <details id="unit-card-${escapeHtml(unit.id)}" class="lib-unit scroll-mt-24" ${isOpen ? "open" : ""}>
                    <summary class="lib-unit-summary">
                        <small class="lib-unit-code">${escapeHtml(unit.code)}</small>
                        <span class="lib-unit-title jp-text">${escapeHtml(unit.title)}</span>
                        <span class="lib-unit-progress">${masteredInUnit}/${totalItems} (${masteryPct}%)</span>
                    </summary>
                    <div class="lib-unit-body">
                        <div class="lib-unit-bar-row">
                            <span class="lib-unit-range">Từ ${escapeHtml(unit.range)} · ${totalItems} từ</span>
                            <div class="lib-unit-track" aria-hidden="true">
                                <div class="lib-unit-fill" style="width: ${masteryPct}%"></div>
                            </div>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            ${batchesHtml}
                        </div>
                        ${Study.readingMarkup(unit)}
                        <div class="lib-unit-footer">
                            <button type="button"
                                data-unit-action="flashcard-unit"
                                data-unit-id="${escapeHtml(unit.id)}"
                                class="lib-btn-outline"${totalItems ? "" : " disabled"}>
                                🃏 Flashcard cả bài
                            </button>
                            <button type="button" data-dictation-unit="${escapeHtml(unit.id)}" class="lib-btn-outline"${totalItems ? "" : " disabled"}>
                                Nghe và gõ chính tả
                            </button>
                            <button type="button"
                                data-unit-action="quiz-unit"
                                data-unit-id="${escapeHtml(unit.id)}"
                                class="lib-btn-unit-all">
                                <span>Ôn toàn bộ ${escapeHtml(unit.code)} (${totalItems} từ)</span>
                                <span aria-hidden="true">→</span>
                            </button>
                        </div>
                    </div>
                </details>
            `;
        })
        .join("");
}

export function setupHomeViewListeners(callbacks: HomeViewCallbacks): void {
    homeCallbacks = callbacks;
    if (listenersBound) return;
    listenersBound = true;

    setupN3TabKeyboard();

    document.getElementById("n3-tab-vocab")?.addEventListener("click", () => selectN3Tab("vocab"));
    document.getElementById("n3-tab-grammar")?.addEventListener("click", () => selectN3Tab("grammar"));

    const pickMode = (mode: StudyMode): void => {
        setStudyMode(mode);
        closeStudyModeDetails(true);
    };
    document.getElementById("mode-btn-two_step")?.addEventListener("click", () => pickMode("two_step"));
    document.getElementById("mode-btn-context_fill")?.addEventListener("click", () => pickMode("context_fill"));
    document.getElementById("mode-btn-listen_meaning")?.addEventListener("click", () => pickMode("listen_meaning"));

    const modeDetails = document.getElementById("study-mode-details") as HTMLDetailsElement | null;
    modeDetails?.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && modeDetails.open) {
            e.preventDefault();
            closeStudyModeDetails(true);
        }
    });

    document.getElementById("mistake-banner-view-btn")?.addEventListener("click", () => callbacks.onOpenMistakeBank());
    document.getElementById("mistake-banner-flashcard-btn")?.addEventListener("click", () => callbacks.onOpenMistakeFlashcard());
    document.getElementById("mistake-banner-start-btn")?.addEventListener("click", () => callbacks.onStartMistakeBankQuiz());

    document.getElementById("level-switcher")?.addEventListener("click", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-level]");
        if (btn?.dataset.level) {
            void selectLevel(btn.dataset.level);
        }
    });

    document.getElementById("continue-learning-card")?.addEventListener("click", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-resume-action]");
        if (!btn) return;
        const act = btn.dataset.resumeAction;
        const unitId = btn.dataset.unitId || "";
        const part = btn.dataset.batchPart || "";
        if (act === "resume") callbacks.onResumeSavedSession();
        else if (act === "random-20") callbacks.onStartGlobalRandomQuiz(20);
        else if (act === "start-batch" && unitId && part) callbacks.onStartBatchQuiz(unitId, part);
        else if (act === "preview-batch" && unitId && part) callbacks.onOpenBatchPreview(unitId, part);
        else if (act === "flashcard-batch" && unitId && part) callbacks.onOpenBatchFlashcard(unitId, part);
    });

    document.getElementById("units-container")?.addEventListener("click", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-unit-action]");
        if (!btn) return;
        const act = btn.dataset.unitAction;
        const unitId = btn.dataset.unitId || "";
        const part = btn.dataset.batchPart || "";
        if (act === "preview" && unitId && part) callbacks.onOpenBatchPreview(unitId, part);
        else if (act === "flashcard-batch" && unitId && part) callbacks.onOpenBatchFlashcard(unitId, part);
        else if (act === "quiz-batch" && unitId && part) callbacks.onStartBatchQuiz(unitId, part);
        else if (act === "flashcard-unit" && unitId) callbacks.onOpenUnitFlashcard(unitId);
        else if (act === "quiz-unit" && unitId) callbacks.onStartUnitAllQuiz(unitId);
    });
}
