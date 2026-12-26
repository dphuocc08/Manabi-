/**
 * Nguồn cấu hình base path thống nhất cho Vite build, preview, GitHub Pages và kiểm thử.
 *
 * Quy tắc ưu tiên:
 *  1. `VITE_BASE_PATH` (cho phép override `/` với custom domain hoặc `/Manabi-/` khi đổi tên repo).
 *  2. Môi trường dev cục bộ (`vite` serve không phải preview/production) -> `/`.
 *  3. Biến `GITHUB_REPOSITORY` (dạng `owner/repo`) trên GitHub Actions -> `/<repo>/`.
 *  4. Giá trị mặc định khớp remote repo hiện tại (`DEFAULT_REPOSITORY_NAME`).
 */
export const DEFAULT_REPOSITORY_NAME = "Vocabulary-mimikra-oberuN3";

export function normalizeBasePath(input?: string | null): string {
    const raw = String(input ?? "").trim();
    if (!raw || raw === "/" || raw === "./") {
        return "/";
    }
    const collapsed = raw.replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
    return collapsed ? `/${collapsed}/` : "/";
}

export function extractRepoNameFromGithubEnv(githubRepository?: string | null): string | null {
    const raw = String(githubRepository ?? "").trim();
    if (!raw) return null;
    const parts = raw.split("/").filter(Boolean);
    const repo = parts.length >= 2 ? parts[parts.length - 1] : parts[0];
    return repo || null;
}

export interface ResolveBasePathOptions {
    envBase?: string | null;
    githubRepository?: string | null;
    command?: string;
    mode?: string;
    isPreview?: boolean;
}

export function resolveBasePath(options: ResolveBasePathOptions = {}): string {
    const explicit = String(options.envBase ?? "").trim();
    if (explicit) {
        return normalizeBasePath(explicit);
    }

    const isProdOrPreview =
        options.command === "build" ||
        Boolean(options.isPreview) ||
        options.mode === "production";

    if (!isProdOrPreview) {
        return "/";
    }

    const repoFromCi = extractRepoNameFromGithubEnv(options.githubRepository);
    return normalizeBasePath(repoFromCi || DEFAULT_REPOSITORY_NAME);
}

export function getProductionBasePath(
    envBase: string | undefined = typeof process !== "undefined" ? process.env?.VITE_BASE_PATH : undefined,
    githubRepository: string | undefined = typeof process !== "undefined" ? process.env?.GITHUB_REPOSITORY : undefined
): string {
    return resolveBasePath({
        envBase,
        githubRepository,
        command: "build",
        mode: "production"
    });
}
