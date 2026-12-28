import { assetUrl } from "./config";
import { canonicalizeBatchKey, resolveStableBatchId } from "./content-ids";
import * as Storage from "./storage";
import type {
    AnswerHistoryEntry,
    CurrentQuestionResult,
    LevelManifestEntry,
    ManifestUnitRef,
    OrderedBatchEntry,
    QuizQuestion,
    RawUnitData,
    ScreenId,
    SessionMeta,
    StudyMode,
    UnitData,
    VocabBatch,
    VocabItem
} from "./types";

export interface AppRuntimeState {
    levels: LevelManifestEntry[];
    manifestLoaded: boolean;
    currentLevel: string;
    loadedUnitsById: Map<string, RawUnitData>;
    isLoadingLevel: boolean;
    allLevelsLoaded: boolean;
    isLoadingAllLevels: boolean;

    units: UnitData[];
    allVocab: VocabItem[];
    vocabById: Map<number, VocabItem>;

    studyMode: StudyMode;
    quizQuestions: QuizQuestion[];
    currentIndex: number;
    correctCount: number;
    wrongCount: number;
    wrongItems: VocabItem[];
    answerHistory: AnswerHistoryEntry[];
    reviewFilter: "all" | "wrong";
    quizStep: number;
    currentResult: CurrentQuestionResult | null;
    currentSessionMeta: SessionMeta;
    previewBatch: { levelId: string; unitId: string; part: string } | null;
    nextBatchAfterSummary: OrderedBatchEntry | null;
    n3SubjectTab: "vocab" | "grammar";
    currentAudioReading: string;
    mistakeSearchQuery: string;
}

export const state: AppRuntimeState = {
    levels: [],
    manifestLoaded: false,
    currentLevel: "n3",
    loadedUnitsById: new Map(),
    isLoadingLevel: false,
    allLevelsLoaded: false,
    isLoadingAllLevels: false,

    units: [],
    allVocab: [],
    vocabById: new Map(),

    studyMode: "two_step",
    quizQuestions: [],
    currentIndex: 0,
    correctCount: 0,
    wrongCount: 0,
    wrongItems: [],
    answerHistory: [],
    reviewFilter: "all",
    quizStep: 1,
    currentResult: null,
    currentSessionMeta: {
        label: "",
        batchKey: null,
        levelId: null,
        unitId: null,
        unitCode: null,
        part: null,
        partTitle: "",
        isBatchSession: false,
        isMistakeBank: false,
        studyMode: "two_step",
        sourceItems: null
    },
    previewBatch: null,
    nextBatchAfterSummary: null,
    n3SubjectTab: "vocab",
    currentAudioReading: "",
    mistakeSearchQuery: ""
};

export function resetTransientQuizState(): void {
    state.quizQuestions = [];
    state.currentIndex = 0;
    state.correctCount = 0;
    state.wrongCount = 0;
    state.wrongItems = [];
    state.answerHistory = [];
    state.reviewFilter = "all";
    state.quizStep = 1;
    state.currentResult = null;
    state.previewBatch = null;
    state.nextBatchAfterSummary = null;
}

export function escapeHtml(str: unknown): string {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function escapeJsAttr(str: unknown): string {
    return escapeHtml(
        String(str ?? "")
            .replace(/\\/g, "\\\\")
            .replace(/'/g, "\\'")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
    );
}

export function formatShortPart(part: string | undefined | null): string {
    const raw = String(part || "").trim();
    if (!raw) return "";
    const match = raw.match(/^(Chặng\s*\d+)/i);
    return match ? match[1] : raw;
}

export async function loadManifest(): Promise<LevelManifestEntry[]> {
    if (state.manifestLoaded && state.levels.length > 0) {
        return state.levels;
    }
    const res = await fetch(assetUrl("data/manifest.json"));
    if (!res.ok) {
        throw new Error(`Không thể tải data/manifest.json (HTTP ${res.status})`);
    }
    const data = (await res.json()) as unknown;
    state.levels = Array.isArray(data) ? (data as LevelManifestEntry[]) : [];
    state.manifestLoaded = true;
    return state.levels;
}

const pendingUnits = new Map<string, Promise<RawUnitData | null>>();

async function loadUnitJsonOnce(entry: ManifestUnitRef): Promise<RawUnitData | null> {
    if (!entry || !entry.file) return null;
    if (state.loadedUnitsById.has(entry.id)) {
        return state.loadedUnitsById.get(entry.id) || null;
    }
    const pending = pendingUnits.get(entry.id);
    if (pending) return pending;

    const request = fetchUnit(entry);
    pendingUnits.set(entry.id, request);
    try {
        return await request;
    } finally {
        pendingUnits.delete(entry.id);
    }
}

async function fetchUnit(entry: ManifestUnitRef): Promise<RawUnitData | null> {
    const res = await fetch(assetUrl(entry.file));
    if (!res.ok) {
        throw new Error(`Không thể tải tệp dữ liệu: ${entry.file} (HTTP ${res.status})`);
    }
    const unit = (await res.json()) as RawUnitData;
    if (unit && unit.id) {
        state.loadedUnitsById.set(unit.id, unit);
    }
    return unit;
}

export async function loadLevel(levelId: string): Promise<void> {
    await loadManifest();
    const targetMeta = state.levels.find((l) => l.id === levelId) || state.levels[0];
    if (!targetMeta) {
        initData();
        return;
    }

    state.isLoadingLevel = true;
    try {
        const unitEntries = Array.isArray(targetMeta.units) ? targetMeta.units : [];
        const missingEntries = unitEntries.filter((entry) => !state.loadedUnitsById.has(entry.id));

        if (missingEntries.length > 0) {
            await Promise.all(missingEntries.map((entry) => loadUnitJsonOnce(entry)));
        }

        state.currentLevel = targetMeta.id;
        Storage.setSelectedLevel(targetMeta.id);
        initData();
    } finally {
        state.isLoadingLevel = false;
    }
}

let loadAllLevelsPromise: Promise<VocabItem[]> | null = null;

export async function loadAllLevels(): Promise<VocabItem[]> {
    if (state.allLevelsLoaded) {
        return state.allVocab;
    }
    if (loadAllLevelsPromise) {
        return loadAllLevelsPromise;
    }

    state.isLoadingAllLevels = true;
    loadAllLevelsPromise = (async () => {
        try {
            await loadManifest();
            const missingEntries: ManifestUnitRef[] = [];
            for (const lvl of state.levels) {
                const entries = Array.isArray(lvl.units) ? lvl.units : [];
                for (const entry of entries) {
                    if (entry && entry.id && !state.loadedUnitsById.has(entry.id)) {
                        missingEntries.push(entry);
                    }
                }
            }

            const batchSize = 10;
            for (let i = 0; i < missingEntries.length; i += batchSize) {
                const slice = missingEntries.slice(i, i + batchSize);
                await Promise.all(slice.map((entry) => loadUnitJsonOnce(entry)));
            }

            state.allLevelsLoaded = true;
            initData();
            return state.allVocab;
        } finally {
            state.isLoadingAllLevels = false;
            loadAllLevelsPromise = null;
        }
    })();

    return loadAllLevelsPromise;
}

export function initData(): void {
    const orderedRawUnits: RawUnitData[] = [];
    const seenUnitIds = new Set<string>();

    for (const lvl of state.levels) {
        const entries = Array.isArray(lvl.units) ? lvl.units : [];
        for (const entry of entries) {
            const unit = state.loadedUnitsById.get(entry.id);
            if (unit && !seenUnitIds.has(unit.id)) {
                seenUnitIds.add(unit.id);
                orderedRawUnits.push(unit);
            }
        }
    }

    state.allVocab = [];
    state.vocabById.clear();
    state.units = [];

    for (const unit of orderedRawUnits) {
        const levelId = unit.level || "n3";
        const batchesMap = new Map<string, VocabBatch>();
        const normalizedItems: VocabItem[] = (unit.items || []).map((item) => {
            const enriched: VocabItem = {
                ...item,
                level: levelId,
                unitId: unit.id,
                unitCode: unit.code,
                unitTitle: unit.title
            };
            state.allVocab.push(enriched);
            state.vocabById.set(enriched.id, enriched);

            const partName = enriched.part || "Tổng hợp";
            const legacyKey = `${unit.id}::${partName}`;
            const stableBatchKey = resolveStableBatchId(unit.id, partName, enriched.batchId);
            if (!batchesMap.has(stableBatchKey)) {
                batchesMap.set(stableBatchKey, {
                    part: partName,
                    partTitle: enriched.partTitle || "",
                    batchKey: stableBatchKey,
                    legacyBatchKey: legacyKey,
                    items: []
                });
            }
            batchesMap.get(stableBatchKey)!.items.push(enriched);
            return enriched;
        });

        state.units.push({
            ...unit,
            level: levelId,
            items: normalizedItems,
            batches: Array.from(batchesMap.values())
        });
    }
}

export function getLevelMetaById(levelId: string): LevelManifestEntry | null {
    return state.levels.find((l) => l.id === levelId) || null;
}

export function getCurrentLevelMeta(): LevelManifestEntry {
    return (
        getLevelMetaById(state.currentLevel) || {
            id: state.currentLevel,
            code: state.currentLevel.toUpperCase(),
            name: `JLPT ${state.currentLevel.toUpperCase()}`,
            subtitle: "",
            accent: "emerald",
            units: []
        }
    );
}

export function isValidManifestUnit(levelId: string, unitId: string): boolean {
    const meta = getLevelMetaById(levelId);
    if (!meta || !Array.isArray(meta.units)) return false;
    return meta.units.some((u) => u && u.id === unitId);
}

export function getLevelUnits(levelId?: string): UnitData[] {
    const targetLevel = levelId || state.currentLevel;
    return state.units.filter((u) => (u.level || "n3") === targetLevel);
}

export function getCurrentLevelUnits(): UnitData[] {
    return getLevelUnits(state.currentLevel);
}

export function getCurrentLevelVocab(): VocabItem[] {
    return state.allVocab.filter((v) => (v.level || "n3") === state.currentLevel);
}

export function findUnitAndBatch(unitId: string, partOrBatchKey: string): OrderedBatchEntry | null {
    const unit = state.units.find((u) => u.id === unitId);
    if (!unit) return null;
    const canonicalLookup = canonicalizeBatchKey(partOrBatchKey);
    const legacyFromPart = canonicalizeBatchKey(`${unitId}::${partOrBatchKey}`);
    const batch = (unit.batches || []).find(
        (b) =>
            b.part === partOrBatchKey ||
            b.batchKey === partOrBatchKey ||
            b.batchKey === canonicalLookup ||
            b.batchKey === legacyFromPart ||
            b.legacyBatchKey === partOrBatchKey
    );
    if (!batch || !Array.isArray(batch.items) || batch.items.length === 0) return null;
    const levelId = unit.level || state.currentLevel;
    const levelMeta = getLevelMetaById(levelId) || {
        id: levelId,
        code: levelId.toUpperCase(),
        name: `JLPT ${levelId.toUpperCase()}`,
        accent: "emerald",
        units: []
    };
    return { levelMeta, unit, batch };
}

export function getOrderedBatchesForLevel(levelId?: string): OrderedBatchEntry[] {
    const targetLevel = levelId || state.currentLevel;
    const levelMeta = getLevelMetaById(targetLevel) || {
        id: targetLevel,
        code: targetLevel.toUpperCase(),
        name: `JLPT ${targetLevel.toUpperCase()}`,
        accent: "emerald",
        units: []
    };
    const list: OrderedBatchEntry[] = [];
    const units = getLevelUnits(targetLevel);
    for (const unit of units) {
        for (const batch of unit.batches || []) {
            if (batch && Array.isArray(batch.items) && batch.items.length > 0) {
                list.push({ levelMeta, unit, batch });
            }
        }
    }
    return list;
}

export function getNextBatchInLevel(
    unitId: string,
    partName: string,
    levelId?: string
): OrderedBatchEntry | null {
    const found = findUnitAndBatch(unitId, partName);
    const targetLevel = levelId || (found ? found.levelMeta.id : state.currentLevel);
    const ordered = getOrderedBatchesForLevel(targetLevel);
    const idx = ordered.findIndex(
        (entry) => entry.unit.id === unitId && entry.batch.part === partName
    );
    if (idx < 0 || idx + 1 >= ordered.length) return null;
    return ordered[idx + 1];
}

export function getFirstBatchInLevel(levelId?: string): OrderedBatchEntry | null {
    const ordered = getOrderedBatchesForLevel(levelId || state.currentLevel);
    return ordered.length > 0 ? ordered[0] : null;
}

export function setActiveNav(id?: string): void {
    document.querySelector("#header-nav [aria-current]")?.removeAttribute("aria-current");
    if (id) document.getElementById(id)?.setAttribute("aria-current", "page");
}

export function showScreen(screenId: ScreenId): void {
    const screens: ScreenId[] = [
        "selection-screen",
        "library-screen",
        "progress-screen",
        "batch-preview-screen",
        "flashcard-screen",
        "quiz-screen",
        "summary-screen",
        "session-review-screen",
        "mistake-bank-screen"
    ];
    for (const id of screens) {
        const el = document.getElementById(id);
        if (el) {
            el.classList.toggle("hidden", id !== screenId);
        }
    }
    const statsBar = document.getElementById("stats-bar");
    const isQuiz = screenId === "quiz-screen";
    document.body.classList.toggle("is-quiz-active", isQuiz);
    if (statsBar) statsBar.classList.toggle("hidden", !isQuiz);
    if (isQuiz) document.querySelector<HTMLDialogElement>("#mobile-sidebar[open]")?.close();
    const active: Partial<Record<ScreenId, string>> = {
        "selection-screen": "nav-btn-home",
        "library-screen": "nav-" + state.n3SubjectTab,
        "progress-screen": "nav-btn-progress",
        "mistake-bank-screen": "mistake-banner-view-btn",
        "batch-preview-screen": "nav-vocab",
        "flashcard-screen": "nav-cards"
    };
    setActiveNav(active[screenId]);
}
