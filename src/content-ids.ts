/**
 * Chuẩn hóa mã định danh học liệu ổn định (TASK 3.5.4):
 *  - Từ vựng: giữ nguyên ID số nguyên dương duy nhất hiện tại (2.240 từ, không trùng).
 *  - Ngữ pháp: giữ nguyên ID chuỗi duy nhất hiện tại (184 bài N5/N4/N3, không trùng).
 *  - Bài đọc: reading-<unitId> gắn theo mã unit cố định.
 *  - Chặng học: ánh xạ từ khóa cũ `<unitId>::<tên chặng>` sang mã ổn định `batch-<unitId>-<NN>`
 *    và hỗ trợ `item.batchId` độc lập với tên hiển thị lẫn thứ tự hiển thị.
 */

export const LEGACY_BATCH_KEY_TO_STABLE_ID: Readonly<Record<string, string>> = Object.freeze({
    "n5-bai01::Chặng 1": "batch-n5-bai01-01",
    "n5-bai01::Chặng 2": "batch-n5-bai01-02",
    "n5-bai01::ALL": "batch-n5-bai01-all",
    "n5-bai02::Chặng 1": "batch-n5-bai02-01",
    "n5-bai02::Chặng 2": "batch-n5-bai02-02",
    "n5-bai02::ALL": "batch-n5-bai02-all",
    "n5-bai03::Chặng 1": "batch-n5-bai03-01",
    "n5-bai03::Chặng 2": "batch-n5-bai03-02",
    "n5-bai03::ALL": "batch-n5-bai03-all",
    "n5-bai04::Chặng 1": "batch-n5-bai04-01",
    "n5-bai04::Chặng 2": "batch-n5-bai04-02",
    "n5-bai04::ALL": "batch-n5-bai04-all",
    "n5-bai05::Chặng 1": "batch-n5-bai05-01",
    "n5-bai05::Chặng 2": "batch-n5-bai05-02",
    "n5-bai05::ALL": "batch-n5-bai05-all",
    "n5-bai06::Chặng 1": "batch-n5-bai06-01",
    "n5-bai06::Chặng 2": "batch-n5-bai06-02",
    "n5-bai06::ALL": "batch-n5-bai06-all",
    "n5-bai07::Chặng 1": "batch-n5-bai07-01",
    "n5-bai07::Chặng 2": "batch-n5-bai07-02",
    "n5-bai07::ALL": "batch-n5-bai07-all",
    "n5-bai08::Chặng 1": "batch-n5-bai08-01",
    "n5-bai08::Chặng 2": "batch-n5-bai08-02",
    "n5-bai08::ALL": "batch-n5-bai08-all",
    "n5-bai09::Chặng 1": "batch-n5-bai09-01",
    "n5-bai09::Chặng 2": "batch-n5-bai09-02",
    "n5-bai09::ALL": "batch-n5-bai09-all",
    "n5-bai10::Chặng 1": "batch-n5-bai10-01",
    "n5-bai10::Chặng 2": "batch-n5-bai10-02",
    "n5-bai10::ALL": "batch-n5-bai10-all",
    "n5-bai11::Chặng 1": "batch-n5-bai11-01",
    "n5-bai11::Chặng 2": "batch-n5-bai11-02",
    "n5-bai11::ALL": "batch-n5-bai11-all",
    "n5-bai12::Chặng 1": "batch-n5-bai12-01",
    "n5-bai12::Chặng 2": "batch-n5-bai12-02",
    "n5-bai12::ALL": "batch-n5-bai12-all",
    "n5-bai13::Chặng 1": "batch-n5-bai13-01",
    "n5-bai13::Chặng 2": "batch-n5-bai13-02",
    "n5-bai13::ALL": "batch-n5-bai13-all",
    "n5-bai14::Chặng 1": "batch-n5-bai14-01",
    "n5-bai14::Chặng 2": "batch-n5-bai14-02",
    "n5-bai14::ALL": "batch-n5-bai14-all",
    "n5-bai15::Chặng 1": "batch-n5-bai15-01",
    "n5-bai15::ALL": "batch-n5-bai15-all",
    "n5-bai16::Chặng 1": "batch-n5-bai16-01",
    "n5-bai16::Chặng 2": "batch-n5-bai16-02",
    "n5-bai16::ALL": "batch-n5-bai16-all",
    "n5-bai17::Chặng 1": "batch-n5-bai17-01",
    "n5-bai17::Chặng 2": "batch-n5-bai17-02",
    "n5-bai17::ALL": "batch-n5-bai17-all",
    "n5-bai18::Chặng 1": "batch-n5-bai18-01",
    "n5-bai18::ALL": "batch-n5-bai18-all",
    "n5-bai19::Chặng 1": "batch-n5-bai19-01",
    "n5-bai19::ALL": "batch-n5-bai19-all",
    "n5-bai20::Chặng 1": "batch-n5-bai20-01",
    "n5-bai20::ALL": "batch-n5-bai20-all",
    "n5-bai21::Chặng 1": "batch-n5-bai21-01",
    "n5-bai21::Chặng 2": "batch-n5-bai21-02",
    "n5-bai21::ALL": "batch-n5-bai21-all",
    "n5-bai22::Chặng 1": "batch-n5-bai22-01",
    "n5-bai22::ALL": "batch-n5-bai22-all",
    "n5-bai23::Chặng 1": "batch-n5-bai23-01",
    "n5-bai23::ALL": "batch-n5-bai23-all",
    "n5-bai24::Chặng 1": "batch-n5-bai24-01",
    "n5-bai24::ALL": "batch-n5-bai24-all",
    "n5-bai25::Chặng 1": "batch-n5-bai25-01",
    "n5-bai25::ALL": "batch-n5-bai25-all",
    "n4-bai26::Chặng 1": "batch-n4-bai26-01",
    "n4-bai26::Chặng 2": "batch-n4-bai26-02",
    "n4-bai26::ALL": "batch-n4-bai26-all",
    "n4-bai27::Chặng 1": "batch-n4-bai27-01",
    "n4-bai27::Chặng 2": "batch-n4-bai27-02",
    "n4-bai27::ALL": "batch-n4-bai27-all",
    "n4-bai28::Chặng 1": "batch-n4-bai28-01",
    "n4-bai28::Chặng 2": "batch-n4-bai28-02",
    "n4-bai28::ALL": "batch-n4-bai28-all",
    "n4-bai29::Chặng 1": "batch-n4-bai29-01",
    "n4-bai29::Chặng 2": "batch-n4-bai29-02",
    "n4-bai29::ALL": "batch-n4-bai29-all",
    "n4-bai30::Chặng 1": "batch-n4-bai30-01",
    "n4-bai30::Chặng 2": "batch-n4-bai30-02",
    "n4-bai30::ALL": "batch-n4-bai30-all",
    "n4-bai31::Chặng 1": "batch-n4-bai31-01",
    "n4-bai31::Chặng 2": "batch-n4-bai31-02",
    "n4-bai31::ALL": "batch-n4-bai31-all",
    "n4-bai32::Chặng 1": "batch-n4-bai32-01",
    "n4-bai32::Chặng 2": "batch-n4-bai32-02",
    "n4-bai32::ALL": "batch-n4-bai32-all",
    "n4-bai33::Chặng 1": "batch-n4-bai33-01",
    "n4-bai33::Chặng 2": "batch-n4-bai33-02",
    "n4-bai33::ALL": "batch-n4-bai33-all",
    "n4-bai34::Chặng 1": "batch-n4-bai34-01",
    "n4-bai34::Chặng 2": "batch-n4-bai34-02",
    "n4-bai34::ALL": "batch-n4-bai34-all",
    "n4-bai35::Chặng 1": "batch-n4-bai35-01",
    "n4-bai35::Chặng 2": "batch-n4-bai35-02",
    "n4-bai35::ALL": "batch-n4-bai35-all",
    "n4-bai36::Chặng 1": "batch-n4-bai36-01",
    "n4-bai36::Chặng 2": "batch-n4-bai36-02",
    "n4-bai36::ALL": "batch-n4-bai36-all",
    "n4-bai37::Chặng 1": "batch-n4-bai37-01",
    "n4-bai37::Chặng 2": "batch-n4-bai37-02",
    "n4-bai37::ALL": "batch-n4-bai37-all",
    "n4-bai38::Chặng 1": "batch-n4-bai38-01",
    "n4-bai38::Chặng 2": "batch-n4-bai38-02",
    "n4-bai38::ALL": "batch-n4-bai38-all",
    "n4-bai39::Chặng 1": "batch-n4-bai39-01",
    "n4-bai39::Chặng 2": "batch-n4-bai39-02",
    "n4-bai39::ALL": "batch-n4-bai39-all",
    "n4-bai40::Chặng 1": "batch-n4-bai40-01",
    "n4-bai40::Chặng 2": "batch-n4-bai40-02",
    "n4-bai40::ALL": "batch-n4-bai40-all",
    "n4-bai41::Chặng 1": "batch-n4-bai41-01",
    "n4-bai41::Chặng 2": "batch-n4-bai41-02",
    "n4-bai41::ALL": "batch-n4-bai41-all",
    "n4-bai42::Chặng 1": "batch-n4-bai42-01",
    "n4-bai42::Chặng 2": "batch-n4-bai42-02",
    "n4-bai42::ALL": "batch-n4-bai42-all",
    "n4-bai43::Chặng 1": "batch-n4-bai43-01",
    "n4-bai43::Chặng 2": "batch-n4-bai43-02",
    "n4-bai43::ALL": "batch-n4-bai43-all",
    "n4-bai44::Chặng 1": "batch-n4-bai44-01",
    "n4-bai44::Chặng 2": "batch-n4-bai44-02",
    "n4-bai44::ALL": "batch-n4-bai44-all",
    "n4-bai45::Chặng 1": "batch-n4-bai45-01",
    "n4-bai45::Chặng 2": "batch-n4-bai45-02",
    "n4-bai45::ALL": "batch-n4-bai45-all",
    "n4-bai46::Chặng 1": "batch-n4-bai46-01",
    "n4-bai46::Chặng 2": "batch-n4-bai46-02",
    "n4-bai46::ALL": "batch-n4-bai46-all",
    "n4-bai47::Chặng 1": "batch-n4-bai47-01",
    "n4-bai47::Chặng 2": "batch-n4-bai47-02",
    "n4-bai47::ALL": "batch-n4-bai47-all",
    "n4-bai48::Chặng 1": "batch-n4-bai48-01",
    "n4-bai48::Chặng 2": "batch-n4-bai48-02",
    "n4-bai48::ALL": "batch-n4-bai48-all",
    "n4-bai49::Chặng 1": "batch-n4-bai49-01",
    "n4-bai49::Chặng 2": "batch-n4-bai49-02",
    "n4-bai49::ALL": "batch-n4-bai49-all",
    "n4-bai50::Chặng 1": "batch-n4-bai50-01",
    "n4-bai50::Chặng 2": "batch-n4-bai50-02",
    "n4-bai50::ALL": "batch-n4-bai50-all",
    "unit01::Chặng 1 (001~030)": "batch-unit01-01",
    "unit01::Chặng 2 (031~060)": "batch-unit01-02",
    "unit01::Chặng 3 (061~090)": "batch-unit01-03",
    "unit01::Chặng 4 (091~120)": "batch-unit01-04",
    "unit01::ALL": "batch-unit01-all",
    "unit02::Chặng 1 (121~145)": "batch-unit02-01",
    "unit02::Chặng 2 (146~170)": "batch-unit02-02",
    "unit02::Chặng 3 (171~195)": "batch-unit02-03",
    "unit02::Chặng 4 (196~220)": "batch-unit02-04",
    "unit02::Chặng 5 (221~240)": "batch-unit02-05",
    "unit02::Chặng 6 (241~258)": "batch-unit02-06",
    "unit02::ALL": "batch-unit02-all",
    "unit03::Chặng 1 (259~283)": "batch-unit03-01",
    "unit03::Chặng 2 (284~308)": "batch-unit03-02",
    "unit03::ALL": "batch-unit03-all",
    "unit04::Chặng 1 (309~333)": "batch-unit04-01",
    "unit04::Chặng 2 (334~358)": "batch-unit04-02",
    "unit04::ALL": "batch-unit04-all",
    "unit05::Chặng 1 (359~383)": "batch-unit05-01",
    "unit05::Chặng 2 (384~408)": "batch-unit05-02",
    "unit05::ALL": "batch-unit05-all",
    "unit06::Chặng 1 (409~433)": "batch-unit06-01",
    "unit06::Chặng 2 (434~458)": "batch-unit06-02",
    "unit06::ALL": "batch-unit06-all",
    "unit07::Chặng 1 (459~483)": "batch-unit07-01",
    "unit07::Chặng 2 (484~508)": "batch-unit07-02",
    "unit07::ALL": "batch-unit07-all",
    "unit08::Chặng 1 (509~533)": "batch-unit08-01",
    "unit08::Chặng 2 (534~558)": "batch-unit08-02",
    "unit08::ALL": "batch-unit08-all",
    "unit09::Chặng 1 (559~583)": "batch-unit09-01",
    "unit09::Chặng 2 (584~608)": "batch-unit09-02",
    "unit09::ALL": "batch-unit09-all",
    "unit10::Chặng 1 (609~633)": "batch-unit10-01",
    "unit10::Chặng 2 (634~658)": "batch-unit10-02",
    "unit10::ALL": "batch-unit10-all",
    "unit11::Chặng 1 (659~686)": "batch-unit11-01",
    "unit11::Chặng 2 (687~713)": "batch-unit11-02",
    "unit11::ALL": "batch-unit11-all",
    "unit12::Chặng 1 (714~741)": "batch-unit12-01",
    "unit12::Chặng 2 (742~768)": "batch-unit12-02",
    "unit12::ALL": "batch-unit12-all",
    "unit13::Chặng 1 (769~796)": "batch-unit13-01",
    "unit13::Chặng 2 (797~824)": "batch-unit13-02",
    "unit13::ALL": "batch-unit13-all",
    "unit14::Chặng 1 (825~852)": "batch-unit14-01",
    "unit14::Chặng 2 (853~880)": "batch-unit14-02",
    "unit14::ALL": "batch-unit14-all"
});

const reverseMap: Record<string, string[]> = {};
for (const [legacy, stable] of Object.entries(LEGACY_BATCH_KEY_TO_STABLE_ID)) {
    if (!reverseMap[stable]) reverseMap[stable] = [];
    reverseMap[stable].push(legacy);
}

export const STABLE_ID_TO_LEGACY_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze(
    Object.fromEntries(Object.entries(reverseMap).map(([k, v]) => [k, Object.freeze(v)]))
);

export function stableVocabId(vocabId: number): string {
    return `vocab-${vocabId}`;
}

export function stableReadingId(unitId: string): string {
    return `reading-${String(unitId || "").trim()}`;
}

function deterministicShortHash(input: string): string {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36).padStart(7, "0");
}

export function canonicalizeBatchKey(rawKey: string): string {
    const trimmed = String(rawKey || "").trim();
    if (!trimmed) return "";
    return LEGACY_BATCH_KEY_TO_STABLE_ID[trimmed] || trimmed;
}

export function resolveStableBatchId(
    unitId: string,
    partName: string,
    explicitBatchId?: string | null
): string {
    const explicit = String(explicitBatchId || "").trim();
    if (explicit) return explicit;
    const cleanUnit = String(unitId || "").trim();
    const cleanPart = String(partName || "Tổng hợp").trim();
    const legacyKey = `${cleanUnit}::${cleanPart}`;
    if (LEGACY_BATCH_KEY_TO_STABLE_ID[legacyKey]) {
        return LEGACY_BATCH_KEY_TO_STABLE_ID[legacyKey];
    }
    return `batch-${cleanUnit}-${deterministicShortHash(legacyKey)}`;
}

export function getLegacyBatchKeysForStableId(stableId: string): readonly string[] {
    const clean = canonicalizeBatchKey(stableId);
    return STABLE_ID_TO_LEGACY_KEYS[clean] || [];
}

export function getBatchLookupKeys(batchKeyOrStableId: string, legacyKey?: string): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    const add = (k?: string) => {
        const clean = String(k || "").trim();
        if (clean && !seen.has(clean)) {
            seen.add(clean);
            result.push(clean);
        }
    };
    const canonical = canonicalizeBatchKey(batchKeyOrStableId);
    add(canonical);
    add(batchKeyOrStableId);
    add(legacyKey);
    for (const alias of getLegacyBatchKeysForStableId(canonical)) {
        add(alias);
    }
    return result;
}

export interface ContentIdValidationResult {
    ok: boolean;
    duplicateVocabIds: number[];
    duplicateGrammarIds: string[];
    duplicateBatchIds: string[];
    unmappedLegacyBatchKeys: string[];
    invalidMappings: string[];
}

export function validateContentIdRegistry(input: {
    vocabIds?: number[];
    grammarIds?: string[];
    batchDefs?: Array<{ unitId: string; part: string; batchId?: string }>;
    legacyKeysToCheck?: string[];
    mappingOverride?: Record<string, string>;
}): ContentIdValidationResult {
    const mapping = input.mappingOverride || LEGACY_BATCH_KEY_TO_STABLE_ID;
    const duplicateVocabIds: number[] = [];
    const seenVocab = new Set<number>();
    for (const id of input.vocabIds || []) {
        if (!Number.isInteger(id) || id <= 0 || seenVocab.has(id)) {
            duplicateVocabIds.push(id);
        } else {
            seenVocab.add(id);
        }
    }

    const duplicateGrammarIds: string[] = [];
    const seenGrammar = new Set<string>();
    for (const raw of input.grammarIds || []) {
        const id = String(raw || "").trim();
        if (!id || seenGrammar.has(id)) {
            duplicateGrammarIds.push(id);
        } else {
            seenGrammar.add(id);
        }
    }

    const duplicateBatchIds: string[] = [];
    const seenBatch = new Set<string>();
    for (const b of input.batchDefs || []) {
        const stable = b.batchId ? b.batchId.trim() : resolveStableBatchId(b.unitId, b.part);
        if (!stable || seenBatch.has(stable)) {
            duplicateBatchIds.push(stable);
        } else {
            seenBatch.add(stable);
        }
    }

    const invalidMappings: string[] = [];
    const targetToLegacy = new Map<string, string>();
    for (const [legacy, stable] of Object.entries(mapping)) {
        const cleanLegacy = String(legacy || "").trim();
        const cleanStable = String(stable || "").trim();
        if (!cleanLegacy || !cleanStable || cleanStable.includes("::")) {
            invalidMappings.push(`${legacy} -> ${stable}`);
            continue;
        }
        const existing = targetToLegacy.get(cleanStable);
        if (existing && existing !== cleanLegacy) {
            invalidMappings.push(`Duplicate target ${cleanStable}: ${existing} vs ${cleanLegacy}`);
        } else {
            targetToLegacy.set(cleanStable, cleanLegacy);
        }
    }

    const unmappedLegacyBatchKeys: string[] = [];
    for (const rawKey of input.legacyKeysToCheck || []) {
        const k = String(rawKey || "").trim();
        if (!k) continue;
        if (k.includes("::") && !mapping[k]) {
            unmappedLegacyBatchKeys.push(k);
        }
    }

    return {
        ok:
            duplicateVocabIds.length === 0 &&
            duplicateGrammarIds.length === 0 &&
            duplicateBatchIds.length === 0 &&
            unmappedLegacyBatchKeys.length === 0 &&
            invalidMappings.length === 0,
        duplicateVocabIds,
        duplicateGrammarIds,
        duplicateBatchIds,
        unmappedLegacyBatchKeys,
        invalidMappings
    };
}
