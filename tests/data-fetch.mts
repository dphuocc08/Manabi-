import fs from "node:fs";
import path from "node:path";
import type { ResolvedConfig } from "vite";

export function createDataFetch({ root, base }: Pick<ResolvedConfig, "root" | "base">) {
    return async (url: string) => {
        // Vite phục vụ data/ dưới base URL, còn tệp nằm ngay trong thư mục dự án.
        if (!url.startsWith(`${base}data/`)) {
            return new Response("not found", { status: 404 });
        }
        const file = path.join(root, url.slice(base.length));
        if (!fs.existsSync(file)) return new Response("not found", { status: 404 });
        return new Response(fs.readFileSync(file), {
            headers: { "content-type": "application/json" }
        });
    };
}
