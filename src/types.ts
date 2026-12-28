export type LevelId = "n5" | "n4" | "n3" | "n2";
export type StudyMode = "two_step" | "context_fill" | "listen_meaning";
export type ThemeMode = "light" | "dark";
export type ScreenId =
    | "selection-screen"
    | "library-screen"
    | "progress-screen"
    | "batch-preview-screen"
    | "flashcard-screen"
    | "quiz-screen"
    | "summary-screen"
    | "session-review-screen"
    | "mistake-bank-screen";

export interface RawVocabItem {
    id: number;
    batchId?: string;
    part?: string;
    partTitle?: string;
    word: string;
    reading: string;
    pos?: string;
    meaning: string;
    synonyms?: string[];
    sentence?: string;
    sentenceVi?: string;
    note?: string;
}

export interface VocabItem extends RawVocabItem {
    level: string;
    unitId: string;
    unitCode: string;
    unitTitle: string;
}

export interface VocabBatch {
    part: string;
    partTitle: string;
    batchKey: string;
    legacyBatchKey?: string;
    items: VocabItem[];
}

export interface RawUnitData {
    id: string;
    level?: string;
    code: string;
    title: string;
    range: string;
    batchSize?: number;
    items: RawVocabItem[];
}

export interface UnitData extends Omit<RawUnitData, "items"> {
    level: string;
    items: VocabItem[];
    batches: VocabBatch[];
}

export interface ManifestUnitRef {
    id: string;
    file: string;
}

export interface LevelManifestEntry {
    id: string;
    code: string;
    name: string;
    subtitle?: string;
    accent?: string;
    units: ManifestUnitRef[];
}

export interface QuizOption {
    text: string;
    isCorrect: boolean;
}

export interface QuizQuestion {
    target: VocabItem;
    mode: StudyMode;
    needsStep1: boolean;
    options: QuizOption[];
}

export interface SerializedQuestion {
    targetId: number;
    mode: StudyMode;
    needsStep1: boolean;
    options: QuizOption[];
}

export interface AnswerHistoryEntry {
    index: number;
    targetId: number;
    mode: StudyMode;
    needsStep1: boolean;
    isCorrect: boolean;
    selectedOptionIndex: number | null;
    selectedOptionText: string;
    correctOptionText: string;
    step1Correct: boolean;
    step2Correct: boolean;
    userInput: string;
    overridden: boolean;
}

export interface CurrentQuestionState {
    selectedOptionIndex: number | null;
    step1Correct: boolean;
    step2Correct: boolean;
    userInput: string;
    wasInMistakeBankBefore: boolean;
    addedToBank: boolean;
    graduatedFromBank: boolean;
    overridden: boolean;
}

export interface CurrentQuestionResult extends CurrentQuestionState {
    target: VocabItem;
}

export interface SavedActiveSession {
    version: number;
    levelId: string;
    levelCode: string;
    unitId: string;
    unitCode: string;
    part: string;
    partTitle: string;
    batchKey: string;
    label: string;
    studyMode: StudyMode;
    questions: SerializedQuestion[];
    currentIndex: number;
    correctCount: number;
    wrongCount: number;
    wrongItemIds: number[];
    answerHistory: AnswerHistoryEntry[];
    quizStep: number;
    currentQuestionState: CurrentQuestionState;
    updatedAt: string;
}

export interface LastCompletedBatch {
    levelId: string;
    unitId: string;
    unitCode: string;
    part: string;
    batchKey: string;
    completedAt: string;
}

export interface CompletedBatchRecord {
    bestPct: number;
    lastPlayedAt: string;
    total: number;
}

export interface ReviewEntry {
    due: number;
    stage: number;
}

export interface StreakDayCell {
    dateKey: string;
    dayLabel: string;
    count: number;
    studied: boolean;
    goalMet: boolean;
    isToday: boolean;
}

export interface StreakStats {
    currentStreak: number;
    longestStreak: number;
    todayCount: number;
    dailyGoal: number;
    studiedToday: boolean;
    goalMetToday: boolean;
    goalProgressPct: number;
    last7Days: StreakDayCell[];
}

export interface ReadingStory {
    title: string;
    passage: string;
    passageVi?: string;
    question: string;
    answer: string;
    others: string[];
}

export interface GrammarPoint {
    pattern: string;
    rule: string;
}

export interface GrammarExample {
    jp: string;
    romaji?: string;
    vi?: string;
    en?: string;
}

export interface GrammarLesson {
    id?: string;
    code?: string;
    topic?: string;
    pattern: string;
    romaji?: string;
    usage?: string;
    rule?: string;
    points?: GrammarPoint[];
    example?: string;
    exampleRomaji?: string;
    translation?: string;
    examples?: GrammarExample[];
    question?: string;
    options?: string[];
    correct?: number;
    explanation?: string;
}

export interface SessionMeta {
    label: string;
    batchKey?: string | null;
    levelId?: string | null;
    levelCode?: string | null;
    unitId?: string | null;
    unitCode?: string | null;
    part?: string | null;
    partTitle?: string;
    isBatchSession?: boolean;
    isMistakeBank?: boolean;
    isDailyReview?: boolean;
    studyMode?: StudyMode;
    sourceItems?: VocabItem[] | null;
}

export interface OrderedBatchEntry {
    levelMeta: LevelManifestEntry;
    unit: UnitData;
    batch: VocabBatch;
}

// =========================================================
// Auth & Sync Types (Phase 2 & Phase 3)
// =========================================================
export type SyncEventType =
    | "vocab_saved"
    | "vocab_wrong"
    | "vocab_mastered"
    | "review_answer"
    | "batch_completed"
    | "study_activity"
    | "daily_goal";

export interface OutboxEvent {
    seq?: number;
    eventId: string;
    userId: string;
    type: SyncEventType;
    payload: Record<string, unknown>;
    localDay: number;
    localDate: string;
    tzOffsetMinutes: number;
    createdAt: string;
}

export type SyncStateKind =
    | "guest"
    | "synced"
    | "pending"
    | "syncing"
    | "offline"
    | "reauth"
    | "error";

export interface SyncStatusSnapshot {
    kind: SyncStateKind;
    pendingCount: number;
    lastSyncedAt: string | null;
    errorMessage?: string;
    errorCategory?: "offline" | "auth" | "validation" | "config" | "network";
}

export interface AuthUserProfile {
    id: string;
    email: string;
    displayName: string;
    avatarUrl: string;
}

export interface GuestImportSummary {
    fingerprint: string;
    savedCount: number;
    wrongCount: number;
    masteredCount: number;
    totalVocabTouched: number;
    completedBatchCount: number;
    studyDayCount: number;
}
