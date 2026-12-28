import { speakSpecific } from "./audio";
import * as Engine from "./quiz-engine";
import { escapeHtml, getCurrentLevelMeta, getCurrentLevelVocab, showScreen, state } from "./state";
import * as Storage from "./storage";
import type { VocabItem } from "./types";

let bound = false;

export function openMistakeBank(): void {
    state.mistakeSearchQuery = "";
    const searchInput = document.getElementById("mistake-search-input") as HTMLInputElement | null;
    if (searchInput) searchInput.value = "";
    showScreen("mistake-bank-screen");
    window.scrollTo(0, 0);
    renderMistakeBankList();
}

export function renderMistakeBankList(): void {
    const levelVocabIds = new Set(getCurrentLevelVocab().map((v) => v.id));
    const meta = getCurrentLevelMeta();
    const wrongIds = Storage.getWrongIds().filter((id) => levelVocabIds.has(id));
    const items = wrongIds
        .map((id) => state.vocabById.get(id))
        .filter((v): v is VocabItem => Boolean(v));

    const countBadge = document.getElementById("mistake-page-count");
    const startAllBtn = document.getElementById("mistake-page-start-btn") as HTMLButtonElement | null;
    const flashcardBtn = document.getElementById("mistake-page-flashcard-btn") as HTMLButtonElement | null;
    const clearAllBtn = document.getElementById("mistake-page-clear-btn") as HTMLButtonElement | null;
    const listEl = document.getElementById("mistake-bank-list");
    const emptyEl = document.getElementById("mistake-bank-empty");

    if (countBadge) countBadge.textContent = `${items.length} từ (${meta.code})`;
    if (startAllBtn) startAllBtn.disabled = items.length === 0;
    if (flashcardBtn) flashcardBtn.disabled = items.length === 0;
    if (clearAllBtn) clearAllBtn.disabled = items.length === 0;

    if (!listEl || !emptyEl) return;

    if (items.length === 0) {
        listEl.innerHTML = "";
        emptyEl.classList.remove("hidden");
        return;
    }

    emptyEl.classList.add("hidden");
    const qNorm = Engine.normalizeVi(state.mistakeSearchQuery);
    const filtered = qNorm
        ? items.filter(
              (item) =>
                  item.word.toLowerCase().includes(state.mistakeSearchQuery.toLowerCase()) ||
                  item.reading.includes(state.mistakeSearchQuery) ||
                  Engine.normalizeVi(item.meaning).includes(qNorm)
          )
        : items;

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="text-center py-8 text-sm text-slate-500">Không tìm thấy từ nào khớp với "${escapeHtml(state.mistakeSearchQuery)}".</div>`;
        return;
    }

    listEl.innerHTML = filtered
        .map((item) => {
            const speakText = Engine.getPrimaryReading(item.reading) || item.word;
            return `
            <div class="p-4 rounded-xl bg-white border border-slate-200 hover:border-slate-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="text-xs font-mono bg-slate-100 text-slate-600 px-2 py-0.5 rounded">#${String(item.id).padStart(3, "0")}</span>
                        <span class="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">${escapeHtml(item.unitCode)}</span>
                        <span class="jp-text text-lg font-bold text-slate-900">${escapeHtml(item.word)}</span>
                        <span class="jp-text text-sm font-semibold text-emerald-700">【${escapeHtml(item.reading)}】</span>
                    </div>
                    <div class="text-sm text-slate-700 font-medium">${escapeHtml(item.meaning)}</div>
                    <div class="text-xs text-slate-500 jp-text">${escapeHtml(Engine.fillBlank(item.sentence, item.word))}</div>
                </div>
                <div class="flex items-center space-x-2 shrink-0">
                    <button type="button" data-mistake-speak="${escapeHtml(speakText)}"
                        title="Nghe phát âm"
                        class="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition">
                        🔊 Nghe
                    </button>
                    <button type="button" data-mistake-remove="${item.id}"
                        class="px-3 py-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold transition">
                        ✓ Đã thuộc
                    </button>
                </div>
            </div>
        `;
        })
        .join("");
}

export function removeFromMistakeBank(id: number): void {
    Storage.removeWrongId(id);
    renderMistakeBankList();
}

export function clearAllMistakeBank(): void {
    const levelVocabIds = new Set(getCurrentLevelVocab().map((v) => v.id));
    const meta = getCurrentLevelMeta();
    const levelWrongIds = Storage.getWrongIds().filter((id) => levelVocabIds.has(id));
    if (levelWrongIds.length === 0) return;
    if (
        !window.confirm(
            `Bạn có chắc muốn xóa toàn bộ ${levelWrongIds.length} từ ${meta.code} khỏi Sổ tay từ sai không?`
        )
    ) {
        return;
    }
    for (const id of levelWrongIds) {
        Storage.removeWrongId(id);
    }
    renderMistakeBankList();
}

export function setupMistakeBankListeners(deps: {
    onBackHome: () => void;
    onChange: () => void;
    onStartMistakeQuiz: () => void;
    onOpenMistakeFlashcard: () => void;
}): void {
    if (bound) return;
    bound = true;

    const searchInput = document.getElementById("mistake-search-input") as HTMLInputElement | null;
    searchInput?.addEventListener("input", () => {
        state.mistakeSearchQuery = searchInput.value || "";
        renderMistakeBankList();
    });

    const screen = document.getElementById("mistake-bank-screen");
    screen?.addEventListener("click", (e) => {
        const speakBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mistake-speak]");
        if (speakBtn?.dataset.mistakeSpeak) {
            speakSpecific(speakBtn.dataset.mistakeSpeak);
            return;
        }
        const removeBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mistake-remove]");
        if (removeBtn?.dataset.mistakeRemove) {
            removeFromMistakeBank(Number(removeBtn.dataset.mistakeRemove));
            deps.onChange();
            return;
        }
        const actionBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mistake-action]");
        if (!actionBtn) return;
        const action = actionBtn.dataset.mistakeAction;
        if (action === "back") deps.onBackHome();
        else if (action === "clear-all") {
            clearAllMistakeBank();
            deps.onChange();
        } else if (action === "start-quiz") deps.onStartMistakeQuiz();
        else if (action === "open-flashcard") deps.onOpenMistakeFlashcard();
    });
}
