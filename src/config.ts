/// <reference types="vite/client" />
import { normalizeBasePath } from "./base-path";

export const SUPABASE_URL = String(import.meta.env?.VITE_SUPABASE_URL || "").trim();
export const SUPABASE_PUBLISHABLE_KEY = String(
    import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
        import.meta.env?.VITE_SUPABASE_ANON_KEY ||
        ""
).trim();

export function isForbiddenSecretKey(key: string): boolean {
    const trimmed = String(key || "").trim();
    if (!trimmed) return false;
    if (trimmed.startsWith("sb_secret_")) return true;

    // Check if a JWT key carries service_role privileges
    const parts = trimmed.split(".");
    if (parts.length === 3) {
        try {
            const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
            const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
            const json =
                typeof atob === "function"
                    ? atob(padded)
                    : Buffer.from(padded, "base64").toString("utf8");
            const payload = JSON.parse(json) as { role?: string };
            if (payload?.role === "service_role" || payload?.role === "supabase_admin") {
                return true;
            }
        } catch {
            // Not a standard JWT payload (e.g. sb_publishable_...), safe to continue
        }
    }
    return false;
}

export function isSupabaseConfigured(): boolean {
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return false;
    if (!/^https?:\/\//i.test(SUPABASE_URL)) return false;
    if (
        SUPABASE_URL.includes("YOUR_PROJECT_REF") ||
        SUPABASE_PUBLISHABLE_KEY.includes("YOUR_SUPABASE_")
    ) {
        return false;
    }
    if (isForbiddenSecretKey(SUPABASE_PUBLISHABLE_KEY)) {
        console.error(
            "[Security] Từ chối khởi tạo Supabase trên trình duyệt vì phát hiện khóa bí mật (secret / service_role). Chỉ được phép dùng publishable/anon key."
        );
        return false;
    }
    return true;
}

export function getBasePath(): string {
    return normalizeBasePath(import.meta.env?.BASE_URL || "/");
}

export function assetUrl(relativePath: string): string {
    const clean = String(relativePath || "").replace(/^\.?\//, "");
    return `${getBasePath()}${clean}`;
}

export function getAppRootUrl(): string {
    if (typeof window === "undefined") return getBasePath();
    return new URL(getBasePath(), window.location.origin).toString();
}
