import * as Audio from "./audio";
import { closeDictationIfOpen, startDictation } from "./dictation";
import * as Flashcard from "./flashcard";
import { getDueFlashcards } from "./fsrs-storage";
import * as Engine from "./quiz-engine";
import { escapeHtml, getCurrentLevelUnits, getCurrentLevelVocab, state } from "./state";
import * as Storage from "./storage";
import type { QuizOption, QuizQuestion, SessionMeta, UnitData, VocabItem } from "./types";
import { UNIT_READINGS } from "./unit-readings";

interface MiniExamState {
    questions: QuizQuestion[];
    picks: Array<number | undefined>;
    end: number;
    done: boolean;
    levelId: string;
    levelCode: string;
    poolLabel: string;
}

const answeredReadings = new Set<string>();
let activeReadingStopBtn: HTMLButtonElement | null = null;
let exam: MiniExamState | null = null;
let examInterval: ReturnType<typeof setInterval> | null = null;
let examDialog: HTMLDialogElement | null = null;
let midnightTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;

let studyCallbacks: {
    onLaunchQuiz: (items: VocabItem[], meta: SessionMeta) => void;
    onRefreshHomeStats: () => void;
    onRefreshProgress: () => void;
} | null = null;

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
}

export function explainMistake(sentence: string, chosen: string, correct: string): void {
    const detail = [
        "Giải thích lỗi trong 1–2 câu tiếng Việt.",
        "Đề: " + sentence,
        "Trả lời: " + chosen,
        "Đáp án: " + correct
    ].join("\n");
    document.dispatchEvent(new CustomEvent("mimi-explain", { detail }));
}

function stripPassageMarkup(passage: string): string {
    return String(passage || "").replace(/\[([^|\]]+)\|[^\]]+\]/g, "$1");
}

function learnedIds(): Set<number> {
    return new Set([...Storage.getMasteredIds(), ...Storage.getWrongIds()]);
}

export function dueItems(): VocabItem[] {
    const schedule = Storage.getReviewSchedule();
    const known = learnedIds();
    const now = Date.now();
    return getCurrentLevelVocab().filter((item) => {
        const review = schedule[String(item.id)];
        return review ? review.due <= now : known.has(item.id);
    });
}

function studiedPool(): VocabItem[] {
    const known = learnedIds();
    return getCurrentLevelUnits()
        .filter((unit) => unit.items.some((item) => known.has(item.id)))
        .flatMap((unit) => unit.items);
}

export function savedVocab(): VocabItem[] {
    const ids = new Set(Storage.getSavedVocabIds());
    return getCurrentLevelVocab().filter((item) => ids.has(Number(item.id)));
}

export function closeStudyDialogsOnAccountChange(): void {
    answeredReadings.clear();
    if (examInterval) {
        clearInterval(examInterval);
        examInterval = null;
    }
    exam = null;
    if (examDialog?.open) examDialog.close();
    const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
    if (savedDialog?.open) savedDialog.close();
    closeDictationIfOpen();
}

export function renderStreak(): void {
    studyCallbacks?.onRefreshProgress();
    const stats = Storage.getStreakStats();

    const currentEl = byId("header-streak-count");
    if (currentEl) currentEl.textContent = `${stats.currentStreak} ngày`;

    const streak = document.querySelector<HTMLElement>(".home-streak");
    if (streak) streak.hidden = !stats.currentStreak;

    const message = byId("home-goal-note");
    if (message) {
        message.textContent = stats.goalMetToday
            ? "おめでとう！ Bạn đã đạt mục tiêu hôm nay."
            : stats.todayCount
                ? "Còn " + (stats.dailyGoal - stats.todayCount) + " lượt nữa là bạn đạt mục tiêu hôm nay."
                : "Cùng bắt đầu " + stats.dailyGoal + " lượt học hôm nay nhé!";
    }

    const bestEl = byId("streak-best");
    if (bestEl) bestEl.textContent = `${stats.longestStreak} ngày`;

    const noteEl = byId("streak-note");
    if (noteEl) {
        noteEl.textContent = `${stats.todayCount} / ${stats.dailyGoal} lượt`;
        noteEl.classList.toggle("is-done", stats.goalMetToday);
    }

    const goalFill = byId("daily-goal-fill");
    if (goalFill) {
        goalFill.style.width = `${stats.goalProgressPct}%`;
    }

    const goalButtonsWrap = byId("daily-goal-options");
    if (goalButtonsWrap) {
        goalButtonsWrap.innerHTML = Storage.VALID_DAILY_GOALS.map((g) => {
            const isSelected = g === stats.dailyGoal;
            return `<button type="button" class="streak-goal-chip${isSelected ? " is-selected" : ""}" data-goal-value="${g}" aria-pressed="${isSelected}">${g}</button>`;
        }).join("");
    }

    const weekStrip = byId("streak-week-strip");
    if (weekStrip && stats.last7Days.length > 0) {
        weekStrip.innerHTML = stats.last7Days
            .map((day) => {
                const cls = [
                    "streak-day",
                    day.studied ? "is-studied" : "",
                    day.goalMet ? "is-goal-met" : "",
                    day.isToday ? "is-today" : ""
                ]
                    .filter(Boolean)
                    .join(" ");
                const dotSymbol = day.goalMet ? "★" : day.studied ? "✓" : "·";
                return `<div class="${cls}" title="${day.dateKey}: ${day.count} lượt học">
                <span class="streak-day-dot" aria-hidden="true">${dotSymbol}</span>
                <small class="streak-day-label">${escapeHtml(day.dayLabel)}</small>
            </div>`;
            })
            .join("");
    }
}

function renderDailyWord(vocab: VocabItem[]): void {
    const panel = byId("daily-word")!;
    const today = new Date();
    // March through May is spring. Keep the rotation stable within a local day.
    const season = Math.floor(((today.getMonth() + 10) % 12) / 3);
    byId("selection-screen")!.dataset.season = ["spring", "summer", "autumn", "winter"][season];
    panel.hidden = !vocab.length;
    if (!vocab.length) return;
    const item = vocab[Storage.localDay(today) % vocab.length];
    const save = byId<HTMLButtonElement>("word-save")!;
    const speak = byId<HTMLButtonElement>("word-speak")!;
    const feedback = byId("word-feedback")!;
    const saved = Storage.getSavedVocabIds().includes(item.id);
    const word = item.word || item.reading;
    byId("word-text")!.textContent = word;
    byId("word-text")!.classList.toggle("long-word", Array.from(word).length > 4);
    byId("word-reading")!.textContent = item.reading === word ? "" : item.reading;
    byId("word-meaning")!.textContent = item.meaning;
    feedback.textContent = "";
    save.setAttribute("aria-pressed", String(saved));
    save.title = saved ? "Bỏ lưu từ này" : "Lưu từ này";
    save.onclick = () => {
        const next = !Storage.getSavedVocabIds().includes(item.id);
        if (!Storage.setVocabSaved(item.id, next)) {
            feedback.textContent = "Không thể cập nhật danh sách từ đã lưu.";
            return;
        }
        renderStudyHub();
        feedback.textContent = next ? "Đã lưu từ này." : "Đã bỏ lưu từ này.";
    };
    speak.onclick = () => {
        feedback.textContent = "";
        const unavailable = () => { feedback.textContent = "Thiết bị chưa phát được giọng tiếng Nhật."; };
        Audio.speakSpecific(item.reading || word, {
            onUnsupported: unavailable, onError: unavailable, onBlocked: unavailable
        });
    };
}

let dueTimer: number | undefined;

function refreshDueFlashcards(loading = state.isLoadingLevel): void {
    window.clearTimeout(dueTimer);
    const button = byId<HTMLButtonElement>("due-flashcard");
    if (!button) return;
    const items = loading ? [] : getDueFlashcards(getCurrentLevelVocab(), new Date(), delay => {
        dueTimer = window.setTimeout(() => refreshDueFlashcards(), Math.min(delay, 2147483647));
    });
    button.disabled = loading || !items.length;
    button.textContent = `Ôn tập đến hạn (${items.length})`;
}

export function renderStudyHub(options?: { loading?: boolean; levelId?: string }): void {
    renderStreak();

    const loading = Boolean(options?.loading || state.isLoadingLevel);
    const items = loading ? [] : dueItems();
    const count = items.length;
    const level = (options?.levelId || state.currentLevel).toUpperCase();

    const dueStart = byId<HTMLButtonElement>("due-start");
    if (dueStart) {
        dueStart.disabled = loading || count === 0;
        byId("due-label")!.textContent = loading ? "Đang tải…" : count ? `${count} từ đến hạn` : "Chưa có từ đến hạn";
    }

    if (byId<HTMLDialogElement>("cards-dialog")?.open) refreshDueFlashcards(loading);

    const testTitle = byId("mini-test-title");
    if (testTitle) testTitle.textContent = `Kiểm tra ${level}`;

    const studied = loading ? [] : studiedPool();
    const allLevelVocab = loading ? [] : getCurrentLevelVocab();
    renderDailyWord(allLevelVocab);
    const hasStudiedPool = studied.length >= 10;
    const canStartTest = !loading && (hasStudiedPool || allLevelVocab.length >= 10);
    const hasActiveExam = Boolean(exam && !exam.done && exam.levelId === state.currentLevel);

    const testBtn = byId<HTMLButtonElement>("test-start");
    const testNote = byId("test-note");
    const randomFcBtn = byId<HTMLButtonElement>("nav-btn-flashcard");
    if (testBtn) {
        testBtn.disabled = !canStartTest;
        if (hasActiveExam && exam) {
            testBtn.textContent = `Tiếp tục bài ${exam.levelCode}`;
        } else {
            testBtn.textContent = "Làm bài 10 phút";
        }
    }
    if (randomFcBtn) {
        randomFcBtn.disabled = loading || allLevelVocab.length === 0;
    }
    if (testNote) {
        if (hasActiveExam && exam) {
            testNote.textContent = `Đang có đề ${exam.levelCode} tạm ẩn · Bấm để làm tiếp.`;
        } else if (loading) {
            testNote.textContent = `Đang tải từ vựng ${level}…`;
        } else if (hasStudiedPool) {
            testNote.textContent = `10 câu từ các bài ${level} bạn đã học.`;
        } else if (canStartTest) {
            testNote.textContent = `10 câu ngẫu nhiên toàn cấp ${level} (${allLevelVocab.length} từ).`;
        } else {
            testNote.textContent = `Chưa đủ từ vựng để tạo bài kiểm tra ${level}.`;
        }
    }

    const saved = loading ? [] : savedVocab();
    const savedCountEl = byId("saved-vocab-count");
    if (savedCountEl) {
        savedCountEl.textContent = loading ? "Đang tải…" : `${saved.length} từ (${level})`;
        savedCountEl.hidden = loading || saved.length === 0;
    }
    const savedOpenBtn = byId<HTMLButtonElement>("saved-vocab-open");
    if (savedOpenBtn) savedOpenBtn.disabled = loading;

    const savedHomeStartBtn = byId<HTMLButtonElement>("saved-vocab-home-start");
    if (savedHomeStartBtn) {
        savedHomeStartBtn.disabled = loading || saved.length === 0;
    }

    const savedHomeFlashcardBtn = byId<HTMLButtonElement>("saved-vocab-flashcard");
    if (savedHomeFlashcardBtn) {
        savedHomeFlashcardBtn.disabled = loading || saved.length === 0;
    }

    const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
    if (savedDialog?.open) {
        renderSavedVocab(saved);
    }
}

export function bindSaveButton(itemId: number): void {
    const id = Number(itemId);
    const button = byId<HTMLButtonElement>("save-vocab");
    const status = byId("save-vocab-status");
    if (!button || !status) return;

    const sync = () => {
        const saved = Storage.getSavedVocabIds().includes(id);
        button.setAttribute("aria-pressed", String(saved));
        status.textContent = saved ? "Đã lưu từ này." : "";
    };
    sync();
    button.onclick = () => {
        const saved = Storage.getSavedVocabIds().includes(id);
        if (!Storage.setVocabSaved(id, !saved)) {
            status.textContent = "Không thể cập nhật danh sách từ đã lưu.";
            return;
        }
        sync();
        if (saved) status.textContent = "Đã bỏ lưu từ này.";
    };
}

function renderSavedVocab(items: VocabItem[]): void {
    const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
    const savedList = byId("saved-vocab-list");
    const savedStart = byId<HTMLButtonElement>("saved-vocab-start");
    const savedDictation = byId<HTMLButtonElement>("saved-dictation-start");
    const savedFlashcard = byId<HTMLButtonElement>("saved-flashcard-start");
    if (!savedDialog) return;

    const heading = byId("saved-vocab-heading");
    const msg = byId("saved-vocab-message");
    if (heading) heading.textContent = `Từ vựng đã lưu · ${state.currentLevel.toUpperCase()}`;
    if (msg) {
        msg.textContent = items.length
            ? `${items.length} từ đã lưu.`
            : "Chọn Lưu từ sau khi trả lời để thêm từ vào đây.";
    }

    const disabled = !items.length || state.isLoadingLevel;
    if (savedStart) savedStart.disabled = disabled;
    if (savedDictation) savedDictation.disabled = disabled;
    if (savedFlashcard) savedFlashcard.disabled = disabled;

    if (savedList) {
        savedList.innerHTML = items
            .map(
                (item) => `
            <li>
                <span><strong lang="ja">${escapeHtml(item.word)}</strong> <span lang="ja">${escapeHtml(item.reading)}</span><br>${escapeHtml(item.meaning)}</span>
                <button type="button" class="lib-btn-outline" data-saved-id="${item.id}" aria-label="Bỏ lưu ${escapeHtml(item.word)}">Bỏ lưu</button>
            </li>`
            )
            .join("");
    }
}

export function readingMarkup(unit: UnitData): string {
    const story = UNIT_READINGS[unit.id];
    if (!story) return "";

    const annotated = escapeHtml(story.passage).replace(
        /\[([^|\]]+)\|([^\]]+)\]/g,
        (_, word: string, meaning: string) =>
            `<button type="button" class="reading-word" data-word="${word}" data-meaning="${meaning}">${word}</button>`
    );
    const choices = Engine.shuffle([story.answer, ...(story.others || [])])
        .map(
            (choice) =>
                `<button type="button" class="lib-btn-outline" data-reading-choice>${escapeHtml(choice)}</button>`
        )
        .join("");
    const translationToggle = story.passageVi
        ? `<button type="button" class="lib-audio-chip" data-reading-toggle-vi aria-expanded="false">🇻🇳 Hiện bản dịch</button>`
        : "";
    const translationBox = story.passageVi
        ? `<div class="reading-translation" hidden><strong>Bản dịch:</strong> <span>${escapeHtml(story.passageVi)}</span></div>`
        : "";

    return `<details class="unit-reading" data-unit="${escapeHtml(unit.id)}">
        <summary>📖 Bài đọc · ${escapeHtml(story.title)}</summary>
        <div class="reading-body">
            <div class="reading-toolbar">
                <button type="button" class="lib-audio-chip" data-reading-speak="normal">🔊 Nghe cả đoạn</button>
                <button type="button" class="lib-audio-chip" data-reading-speak="slow">🐢 Nghe chậm</button>
                <button type="button" class="lib-audio-chip is-stop" data-reading-stop hidden>⏹ Dừng</button>
                ${translationToggle}
            </div>
            <p class="reading-passage jp-text" lang="ja">${annotated}</p>
            <div class="reading-gloss-row">
                <p class="reading-gloss" role="status">💡 Chạm vào từ gạch chân để xem cách đọc &amp; nghĩa.</p>
                <button type="button" class="lib-audio-chip reading-word-audio" data-reading-word-speak hidden>🔊 Nghe từ</button>
            </div>
            ${translationBox}
            <div class="reading-quiz">
                <strong class="reading-question">Câu hỏi: ${escapeHtml(story.question)}</strong>
                <div class="study-choices">${choices}</div>
                <p class="reading-result" role="status"></p>
            </div>
        </div>
    </details>`;
}

function clearReadingStopState(): void {
    if (activeReadingStopBtn) {
        activeReadingStopBtn.hidden = true;
        activeReadingStopBtn = null;
    }
}

function updateExamAnsweredCounter(): void {
    if (!exam || !examDialog) return;
    const counterEl = examDialog.querySelector("[data-test-answered]");
    if (!counterEl) return;
    const answered = exam.picks.filter((v) => v !== undefined && Number.isInteger(v)).length;
    counterEl.textContent = `Đã chọn ${answered}/${exam.questions.length}`;
}

function tickExam(): void {
    if (!exam || exam.done) return;
    const seconds = Math.ceil((exam.end - Date.now()) / 1000);
    if (seconds <= 0) {
        finishExam();
        return;
    }
    const clockEl = byId("test-clock");
    if (clockEl) {
        clockEl.textContent = `⏱ Còn ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    }
}

function renderExam(): void {
    if (!exam || !examDialog) return;
    const currentExam = exam;
    const dialog = examDialog;

    const questionsHtml = currentExam.questions
        .map((q, index) => {
            const isContext = q.mode === "context_fill";
            const readingSuffix =
                !isContext && q.target.reading && q.target.reading !== q.target.word
                    ? ` 【${q.target.reading}】`
                    : "";
            const promptText = isContext
                ? q.target.sentence || ""
                : `${q.target.word}${readingSuffix} — chọn nghĩa đúng`;
            const hintLine =
                isContext && q.target.sentenceVi
                    ? `<p class="test-q-hint">Gợi ý: ${escapeHtml(q.target.sentenceVi)}</p>`
                    : "";
            const audioBtn = !isContext
                ? `<button type="button" class="lib-audio-chip test-q-audio" data-test-speak="${index}" title="Nghe từ này">🔊</button>`
                : "";
            const pickedVal = currentExam.picks[index];
            const options = q.options
                .map((o: QuizOption, i: number) => {
                    const checked = pickedVal === i ? " checked" : "";
                    return `<label class="test-option-label"><input type="radio" name="q${index}" value="${i}"${checked}> <span>${escapeHtml(o.text)}</span></label>`;
                })
                .join("");

            return `<fieldset class="test-fieldset">
                <legend class="test-legend">
                    <span>${index + 1}. <span class="jp-text">${escapeHtml(promptText)}</span></span>
                    ${audioBtn}
                </legend>
                ${hintLine}
                <div class="test-options-list">${options}</div>
            </fieldset>`;
        })
        .join("");

    dialog.innerHTML = `
        <div class="test-header-row">
            <h2 id="test-heading">Kiểm tra từ vựng ${escapeHtml(currentExam.levelCode)}</h2>
            <span class="lib-level-chip">${escapeHtml(currentExam.poolLabel)}</span>
        </div>
        <div class="test-toolbar">
            <div class="flex items-center gap-2.5">
                <span id="test-clock" class="test-clock-pill" role="timer"></span>
                <span class="test-answered-pill" data-test-answered>Đã chọn 0/${currentExam.questions.length}</span>
            </div>
            <button type="button" class="lib-btn-outline" data-hide>Tạm ẩn</button>
        </div>
        <form class="test-form">
            ${questionsHtml}
            <div class="test-submit-bar">
                <button type="submit" class="lib-btn-primary">Nộp bài &amp; Chấm điểm</button>
            </div>
        </form>
    `;

    dialog.querySelector("form")?.addEventListener("submit", (event) => {
        event.preventDefault();
        finishExam();
    });
    dialog.querySelector<HTMLButtonElement>("[data-hide]")?.addEventListener("click", () => {
        dialog.close();
    });
    dialog.querySelector("form")?.addEventListener("change", (event) => {
        if (!exam) return;
        if (Date.now() >= exam.end) {
            finishExam();
            return;
        }
        const target = event.target as HTMLInputElement | null;
        if (target?.name?.startsWith("q")) {
            const qIdx = Number(target.name.slice(1));
            const wasUnanswered = exam.picks[qIdx] === undefined;
            exam.picks[qIdx] = Number(target.value);
            if (wasUnanswered) Storage.recordStudyActivity(1);
            updateExamAnsweredCounter();
        }
    });
    dialog.querySelectorAll<HTMLButtonElement>("[data-test-speak]").forEach((btn) => {
        btn.onclick = () => {
            if (!exam) return;
            const q = exam.questions[Number(btn.dataset.testSpeak)];
            if (!q) return;
            const reading = Engine.getPrimaryReading(q.target.reading) || q.target.word;
            Audio.speakSpecific(reading);
        };
    });

    updateExamAnsweredCounter();
    tickExam();
}

function finishExam(): void {
    if (!exam || exam.done || !examDialog) return;
    if (examInterval) {
        clearInterval(examInterval);
        examInterval = null;
    }
    exam.done = true;

    const currentExam = exam;
    const dialog = examDialog;
    const missed: Array<{ q: QuizQuestion; picked: QuizOption | undefined }> = [];

    currentExam.questions.forEach((q, i) => {
        const idx = currentExam.picks[i];
        const picked = idx !== undefined ? q.options[idx] : undefined;
        if (!picked?.isCorrect) missed.push({ q, picked });
        if (picked) {
            Storage.scheduleReview(q.target.id, picked.isCorrect);
            if (picked.isCorrect) Storage.addMasteredId(q.target.id);
            else Storage.addWrongId(q.target.id);
        }
    });

    const total = currentExam.questions.length;
    const correct = total - missed.length;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;

    const missedHtml =
        missed.length > 0
            ? `<div class="test-missed-list">
                ${missed
                    .map(({ q, picked }, idx) => {
                        const correctOpt = q.options.find((o) => o.isCorrect);
                        const readingLabel =
                            q.target.reading && q.target.reading !== q.target.word
                                ? ` 【${escapeHtml(q.target.reading)}】`
                                : "";
                        return `<div class="test-missed-item">
                        <div class="flex items-center justify-between gap-2">
                            <span class="jp-text font-bold">${escapeHtml(q.target.word)}${readingLabel} — ${escapeHtml(q.target.meaning)}</span>
                            <button type="button" class="lib-audio-chip" data-result-speak="${idx}">🔊</button>
                        </div>
                        <p class="test-missed-detail">Bạn chọn: <b>${escapeHtml(picked?.text || "Chưa trả lời")}</b> · Đáp án đúng: <b class="text-emerald-700">${escapeHtml(correctOpt ? correctOpt.text : "")}</b></p>
                    </div>`;
                    })
                    .join("")}
            </div>`
            : `<p class="test-perfect-note">🎉 Xuất sắc! Bạn trả lời đúng tuyệt đối cả ${total} câu.</p>`;

    dialog.innerHTML = `
        <h2 id="test-heading">Kết quả kiểm tra ${escapeHtml(currentExam.levelCode)}</h2>
        <p class="test-score-summary">Đúng <b>${correct}/${total}</b> câu (${pct}%)</p>
        ${missedHtml}
        <div class="test-result-actions">
            ${missed.length ? `<button type="button" class="lib-btn-primary" data-retry>Làm lại ${missed.length} câu chưa đúng</button>` : ""}
            <button type="button" class="lib-btn-outline" data-close>Về trang học</button>
        </div>
    `;
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLButtonElement>("[data-close]")?.addEventListener("click", () => {
        dialog.close();
    });

    dialog.querySelectorAll<HTMLButtonElement>("[data-result-speak]").forEach((btn) => {
        btn.onclick = () => {
            const item = missed[Number(btn.dataset.resultSpeak)];
            if (!item) return;
            const reading = Engine.getPrimaryReading(item.q.target.reading) || item.q.target.word;
            Audio.speakSpecific(reading);
        };
    });

    dialog.querySelector<HTMLButtonElement>("[data-retry]")?.addEventListener("click", () => {
        beginExam(
            missed.map((item) => item.q),
            currentExam.levelId,
            currentExam.levelCode,
            "Ôn lại câu sai"
        );
    });

    studyCallbacks?.onRefreshHomeStats();
    renderStudyHub();
    if (dialog.open) dialog.querySelector("button")?.focus();
}

function beginExam(
    questions: QuizQuestion[],
    levelId: string,
    levelCode: string,
    poolLabel: string
): void {
    if (examInterval) {
        clearInterval(examInterval);
        examInterval = null;
    }
    exam = {
        questions,
        picks: [],
        end: Date.now() + 600000,
        done: false,
        levelId,
        levelCode,
        poolLabel
    };
    renderExam();
    examInterval = setInterval(tickExam, 500);
    if (examDialog) examDialog.scrollTop = 0;
    renderStudyHub();
}

function refreshStreakClock(): void {
    if (midnightTimer) clearTimeout(midnightTimer);
    renderStudyHub();
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    midnightTimer = setTimeout(refreshStreakClock, Math.max(1, midnight.getTime() - Date.now()));
}

export function setupStudyListeners(callbacks: {
    onLaunchQuiz: (items: VocabItem[], meta: SessionMeta) => void;
    onRefreshHomeStats: () => void;
    onRefreshProgress: () => void;
}): void {
    studyCallbacks = callbacks;
    if (initialized) return;
    initialized = true;

    examDialog = document.createElement("dialog");
    examDialog.className = "study-dialog";
    examDialog.setAttribute("aria-labelledby", "test-heading");
    document.body.append(examDialog);

    examDialog.onclose = () => {
        if (exam?.done) {
            exam = null;
        }
        renderStudyHub();
    };

    refreshStreakClock();
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshStreakClock();
    });

    window.addEventListener("focus", () => renderStudyHub());
    window.addEventListener("storage", () => renderStudyHub());
    const cardsDialog = byId<HTMLDialogElement>("cards-dialog");
    cardsDialog?.addEventListener("toggle", () => {
        if (cardsDialog.open) refreshDueFlashcards();
        else window.clearTimeout(dueTimer);
    });
    document.querySelectorAll('[data-open-dialog="cards-dialog"]').forEach(button => {
        button.addEventListener("click", () => refreshDueFlashcards());
    });
    window.addEventListener("mimi-streak-updated", renderStreak);

    byId("daily-goal-options")?.addEventListener("click", (event) => {
        const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-goal-value]");
        if (!btn) return;
        Storage.setDailyGoal(Number(btn.dataset.goalValue));
        renderStreak();
    });

    const openSavedFlashcards = () => {
        if (state.isLoadingLevel) return;
        const items = savedVocab();
        if (!items.length) {
            renderStudyHub();
            return;
        }
        const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
        if (savedDialog?.open) savedDialog.close();
        const level = state.currentLevel.toUpperCase();
        Flashcard.openDeck(items, {
            title: `Từ vựng đã lưu · ${level}`,
            subtitle: `${items.length} từ bạn đã đánh dấu lưu`,
            levelCode: level
        });
    };

    const openSavedVocab = () => {
        if (state.isLoadingLevel) return;
        const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
        if (!savedDialog) return;
        renderSavedVocab(savedVocab());
        savedDialog.showModal();
    };
    byId("saved-vocab-open")?.addEventListener("click", openSavedVocab);
    byId("progress-saved")?.addEventListener("click", openSavedVocab);

    byId("saved-vocab-flashcard")?.addEventListener("click", openSavedFlashcards);
    byId("saved-flashcard-start")?.addEventListener("click", openSavedFlashcards);

    const savedList = byId("saved-vocab-list");
    const savedDialog = byId<HTMLDialogElement>("saved-vocab-dialog");
    savedList?.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-saved-id]");
        if (!button || !savedDialog) return;
        const li = button.closest("li");
        const index = li ? Array.from(savedList.children).indexOf(li) : 0;
        if (!Storage.setVocabSaved(button.dataset.savedId || "", false)) {
            const msg = byId("saved-vocab-message");
            if (msg) msg.textContent = "Không thể bỏ lưu từ này.";
            return;
        }
        renderStudyHub();
        const next = savedList.children[Math.min(index, savedList.children.length - 1)];
        (
            next?.querySelector<HTMLButtonElement>("button") ||
            savedDialog.querySelector<HTMLButtonElement>("form button")
        )?.focus();
    });

    const startSavedVocabQuiz = (): void => {
        if (state.isLoadingLevel || !studyCallbacks) return;
        const items = savedVocab();
        if (!items.length) {
            renderStudyHub();
            return;
        }
        savedDialog?.close();
        studyCallbacks.onLaunchQuiz(items, {
            label: `Ôn từ đã lưu ${state.currentLevel.toUpperCase()}`,
            levelId: state.currentLevel,
            sourceItems: items,
            studyMode: state.studyMode
        });
    };

    byId("saved-vocab-start")?.addEventListener("click", startSavedVocabQuiz);
    byId("saved-vocab-home-start")?.addEventListener("click", startSavedVocabQuiz);

    byId("saved-dictation-start")?.addEventListener("click", () => {
        if (state.isLoadingLevel) return;
        const items = savedVocab();
        if (!items.length) {
            renderStudyHub();
            return;
        }
        savedDialog?.close();
        startDictation(items, `Từ đã lưu · ${state.currentLevel.toUpperCase()}`);
    });

    const startDueReview = () => {
        if (state.isLoadingLevel || !studyCallbacks) return;
        const items = dueItems();
        if (!items.length) {
            renderStudyHub();
            return;
        }
        studyCallbacks.onLaunchQuiz(items, {
            label: `Ôn từ đến hạn ${state.currentLevel.toUpperCase()}`,
            levelId: state.currentLevel,
            sourceItems: items,
            studyMode: state.studyMode,
            isDailyReview: true
        });
    };
    byId("due-start")?.addEventListener("click", startDueReview);
    byId("progress-due")?.addEventListener("click", startDueReview);

    byId("due-flashcard")?.addEventListener("click", () => {
        if (state.isLoadingLevel) return;
        const items = getDueFlashcards(getCurrentLevelVocab());
        if (!items.length) {
            renderStudyHub();
            return;
        }
        const level = state.currentLevel.toUpperCase();
        Flashcard.openDeck(items, {
            title: `Từ đến hạn ${level}`,
            subtitle: `${items.length} từ cần ôn theo lịch lặp lại`,
            levelCode: level,
            isDueDeck: true
        });
    });

    byId("test-start")?.addEventListener("click", () => {
        if (state.isLoadingLevel || !examDialog) return;
        const currentLvl = state.currentLevel;
        const levelCode = currentLvl.toUpperCase();

        if (!exam || exam.done || exam.levelId !== currentLvl) {
            const studied = studiedPool();
            const useStudied = studied.length >= 10;
            const pool = useStudied ? studied : getCurrentLevelVocab();
            if (pool.length < 10) {
                renderStudyHub();
                return;
            }

            const picked = Engine.shuffle(pool).slice(0, 10);
            const contextCandidates = picked.filter(
                (v) => v.sentence && v.sentence.includes("（　）")
            );
            const meaningCandidates = picked.filter(
                (v) => !v.sentence || !v.sentence.includes("（　）")
            );

            const contextItems = contextCandidates.slice(0, 5);
            const remainingItems = [...contextCandidates.slice(5), ...meaningCandidates];

            const contextQs =
                contextItems.length > 0
                    ? Engine.buildQuestions(contextItems, pool, "context_fill")
                    : [];
            const meaningQs =
                remainingItems.length > 0
                    ? Engine.buildQuestions(remainingItems, pool, "listen_meaning")
                    : [];

            const poolLabel = useStudied ? `${levelCode} · Đã học` : `${levelCode} · Ngẫu nhiên`;
            beginExam(Engine.shuffle([...contextQs, ...meaningQs]), currentLvl, levelCode, poolLabel);
        } else {
            tickExam();
        }
        examDialog.showModal();
    });

    byId("units-container")?.addEventListener("click", (event) => {
        const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
        const block = btn?.closest<HTMLElement>(".unit-reading");
        if (!btn || !block) return;

        const unitId = block.dataset.unit || "";
        const story = UNIT_READINGS[unitId];
        if (!story) return;

        if (btn.dataset.meaning) {
            const word = btn.dataset.word || btn.textContent || "";
            const glossEl = block.querySelector(".reading-gloss");
            const wordAudioBtn = block.querySelector<HTMLButtonElement>("[data-reading-word-speak]");
            if (glossEl) {
                glossEl.textContent = `${word} — ${btn.dataset.meaning}`;
            }
            if (wordAudioBtn) {
                wordAudioBtn.dataset.speakTarget = word;
                wordAudioBtn.hidden = false;
            }
            block
                .querySelectorAll(".reading-word.is-active")
                .forEach((el) => el.classList.remove("is-active"));
            btn.classList.add("is-active");
            return;
        }

        if (btn.hasAttribute("data-reading-word-speak")) {
            const word = btn.dataset.speakTarget;
            if (word) {
                clearReadingStopState();
                Audio.speakSpecific(word);
            }
            return;
        }

        if (btn.dataset.readingSpeak) {
            const isSlow = btn.dataset.readingSpeak === "slow";
            const cleanText = stripPassageMarkup(story.passage);
            const stopBtn = block.querySelector<HTMLButtonElement>("[data-reading-stop]");
            clearReadingStopState();
            if (stopBtn) {
                stopBtn.hidden = false;
                activeReadingStopBtn = stopBtn;
            }
            Audio.speakSpecific(cleanText, {
                rate: isSlow ? Audio.SLOW_RATE : Audio.NORMAL_RATE,
                onEnd: () => {
                    if (activeReadingStopBtn === stopBtn) clearReadingStopState();
                },
                onError: () => {
                    if (activeReadingStopBtn === stopBtn) clearReadingStopState();
                }
            });
            return;
        }

        if (btn.hasAttribute("data-reading-stop")) {
            Audio.stop();
            clearReadingStopState();
            return;
        }

        if (btn.hasAttribute("data-reading-toggle-vi")) {
            const transEl = block.querySelector<HTMLElement>(".reading-translation");
            if (!transEl) return;
            const willShow = transEl.hidden;
            transEl.hidden = !willShow;
            btn.setAttribute("aria-expanded", String(willShow));
            btn.textContent = willShow ? "🇻🇳 Ẩn bản dịch" : "🇻🇳 Hiện bản dịch";
            return;
        }

        if (btn.hasAttribute("data-reading-choice")) {
            const answer = story.answer;
            const isCorrect = btn.textContent === answer;
            const allBtns = block.querySelectorAll<HTMLButtonElement>("[data-reading-choice]");
            allBtns.forEach((b) => {
                b.classList.remove("is-correct", "is-wrong");
                if (b.textContent === answer) {
                    b.classList.add("is-correct");
                }
            });
            if (!isCorrect) {
                btn.classList.add("is-wrong");
            }

            const resEl = block.querySelector(".reading-result");
            if (resEl) {
                resEl.textContent = isCorrect
                    ? "✓ Chính xác! Bạn nắm nội dung đoạn đọc rất tốt."
                    : `✕ Chưa đúng · Đáp án đúng là: ${answer}`;
                resEl.className = `reading-result ${isCorrect ? "is-correct" : "is-wrong"}`;
            }

            if (!answeredReadings.has(unitId)) {
                answeredReadings.add(unitId);
                Storage.recordStudyActivity(1);
            }
        }
    });
}
