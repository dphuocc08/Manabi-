import "./styles/main.css";

(globalThis as Record<string, unknown>).__mimiViteBooted = true;

import * as Audio from "./audio";
import { initAuthManager } from "./auth/auth-manager";
import { closeAccountUiDialogs, setupAuthUi } from "./auth/auth-ui";
import * as BatchPreview from "./batch-preview";
import { initChatbotWidget } from "./chatbot-n3";
import * as Dictation from "./dictation";
import * as Flashcard from "./flashcard";
import * as GlobalSearch from "./global-search";
import * as GrammarView from "./grammar-view";
import * as HomeView from "./home-view";
import * as MistakeBank from "./mistake-bank";
import { setupProgressView, refreshProgress } from "./progress-view";
import * as Quiz from "./quiz-controller";
import { loadLevel, resetTransientQuizState, state } from "./state";
import * as Storage from "./storage";
import * as Study from "./study";
import * as Summary from "./summary-view";
import { initOutboxMutationBridge } from "./sync/outbox";
import { initProgressSync } from "./sync/controller";
import * as Theme from "./theme";

function goHome(): void {
    HomeView.renderHome();
}

function on(selector: string, handler: (el: HTMLElement) => void): void {
    document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
        el.addEventListener("click", () => handler(el));
    });
}

let closeReviewMenuFn: ((restoreFocus?: boolean) => void) | null = null;

function closeReviewMenu(restoreFocus = false): void {
    closeReviewMenuFn?.(restoreFocus);
}

function setupReviewMenu(): void {
    const wrap = document.getElementById("nav-review-menu-wrap");
    const trigger = document.getElementById("nav-review-menu-btn") as HTMLButtonElement | null;
    const panel = document.getElementById("nav-review-menu-panel");
    if (!wrap || !trigger || !panel) return;

    const setOpen = (open: boolean, restoreFocus = false): void => {
        wrap.classList.toggle("is-open", open);
        trigger.setAttribute("aria-expanded", String(open));
        if (!open && restoreFocus) {
            trigger.focus();
        }
    };

    closeReviewMenuFn = (restoreFocus = false) => setOpen(false, restoreFocus);

    trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = wrap.classList.contains("is-open");
        setOpen(!isOpen);
    });

    panel.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        if (target.closest("button")) {
            setOpen(false);
        }
    });

    document.addEventListener("click", (e) => {
        if (!wrap.classList.contains("is-open")) return;
        const target = e.target as Node | null;
        if (target && !wrap.contains(target)) {
            setOpen(false);
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && wrap.classList.contains("is-open")) {
            e.preventDefault();
            setOpen(false, true);
        }
    });

    const desktopMq = window.matchMedia("(min-width: 768px)");
    const onViewportChange = (): void => {
        if (desktopMq.matches && wrap.classList.contains("is-open")) {
            setOpen(false);
        }
    };
    if (typeof desktopMq.addEventListener === "function") {
        desktopMq.addEventListener("change", onViewportChange);
    }
}

function wireShellButtons(): void {
    setupReviewMenu();
    setupProgressView();
    on('[data-app-action="home"]', () => {
        closeReviewMenu();
        Summary.backToMenu();
        window.scrollTo({ top: 0, behavior: "smooth" });
    });
    on('[data-app-action="open-mistakes"]', () => {
        closeReviewMenu();
        MistakeBank.openMistakeBank();
    });
    on("[data-jump-section]", (el) => {
        closeReviewMenu();
        const id = el.dataset.jumpSection;
        if (id) HomeView.jumpToLibrarySection(id);
    });
    on("[data-footer-level]", (el) => {
        closeReviewMenu();
        const lvl = el.dataset.footerLevel;
        if (lvl) void HomeView.selectLevelFromHeader(lvl);
    });
    on("#theme-toggle-btn", () => Theme.toggleTheme());
    on("#nav-btn-search", () => {
        closeReviewMenu();
        HomeView.focusGlobalSearch();
    });
    on("#nav-btn-flashcard", () => {
        closeReviewMenu();
        Flashcard.openRandomFlashcard(20);
    });
    on("#nav-btn-random", () => {
        closeReviewMenu();
        Quiz.startGlobalRandomQuiz(20);
    });
    on("#pwa-install-btn", () => void Theme.installPwa());
}

function wireModules(): void {
    HomeView.setupHomeViewListeners({
        validateSavedSession: (saved) => Quiz.validateSavedSessionForLoadedData(saved),
        onResumeSavedSession: () => void Quiz.resumeSavedSession(),
        onStartGlobalRandomQuiz: (count) => Quiz.startGlobalRandomQuiz(count),
        onStartBatchQuiz: (unitId, part) => Quiz.startBatchQuiz(unitId, part),
        onOpenBatchPreview: (unitId, part) => BatchPreview.openBatchPreview(unitId, part),
        onOpenBatchFlashcard: (unitId, part) => Flashcard.openBatchFlashcard(unitId, part),
        onOpenUnitFlashcard: (unitId) => Flashcard.openUnitFlashcard(unitId),
        onStartUnitAllQuiz: (unitId) => Quiz.startUnitAllQuiz(unitId),
        onOpenMistakeBank: () => MistakeBank.openMistakeBank(),
        onOpenMistakeFlashcard: () => Flashcard.openMistakeFlashcard(),
        onStartMistakeBankQuiz: () => Quiz.startMistakeBankQuiz()
    });

    BatchPreview.setupBatchPreviewListeners({
        onStartBatchQuiz: (unitId, part) => Quiz.startBatchQuiz(unitId, part),
        onOpenFlashcardFromPreview: () => Flashcard.openFromPreview(),
        onBackHome: goHome
    });

    Flashcard.setupFlashcardListeners({
        onBackHome: goHome,
        onStartBatchQuiz: (unitId, part) => Quiz.startBatchQuiz(unitId, part),
        onStartUnitAllQuiz: (unitId) => Quiz.startUnitAllQuiz(unitId)
    });

    Quiz.setupQuizListeners({
        onBackHome: () => Summary.backToMenu(),
        onShowSummary: () => Summary.showSummary(),
        onRenderLevelHeader: () => HomeView.renderLevelHeader()
    });

    Summary.setupSummaryListeners({
        onBackHome: goHome,
        onStartBatchQuiz: (unitId, part) => Quiz.startBatchQuiz(unitId, part),
        onOpenBatchPreview: (unitId, part) => BatchPreview.openBatchPreview(unitId, part),
        onLaunchQuiz: (items, meta) => Quiz.launchQuiz(items, meta),
        onStartMistakeBankQuiz: () => Quiz.startMistakeBankQuiz(),
        onFlushDraft: () => Quiz.flushDraftInputToSession()
    });

    MistakeBank.setupMistakeBankListeners({
        onBackHome: goHome,
        onStartMistakeQuiz: () => Quiz.startMistakeBankQuiz(),
        onOpenMistakeFlashcard: () => Flashcard.openMistakeFlashcard()
    });

    Dictation.setupDictationListeners();

    Study.setupStudyListeners({
        onRefreshProgress: refreshProgress,
        onLaunchQuiz: (items, meta) => Quiz.launchQuiz(items, meta),
        onRefreshHomeStats: () => {
            HomeView.renderGlobalStats();
            HomeView.renderMistakeBanner();
        }
    });

    GlobalSearch.setupGlobalSearchListener();

    Audio.setupKeyboardShortcuts({
        selectOption: (idx) => Quiz.selectOption(idx),
        playListenAudio: (isSlow) => Quiz.playListenAudio(isSlow),
        submitStep2: () => Quiz.submitStep2(),
        nextQuestion: () => Quiz.nextQuestion()
    });
}

function closePreviousAccountSessions(): void {
    // Persist outgoing scope's active quiz draft BEFORE Storage.setActiveUser switches scope
    Quiz.flushDraftInputToSession();
    Audio.stop();
    Study.closeStudyDialogsOnAccountChange();
    closeAccountUiDialogs();
    Flashcard.resetFlashcardDeck();
    GrammarView.clearGrammarSessionSelections();
    resetTransientQuizState();
}

async function refreshScreenForActiveAccount(): Promise<void> {
    state.studyMode = Storage.getStudyMode();
    const targetLevel = Storage.getSelectedLevel();
    HomeView.renderLoadingState(targetLevel);
    try {
        await loadLevel(targetLevel);
        HomeView.renderHome();
    } catch (err) {
        console.error(err);
        renderLoadError();
    }
}

function renderLoadError(): void {
    HomeView.renderContinueErrorState("Không thể tải tệp dữ liệu học tập. Vui lòng thử tải lại trang.");
    const container = document.getElementById("units-container");
    if (!container) return;
    container.innerHTML = `
        <div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
            <div class="font-bold text-amber-900">Không thể tải tệp dữ liệu JSON</div>
            <p class="text-sm text-amber-800">Hãy kiểm tra kết nối mạng hoặc chạy bằng <code>npm run dev</code> / <code>npm run preview</code>.</p>
        </div>
    `;
}

async function init(): Promise<void> {
    Theme.initThemeAndPwa();
    initOutboxMutationBridge();
    wireShellButtons();
    wireModules();
    setupAuthUi();

    let didReloadDuringAuthInit = false;
    await initAuthManager({
        onBeforeAccountSwitch: () => {
            closePreviousAccountSessions();
        },
        onAfterAccountSwitch: async () => {
            didReloadDuringAuthInit = true;
            await refreshScreenForActiveAccount();
        }
    });

    if (!didReloadDuringAuthInit) {
        await refreshScreenForActiveAccount();
    }

    initProgressSync(() => {
        if (document.getElementById("selection-screen")?.classList.contains("hidden")) return;
        HomeView.renderContinueCard();
        HomeView.renderGlobalStats();
        HomeView.renderMistakeBanner();
        const expanded = new Set(Array.from(
            document.querySelectorAll("#units-container details.lib-unit[open]"), unit => unit.id
        ));
        HomeView.renderUnitsList();
        document.querySelectorAll<HTMLDetailsElement>("#units-container details.lib-unit").forEach(unit => {
            unit.open = expanded.has(unit.id);
        });
        Study.renderStudyHub();
    });
    initChatbotWidget();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void init());
} else {
    void init();
}
