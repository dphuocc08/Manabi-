import { escapeHtml } from "../state";
import { syncNow } from "../sync/controller";
import type { AuthSnapshot } from "./auth-manager";
import {
    confirmGuestDataImport,
    deferGuestDataImport,
    getAuthSnapshot,
    openManualGuestImportPrompt,
    setAuthNotice,
    signInWithEmailPassword,
    signOutCurrentAccount,
    signUpWithEmailPassword,
    startGoogleSignIn,
    subscribeAuthState
} from "./auth-manager";

type AuthModalMode = "login" | "register";

let initialized = false;
let activeImportFingerprintShown: string | null = null;
let currentAuthMode: AuthModalMode = "login";

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
}

function setAuthModalFeedback(
    message: string | null,
    kind: "error" | "success" | "info" = "error"
): void {
    const box = byId("auth-modal-feedback");
    if (!box) return;
    if (!message) {
        box.classList.add("hidden");
        box.textContent = "";
        return;
    }
    box.classList.remove("hidden", "is-error", "is-success", "is-info");
    box.classList.add(`is-${kind}`);
    box.textContent = message;
}

function applyAuthModalMode(mode: AuthModalMode): void {
    currentAuthMode = mode;
    const isRegister = mode === "register";

    const headingEl = byId("auth-modal-heading");
    const subtitleEl = byId("auth-modal-subtitle");
    const loginTab = byId<HTMLButtonElement>("auth-tab-login");
    const registerTab = byId<HTMLButtonElement>("auth-tab-register");
    const nameWrap = byId("auth-field-name-wrap");
    const confirmWrap = byId("auth-field-confirm-wrap");
    const pwInput = byId<HTMLInputElement>("auth-input-password");
    const submitBtn = byId<HTMLButtonElement>("auth-submit-btn");

    if (headingEl) {
        headingEl.textContent = isRegister ? "Đăng ký tài khoản" : "Đăng nhập";
    }
    if (subtitleEl) {
        subtitleEl.textContent = isRegister
            ? "Tạo tài khoản riêng để lưu từ vựng, chuỗi ngày học và đồng bộ giữa các thiết bị."
            : "Đăng nhập để mở tiến độ học tập riêng của bạn trên thiết bị này.";
    }
    if (loginTab) {
        loginTab.classList.toggle("is-active", !isRegister);
        loginTab.setAttribute("aria-selected", String(!isRegister));
    }
    if (registerTab) {
        registerTab.classList.toggle("is-active", isRegister);
        registerTab.setAttribute("aria-selected", String(isRegister));
    }
    if (nameWrap) nameWrap.classList.toggle("hidden", !isRegister);
    if (confirmWrap) confirmWrap.classList.toggle("hidden", !isRegister);
    if (pwInput) {
        pwInput.setAttribute("autocomplete", isRegister ? "new-password" : "current-password");
        pwInput.placeholder = isRegister ? "Tối thiểu 6 ký tự" : "Nhập mật khẩu của bạn";
    }
    if (submitBtn) {
        submitBtn.textContent = isRegister ? "Đăng ký tài khoản" : "Đăng nhập";
    }

    setAuthModalFeedback(null);
}

export function openAuthModal(mode: AuthModalMode): void {
    const dialog = byId<HTMLDialogElement>("auth-modal-dialog");
    if (!dialog) return;
    applyAuthModalMode(mode);

    if (!dialog.open) {
        try {
            dialog.showModal();
        } catch {
            dialog.setAttribute("open", "");
        }
    }

    const firstInput =
        mode === "register"
            ? byId<HTMLInputElement>("auth-input-name")
            : byId<HTMLInputElement>("auth-input-email");
    firstInput?.focus();
}

function renderHeaderSlot(snap: AuthSnapshot): void {
    const name = snap.user?.displayName.trim().split(/\s+/).pop() || "bạn";
    const greeting = byId("home-greeting");
    if (greeting) greeting.textContent = "Chào " + name + "!";
    const slot = byId("auth-header-slot");
    if (!slot) return;

    if (!snap.user) {
        slot.innerHTML = `
            <button id="header-register-btn" type="button"
                class="lib-auth-btn is-register"
                ${snap.signingIn ? "disabled" : ""}>
                Đăng ký
            </button>
            <button id="header-login-btn" type="button"
                class="lib-auth-btn is-login"
                ${snap.signingIn ? "disabled" : ""}>
                <span class="lib-auth-label-desktop">Đăng nhập</span>
                <span class="lib-auth-label-mobile">Tài khoản</span>
            </button>
        `;
        return;
    }

    const user = snap.user;
    const shortName = name;

    let syncBadgeHtml = "";
    if (snap.syncStatus.kind === "offline") {
        const pendingSuffix = snap.syncStatus.pendingCount > 0 ? ` (${snap.syncStatus.pendingCount})` : "";
        syncBadgeHtml = `
            <span id="auth-sync-pill" class="lib-sync-pill is-offline" title="${escapeHtml(snap.syncStatus.errorMessage || "Đang ngoại tuyến. Tiến độ đã lưu cục bộ.")}">
                <span aria-hidden="true">⚡</span>
                <span class="hidden md:inline">Đang offline${pendingSuffix}</span>
                <span class="md:hidden">Offline${snap.syncStatus.pendingCount > 0 ? ` · ${snap.syncStatus.pendingCount}` : ""}</span>
            </span>
        `;
    } else if (snap.syncStatus.kind === "reauth") {
        syncBadgeHtml = `
            <button type="button" id="auth-sync-pill" class="lib-sync-pill is-reauth" title="${escapeHtml(snap.syncStatus.errorMessage || "Phiên đăng nhập đã hết hạn")}">
                <span aria-hidden="true">🔒</span>
                <span class="hidden md:inline">Đăng nhập lại</span>
                <span class="md:hidden">Hết phiên</span>
            </button>
        `;
    } else if (snap.syncStatus.kind === "pending" && snap.syncStatus.pendingCount > 0) {
        syncBadgeHtml = `
            <span id="auth-sync-pill" class="lib-sync-pill is-pending" title="Thay đổi của tài khoản này đã lưu cục bộ và xếp hàng chờ đồng bộ">
                <span aria-hidden="true">⏳</span>
                <span class="hidden md:inline">Chờ đồng bộ (${snap.syncStatus.pendingCount})</span>
                <span class="md:hidden">${snap.syncStatus.pendingCount}</span>
            </span>
        `;
    } else if (snap.syncStatus.kind === "error") {
        syncBadgeHtml = `
            <button type="button" id="auth-sync-pill" class="lib-sync-pill is-error" title="${escapeHtml(snap.syncStatus.errorMessage || "Lỗi đồng bộ")}">
                <span>↻ Thử lại</span>
            </button>
        `;
    } else if (snap.syncStatus.kind === "syncing") {
        syncBadgeHtml = '<span id="auth-sync-pill" class="hidden md:inline-flex lib-sync-pill is-syncing">Đang đồng bộ…</span>';
    } else {
        syncBadgeHtml = `
            <span id="auth-sync-pill" class="hidden md:inline-flex lib-sync-pill is-synced">
                <span>✓ Đã đồng bộ</span>
            </span>
        `;
    }

    slot.innerHTML = `
        ${syncBadgeHtml}
        <button id="auth-user-menu-btn" type="button"
            class="lib-user-btn"
            aria-haspopup="dialog"
            title="Tài khoản: ${escapeHtml(user.displayName)}${user.email ? ` (${escapeHtml(user.email)})` : ""}">
            <span class="lib-user-name" data-initial="${escapeHtml(Array.from(shortName)[0].toUpperCase())}">${escapeHtml(shortName)}</span>
        </button>
    `;
}

function syncAuthModalBusyState(snap: AuthSnapshot): void {
    const authDialog = byId<HTMLDialogElement>("auth-modal-dialog");
    if (!authDialog) return;

    if (snap.user && authDialog.open) {
        authDialog.close();
        const form = byId<HTMLFormElement>("auth-credentials-form");
        form?.reset();
        setAuthModalFeedback(null);
        return;
    }

    const submitBtn = byId<HTMLButtonElement>("auth-submit-btn");
    const googleBtn = byId<HTMLButtonElement>("google-signin-btn");
    if (submitBtn) {
        submitBtn.disabled = snap.signingIn;
        if (snap.signingIn) {
            submitBtn.textContent = "Đang xử lý...";
        } else {
            submitBtn.textContent =
                currentAuthMode === "register" ? "Đăng ký tài khoản" : "Đăng nhập";
        }
    }
    if (googleBtn) {
        googleBtn.disabled = snap.signingIn;
    }
}

function renderNoticeBanner(snap: AuthSnapshot): void {
    const banner = byId("auth-notice-banner");
    const textEl = byId("auth-notice-text");
    if (!banner || !textEl) return;

    if (!snap.notice) {
        banner.classList.add("hidden");
        textEl.textContent = "";
        return;
    }

    banner.classList.remove("hidden", "is-info", "is-success", "is-warning", "is-error");
    banner.classList.add(`is-${snap.notice.kind}`);
    textEl.textContent = snap.notice.message;
}

function syncAccountDialog(snap: AuthSnapshot): void {
    const dialog = byId<HTMLDialogElement>("account-dialog");
    if (!dialog) return;

    if (!snap.user) {
        if (dialog.open) dialog.close();
        return;
    }

    const nameEl = byId("account-dialog-name");
    const emailEl = byId("account-dialog-email");
    const statusEl = byId("account-dialog-sync-note");
    const manualImportBtn = byId<HTMLButtonElement>("account-open-guest-import-btn");

    if (nameEl) nameEl.textContent = snap.user.displayName;
    if (emailEl) {
        emailEl.textContent = snap.user.email || `ID: ${snap.user.id.slice(0, 8)}…`;
    }
    if (statusEl) {
        const status = snap.syncStatus;
        if (status.kind === "offline") {
            const extra = status.pendingCount > 0 ? ` (${status.pendingCount} thao tác chờ gửi)` : "";
            statusEl.textContent = `Đang offline${extra}. Bạn vẫn học bình thường, dữ liệu sẽ tự đồng bộ khi có mạng.`;
        } else if (status.kind === "reauth") {
            statusEl.textContent =
                status.errorMessage || "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để đồng bộ.";
        } else if (status.kind === "error") {
            statusEl.textContent = status.errorMessage || "Đồng bộ chưa thành công.";
        } else if (status.kind === "syncing") {
            statusEl.textContent = "Đang đồng bộ tiến độ…";
        } else if (status.pendingCount > 0) {
            statusEl.textContent = `Đã lưu trên máy. Còn ${status.pendingCount} thao tác chờ đồng bộ.`;
        } else if (status.lastSyncedAt) {
            const time = new Date(status.lastSyncedAt).toLocaleTimeString("vi-VN");
            statusEl.textContent = `Đã đồng bộ lúc ${time}. Bài đang làm dở được lưu trên thiết bị này.`;
        } else {
            statusEl.textContent = "Đã lưu trên thiết bị này.";
        }
    }
    if (manualImportBtn) {
        manualImportBtn.classList.toggle("hidden", !snap.hasManualGuestImport);
    }
}

function syncGuestImportDialog(snap: AuthSnapshot): void {
    const dialog = byId<HTMLDialogElement>("guest-import-dialog");
    if (!dialog) return;

    const summary = snap.pendingGuestImport;
    if (!snap.user || !summary) {
        activeImportFingerprintShown = null;
        if (dialog.open) dialog.close();
        return;
    }

    const vocabCountEl = byId("guest-import-vocab-count");
    const batchCountEl = byId("guest-import-batch-count");
    const dayCountEl = byId("guest-import-day-count");
    const detailEl = byId("guest-import-detail-note");
    const accountTargetEl = byId("guest-import-target-account");

    if (vocabCountEl) vocabCountEl.textContent = String(summary.totalVocabTouched);
    if (batchCountEl) batchCountEl.textContent = String(summary.completedBatchCount);
    if (dayCountEl) dayCountEl.textContent = String(summary.studyDayCount);
    if (accountTargetEl) {
        accountTargetEl.textContent = snap.user.email
            ? `${snap.user.displayName} (${snap.user.email})`
            : snap.user.displayName;
    }
    if (detailEl) {
        const parts: string[] = [];
        if (summary.savedCount > 0) parts.push(`${summary.savedCount} từ đã lưu`);
        if (summary.masteredCount > 0) parts.push(`${summary.masteredCount} từ đã thuộc`);
        if (summary.wrongCount > 0) parts.push(`${summary.wrongCount} từ trong sổ tay sai`);
        detailEl.textContent =
            parts.length > 0
                ? `Chi tiết từ vựng: ${parts.join(" · ")}.`
                : "Dữ liệu học Khách sẽ được hợp nhất an toàn mà không ghi đè điểm cao hơn của tài khoản.";
    }

    const promptKey = `${snap.user.id}::${summary.fingerprint}`;
    if (!dialog.open && activeImportFingerprintShown !== promptKey) {
        activeImportFingerprintShown = promptKey;
        try {
            dialog.showModal();
        } catch {
            dialog.setAttribute("open", "");
        }
    }
}

export function closeAccountUiDialogs(): void {
    const authModal = byId<HTMLDialogElement>("auth-modal-dialog");
    if (authModal?.open) authModal.close();
    const accDialog = byId<HTMLDialogElement>("account-dialog");
    if (accDialog?.open) accDialog.close();
    const impDialog = byId<HTMLDialogElement>("guest-import-dialog");
    if (impDialog?.open) impDialog.close();
    activeImportFingerprintShown = null;
}

export function setupAuthUi(): void {
    if (initialized) return;
    initialized = true;

    const headerSlot = byId("auth-header-slot");
    headerSlot?.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        if (target.closest("#auth-sync-pill.is-error")) {
            void syncNow(true);
            return;
        }
        if (target.closest("#auth-sync-pill.is-reauth")) {
            openAuthModal("login");
            return;
        }
        if (target.closest("#header-register-btn")) {
            openAuthModal("register");
            return;
        }
        if (target.closest("#header-login-btn")) {
            openAuthModal("login");
            return;
        }
        if (target.closest("#auth-user-menu-btn")) {
            const dialog = byId<HTMLDialogElement>("account-dialog");
            if (dialog && !dialog.open) {
                try {
                    dialog.showModal();
                } catch {
                    dialog.setAttribute("open", "");
                }
            }
        }
    });

    byId("auth-tab-login")?.addEventListener("click", () => applyAuthModalMode("login"));
    byId("auth-tab-register")?.addEventListener("click", () => applyAuthModalMode("register"));

    byId("auth-toggle-pw-btn")?.addEventListener("click", () => {
        const pwInput = byId<HTMLInputElement>("auth-input-password");
        const confirmInput = byId<HTMLInputElement>("auth-input-confirm");
        const btn = byId<HTMLButtonElement>("auth-toggle-pw-btn");
        if (!pwInput || !btn) return;
        const nextType = pwInput.type === "password" ? "text" : "password";
        pwInput.type = nextType;
        if (confirmInput) confirmInput.type = nextType;
        btn.textContent = nextType === "password" ? "Hiện" : "Ẩn";
    });

    byId("google-signin-btn")?.addEventListener("click", () => {
        const snap = getAuthSnapshot();
        if (!snap.configured) {
            setAuthModalFeedback(
                "Chưa cấu hình khóa Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY). Xem hướng dẫn trong supabase/README.md — hiện bạn vẫn học bình thường ở chế độ Khách.",
                "info"
            );
            return;
        }
        setAuthModalFeedback(null);
        void startGoogleSignIn();
    });

    const form = byId<HTMLFormElement>("auth-credentials-form");
    form?.addEventListener("submit", (e) => {
        e.preventDefault();
        void (async () => {
            const nameVal = byId<HTMLInputElement>("auth-input-name")?.value || "";
            const emailVal = byId<HTMLInputElement>("auth-input-email")?.value || "";
            const pwVal = byId<HTMLInputElement>("auth-input-password")?.value || "";
            const confirmVal = byId<HTMLInputElement>("auth-input-confirm")?.value || "";

            setAuthModalFeedback(null);

            if (currentAuthMode === "register") {
                if (pwVal.length < 6) {
                    setAuthModalFeedback("Mật khẩu cần có ít nhất 6 ký tự.", "error");
                    byId<HTMLInputElement>("auth-input-password")?.focus();
                    return;
                }
                if (pwVal !== confirmVal) {
                    setAuthModalFeedback("Mật khẩu nhập lại chưa khớp.", "error");
                    byId<HTMLInputElement>("auth-input-confirm")?.focus();
                    return;
                }
                const res = await signUpWithEmailPassword(nameVal, emailVal, pwVal);
                if (!res.ok) {
                    setAuthModalFeedback(res.message || "Không thể đăng ký tài khoản.", "error");
                    return;
                }
                if (res.needsConfirmation) {
                    applyAuthModalMode("login");
                    setAuthModalFeedback(
                        res.message || "Vui lòng kiểm tra email để xác nhận tài khoản.",
                        "success"
                    );
                }
            } else {
                const res = await signInWithEmailPassword(emailVal, pwVal);
                if (!res.ok) {
                    setAuthModalFeedback(
                        res.message || "Email hoặc mật khẩu chưa chính xác.",
                        "error"
                    );
                }
            }
        })();
    });

    byId("auth-notice-dismiss")?.addEventListener("click", () => {
        setAuthNotice(null);
    });

    byId("account-signout-btn")?.addEventListener("click", () => {
        closeAccountUiDialogs();
        void signOutCurrentAccount();
    });

    byId("account-open-guest-import-btn")?.addEventListener("click", () => {
        const accDialog = byId<HTMLDialogElement>("account-dialog");
        if (accDialog?.open) accDialog.close();
        activeImportFingerprintShown = null;
        openManualGuestImportPrompt();
    });

    byId("guest-import-confirm-btn")?.addEventListener("click", () => {
        void confirmGuestDataImport();
    });

    byId("guest-import-skip-btn")?.addEventListener("click", () => {
        deferGuestDataImport();
    });

    const guestDialog = byId<HTMLDialogElement>("guest-import-dialog");
    guestDialog?.addEventListener("cancel", (e) => {
        e.preventDefault();
        deferGuestDataImport();
    });

    byId("account-sync-now")?.addEventListener("click", () => void syncNow());

    subscribeAuthState((snap) => {
        renderHeaderSlot(snap);
        syncAuthModalBusyState(snap);
        renderNoticeBanner(snap);
        syncAccountDialog(snap);
        syncGuestImportDialog(snap);
    });
}
