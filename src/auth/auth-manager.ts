import { getAppRootUrl, isSupabaseConfigured } from "../config";
import * as Storage from "../storage";
import { countUserOutboxEvents } from "../sync/outbox";
import type { AuthUserProfile, GuestImportSummary, SyncStatusSnapshot } from "../types";
import { getSupabaseClient, mapSupabaseUserToProfile } from "./supabase-client";

export interface AuthNotice {
    kind: "info" | "success" | "warning" | "error";
    message: string;
}

export interface AuthSnapshot {
    configured: boolean;
    initializing: boolean;
    signingIn: boolean;
    user: AuthUserProfile | null;
    syncStatus: SyncStatusSnapshot;
    pendingGuestImport: GuestImportSummary | null;
    hasManualGuestImport: boolean;
    notice: AuthNotice | null;
}

export interface AuthAdapter {
    isConfigured: () => boolean;
    getInitialUser: () => Promise<AuthUserProfile | null>;
    onAuthStateChange: (
        cb: (event: string, user: AuthUserProfile | null) => void
    ) => () => void;
    signInWithGoogle: (redirectTo: string) => Promise<{ error?: string | null }>;
    signInWithPassword?: (
        email: string,
        password: string
    ) => Promise<{ user?: AuthUserProfile | null; error?: string | null }>;
    signUpWithPassword?: (
        displayName: string,
        email: string,
        password: string,
        redirectTo: string
    ) => Promise<{
        user?: AuthUserProfile | null;
        needsEmailConfirmation?: boolean;
        error?: string | null;
    }>;
    signOut: () => Promise<{ error?: string | null }>;
}

export interface AccountLifecycleHooks {
    onBeforeAccountSwitch: (outgoingUserId: string | null) => void;
    onAfterAccountSwitch: (incomingUserId: string | null) => Promise<void>;
}

type AuthStateListener = (snapshot: AuthSnapshot) => void;

const OAUTH_SENSITIVE_QUERY_KEYS = [
    "code",
    "state",
    "error",
    "error_code",
    "error_description"
] as const;

const OAUTH_SENSITIVE_HASH_KEYS = [
    "access_token",
    "refresh_token",
    "provider_token",
    "provider_refresh_token",
    "expires_in",
    "expires_at",
    "token_type",
    "error",
    "error_code",
    "error_description"
] as const;

function createSupabaseAuthAdapter(): AuthAdapter {
    return {
        isConfigured: () => isSupabaseConfigured(),
        async getInitialUser() {
            const client = getSupabaseClient();
            if (!client) return null;
            const { data, error } = await client.auth.getSession();
            if (error) {
                console.warn("[Auth] Không thể đọc phiên đăng nhập:", error.message);
                return null;
            }
            return mapSupabaseUserToProfile(data.session?.user);
        },
        onAuthStateChange(cb) {
            const client = getSupabaseClient();
            if (!client) return () => {};
            const { data } = client.auth.onAuthStateChange((event, session) => {
                cb(event, mapSupabaseUserToProfile(session?.user));
            });
            return () => {
                data.subscription.unsubscribe();
            };
        },
        async signInWithGoogle(redirectTo: string) {
            const client = getSupabaseClient();
            if (!client) {
                return {
                    error: "Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY."
                };
            }
            const { error } = await client.auth.signInWithOAuth({
                provider: "google",
                options: {
                    redirectTo
                }
            });
            return { error: error ? error.message : null };
        },
        async signInWithPassword(email: string, password: string) {
            const client = getSupabaseClient();
            if (!client) {
                return {
                    error: "Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY."
                };
            }
            const { data, error } = await client.auth.signInWithPassword({
                email,
                password
            });
            if (error) return { error: error.message };
            return { user: mapSupabaseUserToProfile(data.user), error: null };
        },
        async signUpWithPassword(
            displayName: string,
            email: string,
            password: string,
            redirectTo: string
        ) {
            const client = getSupabaseClient();
            if (!client) {
                return {
                    error: "Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY."
                };
            }
            const cleanName = displayName.trim();
            const { data, error } = await client.auth.signUp({
                email,
                password,
                options: {
                    emailRedirectTo: redirectTo,
                    data: cleanName
                        ? {
                              full_name: cleanName,
                              name: cleanName
                          }
                        : undefined
                }
            });
            if (error) return { error: error.message };
            const mapped = mapSupabaseUserToProfile(data.session?.user ?? null);
            const needsEmailConfirmation = Boolean(data.user && !data.session);
            return {
                user: mapped,
                needsEmailConfirmation,
                error: null
            };
        },
        async signOut() {
            const client = getSupabaseClient();
            if (!client) return { error: null };
            const { error } = await client.auth.signOut();
            if (error) {
                // Ensure shared devices still clear local browser session even when offline
                await client.auth.signOut({ scope: "local" }).catch(() => {});
            }
            return { error: null };
        }
    };
}

export function extractOAuthErrorFromLocation(href: string): AuthNotice | null {
    try {
        const url = new URL(href);
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
        const errCode =
            url.searchParams.get("error") ||
            hashParams.get("error") ||
            url.searchParams.get("error_code") ||
            hashParams.get("error_code") ||
            "";
        const errDesc =
            url.searchParams.get("error_description") ||
            hashParams.get("error_description") ||
            "";

        if (!errCode && !errDesc) return null;

        const combined = `${errCode} ${errDesc}`.toLowerCase();
        if (
            errCode === "access_denied" ||
            combined.includes("cancel") ||
            combined.includes("access_denied")
        ) {
            return {
                kind: "info",
                message:
                    "Bạn đã hủy đăng nhập Google. Bạn vẫn có thể tiếp tục học bình thường ở chế độ Khách."
            };
        }

        return {
            kind: "warning",
            message:
                "Không thể hoàn tất đăng nhập Google. Bạn vẫn đang ở chế độ Khách và có thể thử lại bất cứ lúc nào."
        };
    } catch {
        return null;
    }
}

export function buildCleanLocationUrl(href: string): { changed: boolean; cleanRelativeUrl: string } {
    const url = new URL(href);
    let changed = false;

    for (const k of OAUTH_SENSITIVE_QUERY_KEYS) {
        if (url.searchParams.has(k)) {
            url.searchParams.delete(k);
            changed = true;
        }
    }

    let cleanHash = url.hash;
    if (cleanHash && cleanHash.length > 1) {
        const hashBody = cleanHash.slice(1);
        if (hashBody.includes("=")) {
            const hp = new URLSearchParams(hashBody);
            let hashModified = false;
            for (const k of OAUTH_SENSITIVE_HASH_KEYS) {
                if (hp.has(k)) {
                    hp.delete(k);
                    hashModified = true;
                    changed = true;
                }
            }
            if (hashModified) {
                const rest = hp.toString();
                cleanHash = rest ? `#${rest}` : "";
            }
        }
    }

    const search = url.searchParams.toString();
    const cleanRelativeUrl = `${url.pathname}${search ? `?${search}` : ""}${cleanHash}`;
    return { changed, cleanRelativeUrl };
}

function scrubBrowserUrlIfNeeded(): void {
    if (typeof window === "undefined" || !window.location || !window.history?.replaceState) return;
    try {
        const { changed, cleanRelativeUrl } = buildCleanLocationUrl(window.location.href);
        if (changed) {
            window.history.replaceState({}, globalThis.document?.title || "", cleanRelativeUrl);
        }
    } catch {
        // Ignore history errors in restricted frames
    }
}

let adapter: AuthAdapter = createSupabaseAuthAdapter();
let lifecycleHooks: AccountLifecycleHooks | null = null;
let unsubscribeAdapter: (() => void) | null = null;
let transitionChain: Promise<void> = Promise.resolve();
const stateListeners = new Set<AuthStateListener>();

let snapshot: AuthSnapshot = {
    configured: adapter.isConfigured(),
    initializing: true,
    signingIn: false,
    user: null,
    syncStatus: {
        kind: "guest",
        pendingCount: 0,
        lastSyncedAt: null
    },
    pendingGuestImport: null,
    hasManualGuestImport: false,
    notice: null
};

function emitSnapshot(): void {
    const copy: AuthSnapshot = {
        ...snapshot,
        user: snapshot.user ? { ...snapshot.user } : null,
        syncStatus: { ...snapshot.syncStatus },
        pendingGuestImport: snapshot.pendingGuestImport
            ? { ...snapshot.pendingGuestImport }
            : null,
        notice: snapshot.notice ? { ...snapshot.notice } : null
    };
    for (const fn of stateListeners) {
        try {
            fn(copy);
        } catch {
            // Ignore subscriber errors
        }
    }
}

export function getAuthSnapshot(): AuthSnapshot {
    return {
        ...snapshot,
        user: snapshot.user ? { ...snapshot.user } : null,
        syncStatus: { ...snapshot.syncStatus },
        pendingGuestImport: snapshot.pendingGuestImport
            ? { ...snapshot.pendingGuestImport }
            : null,
        notice: snapshot.notice ? { ...snapshot.notice } : null
    };
}

export function subscribeAuthState(listener: AuthStateListener): () => void {
    stateListeners.add(listener);
    listener(getAuthSnapshot());
    return () => {
        stateListeners.delete(listener);
    };
}

export function setAuthNotice(notice: AuthNotice | null): void {
    snapshot = { ...snapshot, notice };
    emitSnapshot();
}

export function setSyncStatus(
    userId: string,
    kind: SyncStatusSnapshot["kind"],
    errorMessage?: string,
    pendingCount = snapshot.syncStatus.pendingCount,
    errorCategory?: SyncStatusSnapshot["errorCategory"]
): void {
    if (snapshot.user?.id !== userId || Storage.getActiveUserId() !== userId) return;
    snapshot.syncStatus = {
        kind,
        pendingCount: kind === "synced" ? 0 : pendingCount,
        lastSyncedAt: kind === "synced" ? new Date().toISOString() : snapshot.syncStatus.lastSyncedAt,
        errorMessage,
        errorCategory
    };
    emitSnapshot();
}

export async function refreshOutboxStatusForActiveUser(): Promise<void> {
    const uid = snapshot.user?.id || null;
    if (!uid) {
        snapshot = {
            ...snapshot,
            syncStatus: {
                kind: "guest",
                pendingCount: 0,
                lastSyncedAt: null
            }
        };
        emitSnapshot();
        return;
    }

    const pendingCount = await countUserOutboxEvents(uid);
    if (snapshot.user?.id !== uid) return;

    snapshot = {
        ...snapshot,
        syncStatus: {
            ...snapshot.syncStatus,
            kind: pendingCount > 0 ? "pending" : snapshot.syncStatus.kind,
            pendingCount
        },
        hasManualGuestImport: Boolean(
            Storage.inspectImportableGuestData(uid, { ignoreSessionDismiss: true })
        )
    };
    emitSnapshot();
}

async function applyUserTransitionInternal(
    nextUser: AuthUserProfile | null,
    options?: { forceReloadUi?: boolean }
): Promise<void> {
    const prevUserId = Storage.getActiveUserId();
    const nextUserId = nextUser?.id ?? null;
    const isSameUser = prevUserId === nextUserId;

    if (isSameUser && !options?.forceReloadUi) {
        snapshot = {
            ...snapshot,
            user: nextUser,
            signingIn: false,
            pendingGuestImport: nextUserId
                ? Storage.inspectImportableGuestData(nextUserId)
                : null,
            hasManualGuestImport: nextUserId
                ? Boolean(
                      Storage.inspectImportableGuestData(nextUserId, {
                          ignoreSessionDismiss: true
                      })
                  )
                : false
        };
        await refreshOutboxStatusForActiveUser();
        return;
    }

    if (!isSameUser) {
        lifecycleHooks?.onBeforeAccountSwitch(prevUserId);
        Storage.setActiveUser(nextUserId);
    }

    const pendingCount = nextUserId ? await countUserOutboxEvents(nextUserId) : 0;
    const pendingGuestImport = nextUserId
        ? Storage.inspectImportableGuestData(nextUserId)
        : null;
    const hasManualGuestImport = nextUserId
        ? Boolean(
              Storage.inspectImportableGuestData(nextUserId, {
                  ignoreSessionDismiss: true
              })
          )
        : false;

    snapshot = {
        ...snapshot,
        user: nextUser,
        signingIn: false,
        syncStatus: nextUserId
            ? {
                  kind: pendingCount > 0 ? "pending" : "syncing",
                  pendingCount,
                  lastSyncedAt: null
              }
            : {
                  kind: "guest",
                  pendingCount: 0,
                  lastSyncedAt: null
              },
        pendingGuestImport,
        hasManualGuestImport
    };
    emitSnapshot();

    if (!isSameUser || options?.forceReloadUi) {
        await lifecycleHooks?.onAfterAccountSwitch(nextUserId);
    }
}

function enqueueUserTransition(
    nextUser: AuthUserProfile | null,
    options?: { forceReloadUi?: boolean }
): Promise<void> {
    transitionChain = transitionChain
        .then(() => applyUserTransitionInternal(nextUser, options))
        .catch((err) => {
            console.error("[Auth] Lỗi khi chuyển đổi phiên tài khoản:", err);
        });
    return transitionChain;
}

export async function initAuthManager(
    hooks: AccountLifecycleHooks,
    customAdapter?: AuthAdapter
): Promise<void> {
    if (unsubscribeAdapter) {
        unsubscribeAdapter();
        unsubscribeAdapter = null;
    }
    if (customAdapter) {
        adapter = customAdapter;
    }
    lifecycleHooks = hooks;

    const oauthErrorNotice =
        typeof window !== "undefined" && window.location
            ? extractOAuthErrorFromLocation(window.location.href)
            : null;

    if (oauthErrorNotice) {
        scrubBrowserUrlIfNeeded();
    }

    snapshot = {
        ...snapshot,
        configured: adapter.isConfigured(),
        initializing: true,
        signingIn: false,
        notice: oauthErrorNotice
    };
    emitSnapshot();

    if (!adapter.isConfigured()) {
        await enqueueUserTransition(null, { forceReloadUi: false });
        snapshot = { ...snapshot, initializing: false };
        emitSnapshot();
        return;
    }

    const initialUser = await adapter.getInitialUser();
    scrubBrowserUrlIfNeeded();

    await enqueueUserTransition(initialUser, {
        forceReloadUi: Boolean(initialUser)
    });

    snapshot = { ...snapshot, initializing: false };
    emitSnapshot();

    unsubscribeAdapter = adapter.onAuthStateChange((event, user) => {
        scrubBrowserUrlIfNeeded();
        if (event === "SIGNED_OUT") {
            void enqueueUserTransition(null);
            return;
        }
        if (
            event === "SIGNED_IN" ||
            event === "TOKEN_REFRESHED" ||
            event === "USER_UPDATED" ||
            event === "INITIAL_SESSION"
        ) {
            void enqueueUserTransition(user);
        }
    });
}

export async function startGoogleSignIn(): Promise<void> {
    if (!adapter.isConfigured()) {
        setAuthNotice({
            kind: "info",
            message:
                "Chưa cấu hình khóa Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY). Xem hướng dẫn trong supabase/README.md — hiện bạn vẫn học bình thường ở chế độ Khách."
        });
        return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setAuthNotice({
            kind: "warning",
            message:
                "Thiết bị đang ngoại tuyến. Hãy kết nối mạng để đăng nhập Google, hoặc tiếp tục học các bài đã tải ở chế độ Khách."
        });
        return;
    }

    snapshot = { ...snapshot, signingIn: true, notice: null };
    emitSnapshot();

    const redirectTo = getAppRootUrl();
    const { error } = await adapter.signInWithGoogle(redirectTo);
    if (error) {
        snapshot = {
            ...snapshot,
            signingIn: false,
            notice: {
                kind: "error",
                message: `Không thể chuyển sang Google đăng nhập: ${error}`
            }
        };
        emitSnapshot();
    }
}

function translateAuthErrorVi(rawError: string): string {
    const msg = String(rawError || "").trim();
    const low = msg.toLowerCase();
    if (low.includes("invalid login credentials")) {
        return "Email hoặc mật khẩu chưa chính xác.";
    }
    if (low.includes("email not confirmed")) {
        return "Email này chưa được xác nhận. Vui lòng kiểm tra hộp thư đến của bạn.";
    }
    if (low.includes("user already registered") || low.includes("already been registered")) {
        return "Email này đã được đăng ký. Bạn hãy chuyển sang tab Đăng nhập nhé.";
    }
    if (low.includes("password should be at least")) {
        return "Mật khẩu cần tối thiểu 6 ký tự.";
    }
    if (low.includes("unable to validate email") || low.includes("invalid email")) {
        return "Địa chỉ email không hợp lệ.";
    }
    if (low.includes("rate limit") || low.includes("too many requests")) {
        return "Thao tác quá nhanh, vui lòng đợi ít phút rồi thử lại.";
    }
    return msg || "Không thể xác thực tài khoản, vui lòng thử lại.";
}

export async function signInWithEmailPassword(
    email: string,
    password: string
): Promise<{ ok: boolean; message?: string }> {
    if (!adapter.isConfigured() || !adapter.signInWithPassword) {
        return {
            ok: false,
            message:
                "Chưa cấu hình khóa Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY). Xem hướng dẫn trong supabase/README.md — hiện bạn vẫn học bình thường ở chế độ Khách."
        };
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return {
            ok: false,
            message: "Thiết bị đang ngoại tuyến. Hãy kết nối mạng để đăng nhập tài khoản."
        };
    }

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
        return { ok: false, message: "Vui lòng nhập đầy đủ email và mật khẩu." };
    }

    snapshot = { ...snapshot, signingIn: true, notice: null };
    emitSnapshot();

    const res = await adapter.signInWithPassword(cleanEmail, password);
    if (res.error) {
        snapshot = { ...snapshot, signingIn: false };
        emitSnapshot();
        return { ok: false, message: translateAuthErrorVi(res.error) };
    }

    if (res.user) {
        await enqueueUserTransition(res.user);
    } else {
        snapshot = { ...snapshot, signingIn: false };
        emitSnapshot();
    }
    return { ok: true };
}

export async function signUpWithEmailPassword(
    displayName: string,
    email: string,
    password: string
): Promise<{ ok: boolean; needsConfirmation?: boolean; message?: string }> {
    if (!adapter.isConfigured() || !adapter.signUpWithPassword) {
        return {
            ok: false,
            message:
                "Chưa cấu hình khóa Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY). Xem hướng dẫn trong supabase/README.md — hiện bạn vẫn học bình thường ở chế độ Khách."
        };
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return {
            ok: false,
            message: "Thiết bị đang ngoại tuyến. Hãy kết nối mạng để đăng ký tài khoản."
        };
    }

    const cleanName = displayName.trim();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
        return { ok: false, message: "Vui lòng nhập địa chỉ email." };
    }
    if (password.length < 6) {
        return { ok: false, message: "Mật khẩu cần có ít nhất 6 ký tự." };
    }

    snapshot = { ...snapshot, signingIn: true, notice: null };
    emitSnapshot();

    const res = await adapter.signUpWithPassword(
        cleanName,
        cleanEmail,
        password,
        getAppRootUrl()
    );

    if (res.error) {
        snapshot = { ...snapshot, signingIn: false };
        emitSnapshot();
        return { ok: false, message: translateAuthErrorVi(res.error) };
    }

    if (res.needsEmailConfirmation) {
        snapshot = { ...snapshot, signingIn: false };
        emitSnapshot();
        return {
            ok: true,
            needsConfirmation: true,
            message:
                "Đăng ký thành công! Vui lòng kiểm tra hộp thư email để xác nhận tài khoản rồi đăng nhập."
        };
    }

    if (res.user) {
        await enqueueUserTransition(res.user);
    } else {
        snapshot = { ...snapshot, signingIn: false };
        emitSnapshot();
    }

    setAuthNotice({
        kind: "success",
        message: `Chào mừng ${cleanName || cleanEmail}! Tài khoản của bạn đã được tạo và đăng nhập.`
    });
    return { ok: true, needsConfirmation: false };
}

export async function signOutCurrentAccount(): Promise<void> {
    const wasSignedIn = Boolean(snapshot.user);
    await adapter.signOut();
    await enqueueUserTransition(null);
    if (wasSignedIn) {
        setAuthNotice({
            kind: "info",
            message: "Đã đăng xuất. Trình duyệt đã chuyển về không gian học Khách riêng biệt."
        });
    }
}

export function openManualGuestImportPrompt(): boolean {
    const uid = snapshot.user?.id;
    if (!uid) return false;
    const summary = Storage.inspectImportableGuestData(uid, { ignoreSessionDismiss: true });
    if (!summary) return false;
    snapshot = {
        ...snapshot,
        pendingGuestImport: summary,
        hasManualGuestImport: true
    };
    emitSnapshot();
    return true;
}

export async function confirmGuestDataImport(): Promise<void> {
    const uid = snapshot.user?.id;
    if (!uid) return;

    const result = Storage.importGuestDataIntoCurrentUser();
    snapshot = {
        ...snapshot,
        pendingGuestImport: null,
        hasManualGuestImport: false,
        notice: result
            ? {
                  kind: "success",
                  message: `Đã nhập tiến độ Khách vào tài khoản (${result.importedVocabCount} từ vựng, ${result.importedBatchCount} chặng hoàn tất).`
              }
            : null
    };
    emitSnapshot();
    await Promise.all([
        refreshOutboxStatusForActiveUser(),
        lifecycleHooks?.onAfterAccountSwitch(uid) ?? Promise.resolve()
    ]);
}

export function deferGuestDataImport(): void {
    const uid = snapshot.user?.id;
    const pending = snapshot.pendingGuestImport;
    if (!uid || !pending) return;

    Storage.dismissGuestImportForSession(uid, pending.fingerprint);
    snapshot = {
        ...snapshot,
        pendingGuestImport: null,
        hasManualGuestImport: true
    };
    emitSnapshot();
}
