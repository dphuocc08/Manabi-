import { canonicalizeBatchKey, getBatchLookupKeys } from "./content-ids";
import type {
    AnswerHistoryEntry,
    CompletedBatchRecord,
    GuestImportSummary,
    LastCompletedBatch,
    QuizOption,
    ReviewEntry,
    SavedActiveSession,
    SerializedQuestion,
    StreakDayCell,
    StreakStats,
    StudyMode,
    SyncEventType,
    ThemeMode
} from "./types";

export const LEGACY_KEYS = {
    REVIEWS: "mimi_review_schedule",
    SAVED_VOCAB_IDS: "mimi_saved_vocab_ids",
    WRONG_IDS: "mimi_n3_wrong_vocab_ids",
    MASTERED_IDS: "mimi_n3_mastered_ids",
    COMPLETED_BATCHES: "mimi_n3_completed_batches",
    STUDY_MODE: "mimi_n3_study_mode",
    SELECTED_LEVEL: "mimi_selected_level",
    THEME: "mimi_theme",
    ACTIVE_SESSION: "mimi_active_batch_session",
    LAST_COMPLETED_BATCH: "mimi_last_completed_batch",
    DAILY_LOG: "mimi_daily_study_log",
    DAILY_GOAL: "mimi_daily_goal"
} as const;

const GUEST_CLAIM_LEDGER_KEY = "mimi_guest_import_claimed";
const STORAGE_SCHEMA_VERSION_KEY = "mimi_storage_schema_version";
export const STORAGE_SCHEMA_VERSION = 2;
const STUDY_DAY_PREFIX = "mimi_study_day_";
const DAY_MS = 86400000;

const VALID_MODES = new Set<string>(["two_step", "context_fill", "listen_meaning"]);
const VALID_LEVELS = new Set<string>(["n5", "n4", "n3", "n2"]);
const VALID_THEMES = new Set<string>(["light", "dark"]);
export const VALID_DAILY_GOALS = [10, 20, 30, 50] as const;
const DEFAULT_DAILY_GOAL = 20;
const ACTIVE_SESSION_VERSION = 1;
const REVIEW_INTERVALS = [1, 3, 7, 14, 30] as const;

export interface MutationNotification {
    userId: string;
    type: SyncEventType;
    payload: Record<string, unknown>;
    localDay: number;
    localDate: string;
    tzOffsetMinutes: number;
}

type MutationListener = (event: MutationNotification) => void;

let activeUserId: string | null = null;
let suppressMutationEmit = false;
let mutationListener: MutationListener | null = null;
const sessionDismissedGuestImports = new Map<string, string>();

export function registerMutationListener(listener: MutationListener | null): void {
    mutationListener = listener;
}

export function getActiveUserId(): string | null {
    return activeUserId;
}

export function isGuestScope(): boolean {
    return activeUserId === null;
}

export function setActiveUser(userId: string | null): void {
    const clean = typeof userId === "string" && userId.trim() ? userId.trim() : null;
    if (activeUserId === clean) return;
    activeUserId = clean;
    emitStreakUpdate();
}

function userKey(userId: string, suffix: string): string {
    return `mimi_u:${userId}:${suffix}`;
}

function resolveScopedKey(guestKey: string, userSuffix: string, explicitUserId?: string | null): string {
    const uid = explicitUserId !== undefined ? explicitUserId : activeUserId;
    if (!uid) return guestKey;
    return userKey(uid, userSuffix);
}

export function fsrsStorageKey(level: string, id: number, userId?: string | null): string {
    const suffix = `fsrs:${level}:${id}`;
    return resolveScopedKey(`mimi_${suffix}`, suffix, userId);
}

export function localDay(date: Date = new Date()): number {
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

export function formatLocalDateKey(date: Date = new Date()): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

export function localDayToDateKey(dayInt: number): string {
    const dt = new Date(dayInt * DAY_MS);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function parseDateKeyAtNoon(key: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const dt = new Date(year, month, day, 12, 0, 0, 0);
    if (dt.getFullYear() !== year || dt.getMonth() !== month || dt.getDate() !== day) {
        return null;
    }
    return dt;
}

function emitMutation(
    type: SyncEventType,
    payload: Record<string, unknown>,
    atDate: Date = new Date()
): void {
    if (suppressMutationEmit || !activeUserId || !mutationListener) return;
    mutationListener({
        userId: activeUserId,
        type,
        payload,
        localDay: localDay(atDate),
        localDate: formatLocalDateKey(atDate),
        tzOffsetMinutes: atDate.getTimezoneOffset()
    });
}

function safeGetItem(key: string): string | null {
    try {
        if (typeof globalThis.localStorage === "undefined") return null;
        return globalThis.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function safeSetItem(key: string, value: string): boolean {
    try {
        if (typeof globalThis.localStorage === "undefined") return false;
        globalThis.localStorage.setItem(key, value);
        return true;
    } catch {
        if (suppressMutationEmit) throw new Error("Không thể lưu tiến độ đã tải về máy.");
        return false;
    }
}

function safeRemoveItem(key: string): boolean {
    try {
        if (typeof globalThis.localStorage === "undefined") return false;
        globalThis.localStorage.removeItem(key);
        return true;
    } catch {
        return false;
    }
}

function readJson<T>(key: string, fallback: T): T {
    const raw = safeGetItem(key);
    if (!raw) return fallback;
    try {
        const parsed = JSON.parse(raw) as T | null | undefined;
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function writeJson(key: string, value: unknown): boolean {
    try {
        return safeSetItem(key, JSON.stringify(value));
    } catch (error) {
        if (suppressMutationEmit) throw error;
        return false;
    }
}

function sanitizeIdArray(arr: unknown): number[] {
    if (!Array.isArray(arr)) return [];
    const seen = new Set<number>();
    const result: number[] = [];
    for (const val of arr) {
        const num = Number(val);
        if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
            seen.add(num);
            result.push(num);
        }
    }
    return result;
}

function cleanSchedule(raw: unknown): Record<string, ReviewEntry> {
    const clean: Record<string, ReviewEntry> = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;
    for (const [id, entry] of Object.entries(raw as Record<string, ReviewEntry>)) {
        if (
            /^[1-9]\d*$/.test(id) &&
            Number.isFinite(entry?.due) &&
            Number.isInteger(entry.stage) &&
            entry.stage >= -1 &&
            entry.stage < REVIEW_INTERVALS.length
        ) {
            clean[id] = { due: entry.due, stage: entry.stage };
        }
    }
    return clean;
}

function getGuestStudyDays(): number[] {
    const days: number[] = [];
    try {
        const store = globalThis.localStorage;
        if (!store) return days;
        for (let index = 0; index < store.length; index++) {
            const key = store.key(index);
            if (!key?.startsWith(STUDY_DAY_PREFIX)) continue;
            const suffix = key.slice(STUDY_DAY_PREFIX.length);
            if (/^\d+$/.test(suffix) && store.getItem(key) === "1") {
                days.push(Number(suffix));
            }
        }
    } catch {
        // Ignore storage scan errors
    }
    return days.sort((a, b) => a - b);
}

function getScopedStudyDays(explicitUserId?: string | null): number[] {
    const uid = explicitUserId !== undefined ? explicitUserId : activeUserId;
    if (!uid) {
        return getGuestStudyDays();
    }
    const raw = readJson<unknown>(userKey(uid, "study_days"), []);
    if (!Array.isArray(raw)) return [];
    const today = localDay(new Date());
    const set = new Set<number>();
    for (const v of raw) {
        const num = Number(v);
        if (Number.isInteger(num) && num >= 0 && num <= today + 1) {
            set.add(num);
        }
    }
    return [...set].sort((a, b) => a - b);
}

export function getStudyDays(): number[] {
    return getScopedStudyDays();
}

export function recordStudyDay(day: number = localDay(new Date())): boolean {
    const today = localDay(new Date());
    if (!Number.isInteger(day) || day < 0 || day > today) return false;

    if (!activeUserId) {
        const key = STUDY_DAY_PREFIX + day;
        return safeGetItem(key) !== "1" && safeSetItem(key, "1");
    }

    const existing = new Set(getScopedStudyDays(activeUserId));
    const isNew = !existing.has(day);
    if (isNew) {
        existing.add(day);
        writeJson(userKey(activeUserId, "study_days"), [...existing].sort((a, b) => a - b));
    }
    return isNew;
}

function recoverGuestBatchDays(batches: Record<string, CompletedBatchRecord>): void {
    if (activeUserId !== null) return;
    for (const batch of Object.values(batches || {})) {
        if (batch?.total > 0 && typeof batch.lastPlayedAt === "string") {
            const dt = new Date(batch.lastPlayedAt);
            if (!Number.isNaN(dt.getTime())) {
                const day = localDay(dt);
                const key = STUDY_DAY_PREFIX + day;
                if (day >= 0 && day <= localDay(new Date()) && safeGetItem(key) !== "1") {
                    safeSetItem(key, "1");
                }
            }
        }
    }
}

export function getStudyStreak(): { current: number; best: number; studiedToday: boolean } {
    const today = localDay(new Date());
    const days = getStudyDays().filter((day) => day <= today);
    let previous: number | undefined;
    let run = 0;
    let best = 0;
    for (const day of days) {
        run = previous !== undefined && day === previous + 1 ? run + 1 : 1;
        best = Math.max(best, run);
        previous = day;
    }
    return {
        current: previous !== undefined && previous >= today - 1 ? run : 0,
        best,
        studiedToday: previous === today
    };
}

export function getReviewSchedule(explicitUserId?: string | null): Record<string, ReviewEntry> {
    const key = resolveScopedKey(LEGACY_KEYS.REVIEWS, "reviews", explicitUserId);
    return cleanSchedule(readJson(key, {}));
}

export function scheduleReview(id: number, correct: boolean): void {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return;

    const key = resolveScopedKey(LEGACY_KEYS.REVIEWS, "reviews");
    const schedule = getReviewSchedule();
    const previous = schedule[String(numId)];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (correct && previous && previous.stage >= 0 && previous.due > today.getTime()) {
        return;
    }

    const stage = correct
        ? Math.min((previous?.stage ?? -1) + 1, REVIEW_INTERVALS.length - 1)
        : -1;
    // Send local midnights so a different stage on the server still respects DST.
    const dueDates = REVIEW_INTERVALS.map(days => {
        const date = new Date(today);
        return date.setDate(date.getDate() + days);
    });
    const entry: ReviewEntry = { due: correct ? dueDates[stage] : today.getTime(), stage };
    schedule[String(numId)] = entry;
    writeJson(key, schedule);

    emitMutation("review_answer", {
        vocabId: numId,
        correct: Boolean(correct),
        dayStart: today.getTime(),
        dueDates,
        due: entry.due,
        stage: entry.stage
    });
}

export function getSavedVocabIds(explicitUserId?: string | null): number[] {
    const key = resolveScopedKey(LEGACY_KEYS.SAVED_VOCAB_IDS, "saved_vocab_ids", explicitUserId);
    return sanitizeIdArray(readJson(key, []));
}

export function setVocabSaved(id: number | string, saved: boolean): boolean {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return false;
    const key = resolveScopedKey(LEGACY_KEYS.SAVED_VOCAB_IDS, "saved_vocab_ids");
    const ids = new Set(getSavedVocabIds());
    const hadBefore = ids.has(numId);
    if (saved) ids.add(numId);
    else ids.delete(numId);
    const ok = writeJson(key, [...ids]);
    if (ok && hadBefore !== Boolean(saved)) {
        emitMutation("vocab_saved", { vocabId: numId, saved: Boolean(saved) });
    }
    return ok;
}

export function getWrongIds(explicitUserId?: string | null): number[] {
    const key = resolveScopedKey(LEGACY_KEYS.WRONG_IDS, "wrong_ids", explicitUserId);
    return sanitizeIdArray(readJson(key, []));
}

export function addWrongId(id: number): number[] {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return getWrongIds();
    const key = resolveScopedKey(LEGACY_KEYS.WRONG_IDS, "wrong_ids");
    const ids = getWrongIds();
    if (!ids.includes(numId)) {
        ids.push(numId);
        writeJson(key, ids);
        emitMutation("vocab_wrong", { vocabId: numId, wrong: true });
    }
    return ids;
}

export function removeWrongId(id: number): number[] {
    const numId = Number(id);
    const key = resolveScopedKey(LEGACY_KEYS.WRONG_IDS, "wrong_ids");
    const prev = getWrongIds();
    const ids = prev.filter((item) => item !== numId);
    writeJson(key, ids);
    if (ids.length !== prev.length) {
        emitMutation("vocab_wrong", { vocabId: numId, wrong: false });
    }
    return ids;
}

export function clearWrongIds(): number[] {
    const prev = getWrongIds();
    const key = resolveScopedKey(LEGACY_KEYS.WRONG_IDS, "wrong_ids");
    writeJson(key, []);
    for (const vocabId of prev) {
        emitMutation("vocab_wrong", { vocabId, wrong: false });
    }
    return [];
}

export function isWrongId(id: number): boolean {
    return getWrongIds().includes(Number(id));
}

export function getMasteredIds(explicitUserId?: string | null): number[] {
    const key = resolveScopedKey(LEGACY_KEYS.MASTERED_IDS, "mastered_ids", explicitUserId);
    return sanitizeIdArray(readJson(key, []));
}

export function addMasteredId(id: number): number[] {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return getMasteredIds();
    const key = resolveScopedKey(LEGACY_KEYS.MASTERED_IDS, "mastered_ids");
    const ids = getMasteredIds();
    if (!ids.includes(numId)) {
        ids.push(numId);
        writeJson(key, ids);
        emitMutation("vocab_mastered", { vocabId: numId, mastered: true });
    }
    return ids;
}

export function removeMasteredId(id: number): void {
    const previous = getMasteredIds();
    const next = previous.filter(vocabId => vocabId !== id);
    if (next.length === previous.length) return;
    writeJson(resolveScopedKey(LEGACY_KEYS.MASTERED_IDS, "mastered_ids"), next);
    emitMutation("vocab_mastered", { vocabId: id, mastered: false });
}

export function getStorageSchemaVersion(): number {
    const raw = Number(safeGetItem(STORAGE_SCHEMA_VERSION_KEY));
    return Number.isInteger(raw) && raw > 0 ? raw : 1;
}

function mergeBatchRecords(
    a: CompletedBatchRecord | undefined,
    b: CompletedBatchRecord | undefined
): CompletedBatchRecord | undefined {
    if (!a) return b;
    if (!b) return a;
    const bestPct = Math.max(a.bestPct, b.bestPct);
    const tsA = Date.parse(a.lastPlayedAt) || 0;
    const tsB = Date.parse(b.lastPlayedAt) || 0;
    const lastPlayedAt = tsB >= tsA ? b.lastPlayedAt : a.lastPlayedAt;
    const total = tsB >= tsA ? (b.total || a.total) : (a.total || b.total);
    return { bestPct, lastPlayedAt, total };
}

export function getCompletedBatchRecord(
    batches: Record<string, CompletedBatchRecord>,
    batchKeyOrStableId: string,
    legacyBatchKey?: string
): CompletedBatchRecord | undefined {
    if (!batches || !batchKeyOrStableId) return undefined;
    let merged: CompletedBatchRecord | undefined;
    for (const key of getBatchLookupKeys(batchKeyOrStableId, legacyBatchKey)) {
        const rec = batches[key];
        if (rec) merged = mergeBatchRecords(merged, rec);
    }
    return merged;
}

export interface BatchIdMigrationResult {
    migratedCount: number;
    mergedCount: number;
    unmappedLegacyKeys: string[];
    backupKey: string;
}

export function migrateCompletedBatchesToStableIds(
    explicitUserId?: string | null
): BatchIdMigrationResult {
    const batchesKey = resolveScopedKey(LEGACY_KEYS.COMPLETED_BATCHES, "completed_batches", explicitUserId);
    const backupKey = resolveScopedKey(
        "mimi_batch_migration_backup",
        "batch_migration_backup",
        explicitUserId
    );
    const original = getCompletedBatches(explicitUserId);
    const originalEntries = Object.entries(original);

    const next: Record<string, CompletedBatchRecord> = {};
    let migratedCount = 0;
    let mergedCount = 0;
    const unmappedLegacyKeys: string[] = [];

    for (const [rawKey, rec] of originalEntries) {
        if (!rec || typeof rec.bestPct !== "number") continue;
        const canonical = canonicalizeBatchKey(rawKey);
        if (rawKey.includes("::") && canonical === rawKey) {
            unmappedLegacyKeys.push(rawKey);
        }
        if (canonical !== rawKey) {
            migratedCount += 1;
        }
        if (next[canonical]) {
            mergedCount += 1;
            next[canonical] = mergeBatchRecords(next[canonical], rec)!;
        } else {
            next[canonical] = { ...rec };
        }
    }

    if (migratedCount > 0) {
        if (!safeGetItem(backupKey)) {
            writeJson(backupKey, {
                version: STORAGE_SCHEMA_VERSION,
                backedUpAt: new Date().toISOString(),
                data: original
            });
        }
        const ok = writeJson(batchesKey, next);
        if (!ok) {
            rollbackCompletedBatchesMigration(explicitUserId);
            throw new Error("Không thể ghi dữ liệu sau chuyển đổi mã chặng; đã khôi phục bản sao lưu.");
        }
        safeSetItem(STORAGE_SCHEMA_VERSION_KEY, String(STORAGE_SCHEMA_VERSION));
    }

    return {
        migratedCount,
        mergedCount,
        unmappedLegacyKeys,
        backupKey
    };
}

export function rollbackCompletedBatchesMigration(explicitUserId?: string | null): boolean {
    const batchesKey = resolveScopedKey(LEGACY_KEYS.COMPLETED_BATCHES, "completed_batches", explicitUserId);
    const backupKey = resolveScopedKey(
        "mimi_batch_migration_backup",
        "batch_migration_backup",
        explicitUserId
    );
    const snapshot = readJson<{ data?: Record<string, CompletedBatchRecord> } | null>(backupKey, null);
    if (!snapshot || !snapshot.data || typeof snapshot.data !== "object") {
        return false;
    }
    return writeJson(batchesKey, snapshot.data);
}

export function getCompletedBatches(explicitUserId?: string | null): Record<string, CompletedBatchRecord> {
    const key = resolveScopedKey(LEGACY_KEYS.COMPLETED_BATCHES, "completed_batches", explicitUserId);
    const data = readJson<unknown>(key, {});
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return data as Record<string, CompletedBatchRecord>;
}

export function recordBatchCompletion(
    batchKey: string,
    correct: number,
    total: number
): Record<string, CompletedBatchRecord> {
    if (!batchKey || !total || total <= 0) return getCompletedBatches();
    const canonicalKey = canonicalizeBatchKey(batchKey);
    const key = resolveScopedKey(LEGACY_KEYS.COMPLETED_BATCHES, "completed_batches");
    const batches = getCompletedBatches();
    const pct = Math.round((correct / total) * 100);
    const prev = getCompletedBatchRecord(batches, canonicalKey, batchKey);
    const bestPct = prev && typeof prev.bestPct === "number" ? Math.max(prev.bestPct, pct) : pct;
    const nowIso = new Date().toISOString();

    batches[canonicalKey] = {
        bestPct,
        lastPlayedAt: nowIso,
        total
    };
    writeJson(key, batches);

    emitMutation("batch_completed", {
        batchKey: canonicalKey,
        bestPct,
        total,
        lastPlayedAt: nowIso
    });
    return batches;
}

export function getStudyMode(): StudyMode {
    const key = resolveScopedKey(LEGACY_KEYS.STUDY_MODE, "study_mode");
    const mode = safeGetItem(key);
    return VALID_MODES.has(mode || "") ? (mode as StudyMode) : "two_step";
}

export function setStudyMode(mode: string): StudyMode {
    const key = resolveScopedKey(LEGACY_KEYS.STUDY_MODE, "study_mode");
    const nextMode: StudyMode = VALID_MODES.has(mode) ? (mode as StudyMode) : "two_step";
    safeSetItem(key, nextMode);
    return nextMode;
}

export function getSelectedLevel(): string {
    const key = resolveScopedKey(LEGACY_KEYS.SELECTED_LEVEL, "selected_level");
    const lvl = safeGetItem(key);
    return VALID_LEVELS.has(lvl || "") ? (lvl as string) : "n3";
}

export function setSelectedLevel(levelId: string): string {
    const key = resolveScopedKey(LEGACY_KEYS.SELECTED_LEVEL, "selected_level");
    const nextLevel = VALID_LEVELS.has(levelId) ? levelId : "n3";
    safeSetItem(key, nextLevel);
    return nextLevel;
}

export function getTheme(): ThemeMode | null {
    const saved = safeGetItem(LEGACY_KEYS.THEME);
    return VALID_THEMES.has(saved || "") ? (saved as ThemeMode) : null;
}

export function setTheme(theme: string): ThemeMode {
    const nextTheme: ThemeMode = VALID_THEMES.has(theme) ? (theme as ThemeMode) : "light";
    safeSetItem(LEGACY_KEYS.THEME, nextTheme);
    return nextTheme;
}

function isNonEmptyString(val: unknown): val is string {
    return typeof val === "string" && val.trim().length > 0;
}

export function sanitizeActiveSession(raw: unknown): SavedActiveSession | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (obj.version !== ACTIVE_SESSION_VERSION) return null;

    const levelId = isNonEmptyString(obj.levelId) ? obj.levelId.trim().toLowerCase() : "";
    const unitId = isNonEmptyString(obj.unitId) ? obj.unitId.trim() : "";
    const part = isNonEmptyString(obj.part) ? obj.part.trim() : "";
    const studyMode = VALID_MODES.has(String(obj.studyMode || ""))
        ? (obj.studyMode as StudyMode)
        : null;
    if (!VALID_LEVELS.has(levelId) || !unitId || !part || !studyMode) return null;

    if (!Array.isArray(obj.questions) || obj.questions.length === 0) return null;

    const cleanQuestions: SerializedQuestion[] = [];
    for (const q of obj.questions) {
        if (!q || typeof q !== "object") return null;
        const qObj = q as Record<string, unknown>;
        const targetId = Number(qObj.targetId);
        if (!Number.isInteger(targetId) || targetId <= 0) return null;

        const qMode = VALID_MODES.has(String(qObj.mode || "")) ? (qObj.mode as StudyMode) : null;
        if (qMode !== studyMode) return null;

        const needsStep1 = studyMode === "two_step" ? Boolean(qObj.needsStep1) : false;
        const rawOptions = Array.isArray(qObj.options) ? qObj.options : [];
        const cleanOptions: QuizOption[] = [];
        for (const opt of rawOptions) {
            if (!opt || typeof opt !== "object") return null;
            const oObj = opt as Record<string, unknown>;
            if (!isNonEmptyString(oObj.text)) return null;
            cleanOptions.push({
                text: oObj.text,
                isCorrect: Boolean(oObj.isCorrect)
            });
        }

        if (studyMode === "context_fill" || studyMode === "listen_meaning" || needsStep1) {
            if (cleanOptions.length < 2 || !cleanOptions.some((o) => o.isCorrect)) {
                return null;
            }
        }

        cleanQuestions.push({
            targetId,
            mode: qMode,
            needsStep1,
            options: cleanOptions
        });
    }

    const total = cleanQuestions.length;
    const currentIndex = Number(obj.currentIndex);
    if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= total) {
        return null;
    }

    const quizStep = Number(obj.quizStep);
    if (!Number.isInteger(quizStep) || quizStep < 1 || quizStep > 3) {
        return null;
    }

    const currentQ = cleanQuestions[currentIndex];
    if ((studyMode === "context_fill" || studyMode === "listen_meaning") && quizStep === 2) return null;
    if (studyMode === "two_step" && !currentQ.needsStep1 && quizStep === 1) return null;

    const correctCount = Number(obj.correctCount);
    const wrongCount = Number(obj.wrongCount);
    if (
        !Number.isInteger(correctCount) ||
        correctCount < 0 ||
        correctCount > total ||
        !Number.isInteger(wrongCount) ||
        wrongCount < 0 ||
        wrongCount > total ||
        correctCount + wrongCount > total
    ) {
        return null;
    }

    const rawQState =
        obj.currentQuestionState && typeof obj.currentQuestionState === "object"
            ? (obj.currentQuestionState as Record<string, unknown>)
            : {};

    let selectedOptionIndex: number | null = null;
    if (rawQState.selectedOptionIndex !== null && rawQState.selectedOptionIndex !== undefined) {
        const idx = Number(rawQState.selectedOptionIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= currentQ.options.length) {
            return null;
        }
        selectedOptionIndex = idx;
    }

    const needsSelectedOption =
        ((studyMode === "context_fill" || studyMode === "listen_meaning") && quizStep === 3) ||
        (studyMode === "two_step" && currentQ.needsStep1 && quizStep >= 2);
    if (needsSelectedOption && selectedOptionIndex === null) {
        return null;
    }

    const cleanAnswerHistory: AnswerHistoryEntry[] = [];
    if (Array.isArray(obj.answerHistory)) {
        const seenIdx = new Set<number>();
        for (const entry of obj.answerHistory) {
            if (!entry || typeof entry !== "object") continue;
            const eObj = entry as Record<string, unknown>;
            const entryIndex = Number(eObj.index);
            const entryTargetId = Number(eObj.targetId);
            if (
                !Number.isInteger(entryIndex) ||
                entryIndex < 0 ||
                entryIndex >= total ||
                seenIdx.has(entryIndex) ||
                !Number.isInteger(entryTargetId) ||
                entryTargetId <= 0
            ) {
                continue;
            }
            const entryMode = VALID_MODES.has(String(eObj.mode || ""))
                ? (eObj.mode as StudyMode)
                : studyMode;
            const entrySelIdx =
                Number.isInteger(Number(eObj.selectedOptionIndex)) &&
                eObj.selectedOptionIndex !== null
                    ? Number(eObj.selectedOptionIndex)
                    : null;
            seenIdx.add(entryIndex);
            cleanAnswerHistory.push({
                index: entryIndex,
                targetId: entryTargetId,
                mode: entryMode,
                needsStep1: entryMode === "two_step" ? Boolean(eObj.needsStep1) : false,
                isCorrect: Boolean(eObj.isCorrect),
                selectedOptionIndex: entrySelIdx,
                selectedOptionText: typeof eObj.selectedOptionText === "string" ? eObj.selectedOptionText : "",
                correctOptionText: typeof eObj.correctOptionText === "string" ? eObj.correctOptionText : "",
                step1Correct: Boolean(eObj.step1Correct),
                step2Correct: eObj.step2Correct === undefined ? true : Boolean(eObj.step2Correct),
                userInput: typeof eObj.userInput === "string" ? eObj.userInput : "",
                overridden: Boolean(eObj.overridden)
            });
        }
        cleanAnswerHistory.sort((a, b) => a.index - b.index);
    }

    return {
        version: ACTIVE_SESSION_VERSION,
        levelId,
        levelCode: isNonEmptyString(obj.levelCode) ? obj.levelCode.trim() : levelId.toUpperCase(),
        unitId,
        unitCode: isNonEmptyString(obj.unitCode) ? obj.unitCode.trim() : unitId,
        part,
        partTitle: typeof obj.partTitle === "string" ? obj.partTitle : "",
        batchKey: isNonEmptyString(obj.batchKey) ? obj.batchKey.trim() : `${unitId}::${part}`,
        label: isNonEmptyString(obj.label) ? obj.label.trim() : `${unitId} • ${part}`,
        studyMode,
        questions: cleanQuestions,
        currentIndex,
        correctCount,
        wrongCount,
        wrongItemIds: sanitizeIdArray(obj.wrongItemIds),
        answerHistory: cleanAnswerHistory,
        quizStep,
        currentQuestionState: {
            selectedOptionIndex,
            step1Correct: Boolean(rawQState.step1Correct),
            step2Correct: rawQState.step2Correct === undefined ? true : Boolean(rawQState.step2Correct),
            userInput: typeof rawQState.userInput === "string" ? rawQState.userInput : "",
            wasInMistakeBankBefore: Boolean(rawQState.wasInMistakeBankBefore),
            addedToBank: Boolean(rawQState.addedToBank),
            graduatedFromBank: Boolean(rawQState.graduatedFromBank),
            overridden: Boolean(rawQState.overridden)
        },
        updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString()
    };
}

export function getActiveSession(): SavedActiveSession | null {
    const key = resolveScopedKey(LEGACY_KEYS.ACTIVE_SESSION, "active_batch_session");
    const rawText = safeGetItem(key);
    if (!rawText) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        safeRemoveItem(key);
        return null;
    }
    const clean = sanitizeActiveSession(parsed);
    if (!clean) {
        safeRemoveItem(key);
        return null;
    }
    return clean;
}

export function saveActiveSession(session: unknown): boolean {
    const key = resolveScopedKey(LEGACY_KEYS.ACTIVE_SESSION, "active_batch_session");
    const clean = sanitizeActiveSession(session);
    if (!clean) return false;
    return writeJson(key, clean);
}

export function clearActiveSession(): boolean {
    const key = resolveScopedKey(LEGACY_KEYS.ACTIVE_SESSION, "active_batch_session");
    return safeRemoveItem(key);
}

export function sanitizeLastCompletedBatch(raw: unknown): LastCompletedBatch | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const levelId = isNonEmptyString(obj.levelId) ? obj.levelId.trim().toLowerCase() : "";
    const unitId = isNonEmptyString(obj.unitId) ? obj.unitId.trim() : "";
    const part = isNonEmptyString(obj.part) ? obj.part.trim() : "";
    if (!VALID_LEVELS.has(levelId) || !unitId || !part) return null;
    return {
        levelId,
        unitId,
        unitCode: isNonEmptyString(obj.unitCode) ? obj.unitCode.trim() : unitId,
        part,
        batchKey: isNonEmptyString(obj.batchKey) ? obj.batchKey.trim() : `${unitId}::${part}`,
        completedAt: typeof obj.completedAt === "string" ? obj.completedAt : new Date().toISOString()
    };
}

export function getLastCompletedBatch(): LastCompletedBatch | null {
    const key = resolveScopedKey(LEGACY_KEYS.LAST_COMPLETED_BATCH, "last_completed_batch");
    const rawText = safeGetItem(key);
    if (!rawText) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        safeRemoveItem(key);
        return null;
    }
    const clean = sanitizeLastCompletedBatch(parsed);
    if (!clean) {
        safeRemoveItem(key);
        return null;
    }
    return clean;
}

export function setLastCompletedBatch(info: unknown): boolean {
    const key = resolveScopedKey(LEGACY_KEYS.LAST_COMPLETED_BATCH, "last_completed_batch");
    const clean = sanitizeLastCompletedBatch(info);
    if (!clean) return false;
    return writeJson(key, clean);
}

export function clearLastCompletedBatch(): boolean {
    const key = resolveScopedKey(LEGACY_KEYS.LAST_COMPLETED_BATCH, "last_completed_batch");
    return safeRemoveItem(key);
}

function cleanDailyLog(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const entries: Array<[string, number]> = [];
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
        if (!parseDateKeyAtNoon(key)) continue;
        const num = Math.floor(Number(val));
        if (Number.isFinite(num) && num > 0) {
            entries.push([key, Math.min(num, 99999)]);
        }
    }
    entries.sort((a, b) => a[0].localeCompare(b[0]));
    const trimmed = entries.slice(-180);
    const clean: Record<string, number> = {};
    for (const [k, v] of trimmed) {
        clean[k] = v;
    }
    return clean;
}

export function emitStreakUpdate(): void {
    try {
        if (typeof globalThis.dispatchEvent === "function" && typeof globalThis.CustomEvent === "function") {
            globalThis.dispatchEvent(new globalThis.CustomEvent("mimi-streak-updated"));
        }
    } catch {
        // Ignore in non-DOM test environments
    }
}

export function getDailyLog(explicitUserId?: string | null): Record<string, number> {
    const key = resolveScopedKey(LEGACY_KEYS.DAILY_LOG, "daily_log", explicitUserId);
    return cleanDailyLog(readJson(key, {}));
}

export function getDailyGoal(explicitUserId?: string | null): number {
    const key = resolveScopedKey(LEGACY_KEYS.DAILY_GOAL, "daily_goal", explicitUserId);
    const raw = Number(safeGetItem(key));
    return (VALID_DAILY_GOALS as readonly number[]).includes(raw) ? raw : DEFAULT_DAILY_GOAL;
}

export function setDailyGoal(goal: number): number {
    const key = resolveScopedKey(LEGACY_KEYS.DAILY_GOAL, "daily_goal");
    const num = Number(goal);
    const nextGoal = (VALID_DAILY_GOALS as readonly number[]).includes(num) ? num : DEFAULT_DAILY_GOAL;
    safeSetItem(key, String(nextGoal));
    emitMutation("daily_goal", { dailyGoal: nextGoal });
    emitStreakUpdate();
    return nextGoal;
}

export function recordStudyActivity(amount: number = 1): StreakStats {
    const delta = Math.max(1, Math.min(500, Math.floor(Number(amount) || 1)));
    const now = new Date();
    recordStudyDay(localDay(now));

    const key = resolveScopedKey(LEGACY_KEYS.DAILY_LOG, "daily_log");
    const log = getDailyLog();
    const todayKey = formatLocalDateKey(now);
    const nextCount = (log[todayKey] || 0) + delta;
    log[todayKey] = nextCount;
    writeJson(key, cleanDailyLog(log));

    emitMutation("study_activity", { delta, studyCount: nextCount }, now);
    emitStreakUpdate();
    return getStreakStats();
}

export function getStreakStats(): StreakStats {
    const { days, ...stats } = getStudyStats(7);
    return { ...stats, last7Days: days };
}

export function getStudyStats(period: 7 | 30) {
    const log = getDailyLog();
    const dailyGoal = getDailyGoal();
    const studyDaysSet = new Set(getStudyDays());
    for (const key of Object.keys(log)) {
        const dt = parseDateKeyAtNoon(key);
        if (dt && log[key] > 0) {
            studyDaysSet.add(localDay(dt));
        }
    }

    const now = new Date();
    const todayDayNum = localDay(now);
    const sortedDays = [...studyDaysSet].filter((d) => d <= todayDayNum).sort((a, b) => a - b);

    let previous: number | undefined;
    let run = 0;
    let best = 0;
    for (const day of sortedDays) {
        run = previous !== undefined && day === previous + 1 ? run + 1 : 1;
        best = Math.max(best, run);
        previous = day;
    }
    const currentStreak = previous !== undefined && previous >= todayDayNum - 1 ? run : 0;
    const longestStreak = Math.max(best, currentStreak);

    const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
    const todayKey = formatLocalDateKey(todayNoon);
    const todayCount = log[todayKey] || (studyDaysSet.has(todayDayNum) ? 1 : 0);
    const studiedToday = todayCount > 0 || studyDaysSet.has(todayDayNum);
    const goalMetToday = todayCount >= dailyGoal;

    const weekdayLabels = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
    const days: StreakDayCell[] = [];
    for (let offset = period - 1; offset >= 0; offset -= 1) {
        const d = new Date(todayNoon.getTime());
        d.setDate(d.getDate() - offset);
        const key = formatLocalDateKey(d);
        const dayInt = localDay(d);
        const count = log[key] || (studyDaysSet.has(dayInt) ? 1 : 0);
        days.push({
            dateKey: key,
            dayLabel: weekdayLabels[d.getDay()],
            count,
            studied: count > 0,
            goalMet: count >= dailyGoal,
            isToday: offset === 0
        });
    }

    return {
        currentStreak,
        longestStreak,
        todayCount,
        dailyGoal,
        studiedToday,
        goalMetToday,
        goalProgressPct: Math.min(100, Math.round((todayCount / dailyGoal) * 100)),
        days
    };
}

// =========================================================
// Guest-to-Account Safe Merge & Shared-Machine Claim Ledger
// =========================================================
function computeGuestFingerprint(): {
    fingerprint: string;
    saved: number[];
    wrong: number[];
    mastered: number[];
    batches: Record<string, CompletedBatchRecord>;
    days: number[];
    dailyLog: Record<string, number>;
} {
    const saved = getSavedVocabIds(null).sort((a, b) => a - b);
    const wrong = getWrongIds(null).sort((a, b) => a - b);
    const mastered = getMasteredIds(null).sort((a, b) => a - b);
    const batches = getCompletedBatches(null);
    const dailyLog = getDailyLog(null);
    const daySet = new Set<number>(getGuestStudyDays());
    for (const [k, v] of Object.entries(dailyLog)) {
        const dt = parseDateKeyAtNoon(k);
        if (dt && v > 0) daySet.add(localDay(dt));
    }
    const days = [...daySet].sort((a, b) => a - b);
    const batchSig = Object.keys(batches)
        .sort()
        .map((k) => `${k}:${batches[k]?.bestPct ?? 0}`)
        .join(",");
    const fingerprint = `s:${saved.join(",")}|w:${wrong.join(",")}|m:${mastered.join(",")}|b:${batchSig}|d:${days.join(",")}`;
    return { fingerprint, saved, wrong, mastered, batches, days, dailyLog };
}

interface GuestClaimLedger {
    fingerprint?: string;
    claimedFingerprints?: string[];
    claimedByUserId?: string;
    claimedAt?: string;
}

function isGuestFingerprintClaimed(fingerprint: string): boolean {
    const ledger = readJson<GuestClaimLedger | null>(GUEST_CLAIM_LEDGER_KEY, null);
    if (!ledger) return false;
    if (ledger.fingerprint === fingerprint) return true;
    if (Array.isArray(ledger.claimedFingerprints) && ledger.claimedFingerprints.includes(fingerprint)) {
        return true;
    }
    return false;
}

export function inspectImportableGuestData(
    forUserId: string,
    options?: { ignoreSessionDismiss?: boolean }
): GuestImportSummary | null {
    if (!forUserId) return null;
    const snap = computeGuestFingerprint();
    const touchedSet = new Set<number>([...snap.saved, ...snap.wrong, ...snap.mastered]);
    const completedBatchCount = Object.keys(snap.batches).length;

    if (touchedSet.size === 0 && completedBatchCount === 0 && snap.days.length === 0) {
        return null;
    }

    if (isGuestFingerprintClaimed(snap.fingerprint)) {
        return null;
    }

    if (
        !options?.ignoreSessionDismiss &&
        sessionDismissedGuestImports.get(forUserId) === snap.fingerprint
    ) {
        return null;
    }

    return {
        fingerprint: snap.fingerprint,
        savedCount: snap.saved.length,
        wrongCount: snap.wrong.length,
        masteredCount: snap.mastered.length,
        totalVocabTouched: touchedSet.size,
        completedBatchCount,
        studyDayCount: snap.days.length
    };
}

export function dismissGuestImportForSession(forUserId: string, fingerprint: string): void {
    if (!forUserId || !fingerprint) return;
    sessionDismissedGuestImports.set(forUserId, fingerprint);
}

export function importGuestDataIntoCurrentUser(): {
    importedVocabCount: number;
    importedBatchCount: number;
} | null {
    if (!activeUserId) return null;
    const uid = activeUserId;
    const snap = computeGuestFingerprint();
    const guestReviews = getReviewSchedule(null);

    // 1. Saved Vocab union
    const userSaved = new Set(getSavedVocabIds(uid));
    for (const id of snap.saved) {
        if (!userSaved.has(id)) {
            userSaved.add(id);
            emitMutation("vocab_saved", { vocabId: id, saved: true });
        }
    }
    writeJson(userKey(uid, "saved_vocab_ids"), [...userSaved]);

    // 2. Wrong Vocab union
    const userWrong = new Set(getWrongIds(uid));
    for (const id of snap.wrong) {
        if (!userWrong.has(id)) {
            userWrong.add(id);
            emitMutation("vocab_wrong", { vocabId: id, wrong: true });
        }
    }
    writeJson(userKey(uid, "wrong_ids"), [...userWrong]);

    // 3. Mastered Vocab union
    const userMastered = new Set(getMasteredIds(uid));
    for (const id of snap.mastered) {
        if (!userMastered.has(id)) {
            userMastered.add(id);
            emitMutation("vocab_mastered", { vocabId: id, mastered: true });
        }
    }
    writeJson(userKey(uid, "mastered_ids"), [...userMastered]);

    // 4. Review schedule merge (keep higher stage / later due)
    const userReviews = getReviewSchedule(uid);
    for (const [idStr, gRev] of Object.entries(guestReviews)) {
        const cur = userReviews[idStr];
        if (!cur || gRev.stage > cur.stage || (gRev.stage === cur.stage && gRev.due > cur.due)) {
            userReviews[idStr] = { due: gRev.due, stage: gRev.stage };
            emitMutation("review_answer", {
                vocabId: Number(idStr),
                imported: true,
                correct: gRev.stage >= 0,
                due: gRev.due,
                stage: gRev.stage
            });
        }
    }
    writeJson(userKey(uid, "reviews"), userReviews);

    // 5. Completed batches merge (GREATEST bestPct, latest lastPlayedAt)
    const userBatches = getCompletedBatches(uid);
    for (const [bKey, gBatch] of Object.entries(snap.batches)) {
        const cur = userBatches[bKey];
        const bestPct = cur ? Math.max(cur.bestPct, gBatch.bestPct) : gBatch.bestPct;
        const lastPlayedAt =
            cur && cur.lastPlayedAt > gBatch.lastPlayedAt ? cur.lastPlayedAt : gBatch.lastPlayedAt;
        const total = gBatch.total || cur?.total || 0;
        userBatches[bKey] = { bestPct, lastPlayedAt, total };
        emitMutation("batch_completed", { batchKey: bKey, bestPct, total, lastPlayedAt });
    }
    writeJson(userKey(uid, "completed_batches"), userBatches);

    // 6. Study days & daily counts merge (preserving exact historical local day!)
    const userDays = new Set(getScopedStudyDays(uid));
    const userLog = getDailyLog(uid);
    for (const dayInt of snap.days) {
        userDays.add(dayInt);
        const dateKey = localDayToDateKey(dayInt);
        const guestCount = snap.dailyLog[dateKey] || 1;
        if (!userLog[dateKey] || guestCount > userLog[dateKey]) {
            userLog[dateKey] = guestCount;
        }
        const noonDate = parseDateKeyAtNoon(dateKey) || new Date(dayInt * DAY_MS);
        emitMutation(
            "study_activity",
            { delta: guestCount, studyCount: userLog[dateKey], imported: true },
            noonDate
        );
    }
    writeJson(userKey(uid, "study_days"), [...userDays].sort((a, b) => a - b));
    writeJson(userKey(uid, "daily_log"), cleanDailyLog(userLog));

    // Record claim so another user on the same shared browser won't re-import this guest snapshot
    const prevLedger = readJson<GuestClaimLedger | null>(GUEST_CLAIM_LEDGER_KEY, null);
    const history = new Set<string>(
        Array.isArray(prevLedger?.claimedFingerprints) ? prevLedger!.claimedFingerprints : []
    );
    if (prevLedger?.fingerprint) history.add(prevLedger.fingerprint);
    history.add(snap.fingerprint);
    const recentFingerprints = [...history].slice(-30);

    writeJson(GUEST_CLAIM_LEDGER_KEY, {
        fingerprint: snap.fingerprint,
        claimedFingerprints: recentFingerprints,
        claimedByUserId: uid,
        claimedAt: new Date().toISOString()
    });
    sessionDismissedGuestImports.delete(uid);

    emitStreakUpdate();
    const touchedVocab = new Set<number>([...snap.saved, ...snap.wrong, ...snap.mastered]);
    return {
        importedVocabCount: touchedVocab.size,
        importedBatchCount: Object.keys(snap.batches).length
    };
}

// =========================================================
// Server Delta Reconciliation (Phase 3 Two-Way Sync)
// =========================================================
export interface ServerSyncDelta {
    dailyGoal?: number | null;
    vocabStates?: Array<{
        vocab_id: number;
        is_saved: boolean;
        is_wrong: boolean;
        is_mastered: boolean;
        review_due_ms: number | null;
        review_stage: number | null;
    }>;
    completedBatches?: Array<{
        batch_key: string;
        best_pct: number;
        total: number;
        last_played_at: string;
    }>;
    studyDays?: Array<{
        local_day: number;
        local_date: string;
        study_count: number;
    }>;
}

export function applyServerSyncDelta(userId: string, delta: ServerSyncDelta): void {
    if (!userId || !delta) return;
    suppressMutationEmit = true;
    try {
        if (
            typeof delta.dailyGoal === "number" &&
            (VALID_DAILY_GOALS as readonly number[]).includes(delta.dailyGoal)
        ) {
            safeSetItem(userKey(userId, "daily_goal"), String(delta.dailyGoal));
        }

        if (Array.isArray(delta.vocabStates) && delta.vocabStates.length > 0) {
            const savedSet = new Set(getSavedVocabIds(userId));
            const wrongSet = new Set(getWrongIds(userId));
            const masteredSet = new Set(getMasteredIds(userId));
            const reviews = getReviewSchedule(userId);

            for (const row of delta.vocabStates) {
                const vid = Number(row.vocab_id);
                if (!Number.isInteger(vid) || vid <= 0) continue;

                if (row.is_saved) savedSet.add(vid);
                else savedSet.delete(vid);

                if (row.is_wrong) wrongSet.add(vid);
                else wrongSet.delete(vid);

                if (row.is_mastered) masteredSet.add(vid);
                else masteredSet.delete(vid);

                if (
                    typeof row.review_due_ms === "number" &&
                    Number.isFinite(row.review_due_ms) &&
                    typeof row.review_stage === "number" &&
                    row.review_stage >= -1 &&
                    row.review_stage < REVIEW_INTERVALS.length
                ) {
                    reviews[String(vid)] = {
                        due: row.review_due_ms,
                        stage: row.review_stage
                    };
                }
            }

            writeJson(userKey(userId, "saved_vocab_ids"), [...savedSet]);
            writeJson(userKey(userId, "wrong_ids"), [...wrongSet]);
            writeJson(userKey(userId, "mastered_ids"), [...masteredSet]);
            writeJson(userKey(userId, "reviews"), reviews);
        }

        if (Array.isArray(delta.completedBatches) && delta.completedBatches.length > 0) {
            const batches = getCompletedBatches(userId);
            for (const row of delta.completedBatches) {
                if (!row.batch_key) continue;
                const canonicalKey = canonicalizeBatchKey(row.batch_key);
                const prev = getCompletedBatchRecord(batches, canonicalKey, row.batch_key);
                const bestPct = prev
                    ? Math.max(prev.bestPct, Math.round(row.best_pct))
                    : Math.round(row.best_pct);
                const lastPlayedAt =
                    prev && Date.parse(prev.lastPlayedAt) > Date.parse(row.last_played_at)
                        ? prev.lastPlayedAt
                        : new Date(row.last_played_at).toISOString();
                batches[canonicalKey] = {
                    bestPct,
                    total: row.total || prev?.total || 0,
                    lastPlayedAt
                };
            }
            writeJson(userKey(userId, "completed_batches"), batches);
        }

        if (Array.isArray(delta.studyDays) && delta.studyDays.length > 0) {
            const daysSet = new Set(getScopedStudyDays(userId));
            const log = getDailyLog(userId);
            for (const row of delta.studyDays) {
                if (Number.isInteger(row.local_day) && row.local_day >= 0) {
                    daysSet.add(row.local_day);
                }
                const dateKey = row.local_date || localDayToDateKey(row.local_day);
                if (parseDateKeyAtNoon(dateKey) && row.study_count > 0) {
                    log[dateKey] = Math.max(log[dateKey] || 0, row.study_count);
                }
            }
            writeJson(userKey(userId, "study_days"), [...daysSet].sort((a, b) => a - b));
            writeJson(userKey(userId, "daily_log"), cleanDailyLog(log));
        }

        if (activeUserId === userId) {
            emitStreakUpdate();
        }
    } finally {
        suppressMutationEmit = false;
    }
}

// =========================================================
// Manual JSON Backup Export / Import (v2 format compatible)
// =========================================================
export function exportBackup(): string {
    const lastCompletedBatch = getLastCompletedBatch();
    const data: Record<string, unknown> = {
        studyDays: getStudyDays(),
        dailyLog: getDailyLog(),
        dailyGoal: getDailyGoal(),
        reviewSchedule: getReviewSchedule(),
        savedVocabIds: getSavedVocabIds(),
        wrongIds: getWrongIds(),
        masteredIds: getMasteredIds(),
        completedBatches: getCompletedBatches(),
        studyMode: getStudyMode(),
        selectedLevel: getSelectedLevel()
    };
    if (lastCompletedBatch) {
        data.lastCompletedBatch = lastCompletedBatch;
    }
    return JSON.stringify(
        {
            app: "mimi-kara-n3",
            version: 2,
            exportedAt: new Date().toISOString(),
            data
        },
        null,
        2
    );
}

export function importBackup(jsonText: string): {
    wrongCount: number;
    masteredCount: number;
    batchCount: number;
} {
    let parsed: unknown;
    try {
        parsed = JSON.parse(jsonText);
    } catch {
        throw new Error("Tệp JSON không hợp lệ hoặc bị hỏng.");
    }

    if (
        !parsed ||
        typeof parsed !== "object" ||
        !("data" in parsed) ||
        !(parsed as { data: unknown }).data ||
        typeof (parsed as { data: unknown }).data !== "object"
    ) {
        throw new Error("Định dạng file sao lưu không đúng chuẩn Mimi Kara N3.");
    }

    const d = (parsed as { data: Record<string, unknown> }).data;
    const cleanWrong = sanitizeIdArray(d.wrongIds);
    const cleanMastered = sanitizeIdArray(d.masteredIds);

    const cleanBatches: Record<string, CompletedBatchRecord> = {};
    if (d.completedBatches && typeof d.completedBatches === "object" && !Array.isArray(d.completedBatches)) {
        for (const [key, val] of Object.entries(d.completedBatches as Record<string, unknown>)) {
            if (val && typeof val === "object" && typeof (val as CompletedBatchRecord).bestPct === "number") {
                const rec = val as CompletedBatchRecord;
                cleanBatches[key] = {
                    bestPct: Math.max(0, Math.min(100, Math.round(rec.bestPct))),
                    lastPlayedAt:
                        typeof rec.lastPlayedAt === "string" ? rec.lastPlayedAt : new Date().toISOString(),
                    total: Number(rec.total) > 0 ? Number(rec.total) : 0
                };
            }
        }
    }

    if (Array.isArray(d.studyDays)) {
        for (const day of d.studyDays) {
            recordStudyDay(Number(day));
        }
    } else {
        recoverGuestBatchDays(cleanBatches);
    }

    writeJson(resolveScopedKey(LEGACY_KEYS.REVIEWS, "reviews"), cleanSchedule(d.reviewSchedule));
    if (Array.isArray(d.savedVocabIds)) {
        writeJson(
            resolveScopedKey(LEGACY_KEYS.SAVED_VOCAB_IDS, "saved_vocab_ids"),
            sanitizeIdArray(d.savedVocabIds)
        );
    }
    writeJson(resolveScopedKey(LEGACY_KEYS.WRONG_IDS, "wrong_ids"), cleanWrong);
    writeJson(resolveScopedKey(LEGACY_KEYS.MASTERED_IDS, "mastered_ids"), cleanMastered);
    writeJson(resolveScopedKey(LEGACY_KEYS.COMPLETED_BATCHES, "completed_batches"), cleanBatches);
    if (typeof d.studyMode === "string") setStudyMode(d.studyMode);
    if (typeof d.selectedLevel === "string") setSelectedLevel(d.selectedLevel);

    if (d.dailyLog) {
        const cleanedLog = cleanDailyLog(d.dailyLog);
        writeJson(resolveScopedKey(LEGACY_KEYS.DAILY_LOG, "daily_log"), cleanedLog);
        for (const key of Object.keys(cleanedLog)) {
            const dt = parseDateKeyAtNoon(key);
            if (dt) recordStudyDay(localDay(dt));
        }
    }
    if (typeof d.dailyGoal === "number") {
        setDailyGoal(d.dailyGoal);
    }

    clearActiveSession();
    const cleanLastBatch = sanitizeLastCompletedBatch(d.lastCompletedBatch);
    if (cleanLastBatch) {
        writeJson(
            resolveScopedKey(LEGACY_KEYS.LAST_COMPLETED_BATCH, "last_completed_batch"),
            cleanLastBatch
        );
    } else {
        clearLastCompletedBatch();
    }

    emitStreakUpdate();
    return {
        wrongCount: cleanWrong.length,
        masteredCount: cleanMastered.length,
        batchCount: Object.keys(cleanBatches).length
    };
}

// Run one-time legacy batch day migration for Guest scope
if (safeGetItem("mimi_streak_migrated") !== "1") {
    recoverGuestBatchDays(getCompletedBatches(null));
    safeSetItem("mimi_streak_migrated", "1");
}
