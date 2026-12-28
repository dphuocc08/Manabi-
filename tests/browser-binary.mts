import fs from "node:fs";
import path from "node:path";

export function findBrowserBinary(): string {
    const candidates = [
        process.env.CHROME_BIN,
        ...(process.env.PATH || "").split(path.delimiter).filter(Boolean).flatMap(dir =>
            ["google-chrome", "chromium", "chromium-browser"].map(name => path.join(dir, name))
        ),
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
    ];
    for (const c of candidates) {
        if (!c) continue;
        try {
            fs.accessSync(c, fs.constants.X_OK);
            if (fs.statSync(c).isFile()) return c;
        } catch {
            continue;
        }
    }
    throw new Error("Không tìm thấy Chrome hoặc Edge. Hãy đặt CHROME_BIN trỏ đến trình duyệt.");
}
