export function initChatbotWidget(): void {
    const suggestions = [
        "Dịch “Chúc bạn một ngày tốt lành” sang tiếng Nhật.",
        "Gợi ý cách học từ vựng hiệu quả.",
        "Vì sao bầu trời có màu xanh?"
    ];

    const answerStyle = [
        "Trả lời thẳng vào câu hỏi, mặc định trong 1–3 câu và khoảng 60 từ hoặc ít hơn.",
        "Nếu hỏi nghĩa một từ, nêu nghĩa ngay và chỉ thêm một ví dụ ngắn khi cần.",
        "Nếu được yêu cầu dịch, ưu tiên bản dịch. Nếu người dùng muốn giải thích chi tiết, có thể trả lời dài hơn.",
        "Dùng văn bản thường, không dùng Markdown hay lời mời hỏi thêm."
    ].join(" ");

    function element<K extends keyof HTMLElementTagNameMap>(
        tag: K,
        className?: string,
        text?: string
    ): HTMLElementTagNameMap[K] {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function button(label: string, className?: string): HTMLButtonElement {
        const node = element("button", className, label);
        node.type = "button";
        return node;
    }

    const panelGap = 12;
    const viewportMargin = 16;
    const minimumWidth = 280;
    const minimumHeight = 260;

    const host = element("div");
    const shadow = host.attachShadow({ mode: "open" });
    const style = element("style");
    style.textContent = `
    :host {
      all: initial; color: var(--lib-ink); font: 15px/1.5 system-ui, sans-serif;
      position: fixed; z-index: 35;
      right: max(16px, env(safe-area-inset-right));
      bottom: max(16px, env(safe-area-inset-bottom));
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    button, input { font: inherit; }
    button { cursor: pointer; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--lib-rust); outline-offset: 2px; }
    .send {
      border: 0; background: var(--lib-pine); color: #fff; font-weight: 650;
      border-radius: 999px; padding: 10px 16px;
    }
    .launcher {
      display: grid; justify-items: center; gap: 13px;
      border: 0; border-radius: 14px; padding: 4px 8px; margin-left: auto;
      color: var(--lib-ink); background: transparent;
    }
    .launcher[aria-expanded="true"] .mascot-bubble { display: none; }
    .launcher:hover .mascot-bubble, .launcher:focus-visible .mascot-bubble {
      border-color: var(--lib-rust);
    }
    .launcher:hover .mascot-bubble::after, .launcher:focus-visible .mascot-bubble::after {
      border-color: var(--lib-rust);
    }
    .panel {
      position: absolute; right: 0; bottom: calc(100% + 12px);
      display: flex; flex-direction: column;
      width: min(390px, calc(100vw - 48px));
      height: min(540px, calc(100dvh - 160px));
      border: 1px solid var(--lib-line); border-radius: 20px; overflow: hidden;
      background: var(--lib-paper); box-shadow: 0 14px 42px #172e3a38;
    }
    .resize-grip {
      position: absolute; z-index: 1; border: 0; padding: 0;
      border-radius: 4px; background: transparent; touch-action: none;
    }
    .resize-grip:hover, .resize-grip:focus-visible {
      background: color-mix(in srgb, var(--lib-rust) 24%, transparent);
    }
    .resize-grip[data-edge="n"], .resize-grip[data-edge="s"] {
      left: 18px; right: 18px; height: 8px; cursor: ns-resize;
    }
    .resize-grip[data-edge="w"], .resize-grip[data-edge="e"] {
      top: 18px; bottom: 18px; width: 8px; cursor: ew-resize;
    }
    .resize-grip[data-edge^="n"] { top: 0; }
    .resize-grip[data-edge^="s"] { bottom: 0; }
    .resize-grip[data-edge$="w"] { left: 0; }
    .resize-grip[data-edge$="e"] { right: 0; }
    .resize-grip[data-edge="nw"], .resize-grip[data-edge="se"] {
      width: 18px; height: 18px; cursor: nwse-resize;
    }
    .resize-grip[data-edge="ne"], .resize-grip[data-edge="sw"] {
      width: 18px; height: 18px; cursor: nesw-resize;
    }
    header, form { display: flex; gap: 8px; align-items: center; padding: 12px; background: var(--lib-paper-card); }
    header { justify-content: space-between; border-bottom: 1px solid var(--lib-line-soft); padding-left: 16px; }
    h2 { margin: 0; font-size: 17px; }
    .mascot-bubble {
      display: var(--chat-hint-display, block);
      position: relative; padding: 6px 14px;
      border: 1px solid var(--lib-line); border-radius: 14px;
      background: var(--lib-paper-card); color: var(--lib-ink);
      font-size: 14px; font-weight: 700; text-align: center;
    }
    .mascot-bubble::after {
      content: ''; position: absolute; bottom: -5px; left: calc(50% - 4px);
      width: 8px; height: 8px; transform: rotate(45deg);
      background: var(--lib-paper-card);
      border-right: 1px solid var(--lib-line); border-bottom: 1px solid var(--lib-line);
    }
    .robot {
      position: relative; display: grid; place-items: center;
      width: 52px; height: 34px; margin-top: 7px;
      border: 2px solid #a75746; border-radius: 12px;
      background: #f6dfb9; box-shadow: 0 3px 0 #263f3930;
    }
    .robot::before {
      content: ''; position: absolute; inset: -8px auto auto calc(50% - 5px);
      width: 10px; height: 10px; border: 2px solid #a75746;
      background: #f0b480; border-radius: 50%;
    }
    .robot::after {
      content: ''; position: absolute; top: 9px; left: -7px;
      width: 5px; height: 12px; background: #a75746;
      border-radius: 3px; box-shadow: 57px 0 0 #a75746;
    }
    .robot-face {
      display: grid; place-items: center; position: relative;
      width: 36px; height: 20px; border-radius: 7px;
      background: #213a35;
    }
    .robot-face::before {
      content: ''; position: absolute; top: 5px; left: 8px;
      width: 5px; height: 6px; border-radius: 50%;
      background: #b6e9d3; box-shadow: 15px 0 0 #b6e9d3;
    }
    .robot-face::after {
      content: ''; position: absolute; top: 12px; left: 14px;
      width: 8px; height: 4px; border-bottom: 2px solid #b6e9d3;
      border-radius: 0 0 8px 8px;
    }
    .chat-action { border: 0; border-radius: 999px; background: var(--lib-paper-soft); color: var(--lib-ink); height: 36px; }
    .chat-action:hover { background: var(--lib-line-soft); }
    .close { width: 36px; }
    .log { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 12px; }
    .message { width: fit-content; max-width: 100%; padding: 9px 12px; margin: 0 0 8px; border-radius: 12px; overflow-wrap: anywhere; background: var(--lib-paper-card); border: 1px solid var(--lib-line-soft); }
    .user { margin-left: auto; background: var(--lib-paper-soft); }
    p { margin: 0; white-space: pre-wrap; }
    .suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .suggestion { border: 1px solid var(--lib-line); background: var(--lib-paper-card); color: var(--lib-rust); border-radius: 999px; padding: 6px 9px; text-align: left; font-size: 13px; }
    form { border-top: 1px solid var(--lib-line-soft); }
    input { min-width: 0; flex: 1; border: 1px solid var(--lib-line); padding: 8px 10px; border-radius: 10px; color: var(--lib-ink); background: var(--lib-paper-card); }
    .send:disabled, .suggestion:disabled { cursor: wait; opacity: .65; }
    @media (max-width: 420px) { input { font-size: 16px; } }
  `;

    const panel = element("section", "panel");
    panel.id = "chatbot-n3-panel";
    panel.hidden = true;
    panel.lang = "vi";
    const header = element("header");
    const heading = element("h2", "", "Chatbot");
    heading.id = "chatbot-n3-heading";
    panel.setAttribute("aria-labelledby", heading.id);
    const close = button("×", "chat-action close");
    close.setAttribute("aria-label", "Đóng chat");
    header.append(heading, close);
    const log = element("div", "log");
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "Cuộc trò chuyện");
    log.tabIndex = 0;
    const form = element("form");
    const input = element("input");
    input.type = "text";
    input.placeholder = "Nhập câu hỏi của bạn…";
    input.setAttribute("aria-label", "Câu hỏi cho chatbot");
    input.autocomplete = "off";
    input.maxLength = 300;
    const send = button("Gửi", "send");
    send.type = "submit";
    form.append(input, send);
    const launcher = button("", "launcher");
    const hint = element("span", "mascot-bubble", "Bạn đang thắc mắc gì?");
    const robot = element("span", "robot");
    robot.setAttribute("aria-hidden", "true");
    robot.append(element("span", "robot-face"));
    launcher.append(hint, robot);
    launcher.lang = "vi";
    const openLabel = `${hint.textContent} Mở chat`;
    launcher.setAttribute("aria-label", openLabel);
    launcher.setAttribute("aria-controls", panel.id);

    interface PanelSize {
        width: number;
        height: number;
        insetRight: number;
        insetBottom: number;
    }

    let customSize: PanelSize | undefined;
    let drag:
        | { edge: string; rect: DOMRect; x: number; y: number; pointerId: number }
        | undefined;

    function getResizeBounds() {
        const anchor = launcher.getBoundingClientRect();
        return { right: anchor.right, bottom: anchor.top - panelGap };
    }

    function applySize(size: PanelSize, bounds: { right: number; bottom: number }) {
        const atBottom = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
        const maxWidth = Math.max(1, bounds.right - viewportMargin);
        const maxHeight = Math.max(1, bounds.bottom - viewportMargin);
        const width = Math.min(size.width, maxWidth);
        const height = Math.min(size.height, maxHeight);
        const insetRight = Math.min(size.insetRight, maxWidth - width);
        const insetBottom = Math.min(size.insetBottom, maxHeight - height);
        customSize = { width, height, insetRight, insetBottom };
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
        panel.style.right = `${insetRight}px`;
        panel.style.bottom = `calc(100% + ${panelGap + insetBottom}px)`;
        if (atBottom) log.scrollTop = log.scrollHeight;
    }

    function setOpen(open: boolean) {
        panel.hidden = !open;
        launcher.setAttribute("aria-expanded", String(open));
        launcher.setAttribute("aria-label", open ? "Thu gọn chat" : openLabel);
        if (open && customSize) applySize(customSize, getResizeBounds());
        (open ? input : launcher).focus();
    }

    launcher.setAttribute("aria-expanded", "false");
    launcher.addEventListener("click", () => setOpen(panel.hidden));
    close.addEventListener("click", () => setOpen(false));
    shadow.addEventListener("keydown", (e) => {
        const event = e as KeyboardEvent;
        event.stopPropagation();
        if (event.key === "Escape" && !panel.hidden && !event.isComposing) setOpen(false);
    });

    function dragEdge(edge: string, rect: DOMRect, dx: number, dy: number) {
        const bounds = getResizeBounds();
        const clamp = (value: number, min: number, max: number) =>
            Math.min(Math.max(value, min), max);
        const minWidth = Math.min(minimumWidth, bounds.right - viewportMargin);
        const minHeight = Math.min(minimumHeight, bounds.bottom - viewportMargin);
        const left = edge.includes("w")
            ? clamp(rect.left + dx, viewportMargin, rect.right - minWidth)
            : rect.left;
        const right = edge.includes("e")
            ? clamp(rect.right + dx, rect.left + minWidth, bounds.right)
            : rect.right;
        const top = edge.includes("n")
            ? clamp(rect.top + dy, viewportMargin, rect.bottom - minHeight)
            : rect.top;
        const bottom = edge.includes("s")
            ? clamp(rect.bottom + dy, rect.top + minHeight, bounds.bottom)
            : rect.bottom;
        applySize(
            {
                width: right - left,
                height: bottom - top,
                insetRight: bounds.right - right,
                insetBottom: bounds.bottom - bottom
            },
            bounds
        );
    }

    panel.addEventListener("pointerdown", (event) => {
        const target = event.target as HTMLElement | null;
        const edge = target?.dataset.edge;
        if (!edge || drag || event.button !== 0 || !target) return;
        event.preventDefault();
        target.setPointerCapture(event.pointerId);
        drag = {
            edge,
            rect: panel.getBoundingClientRect(),
            x: event.clientX,
            y: event.clientY,
            pointerId: event.pointerId
        };
    });
    panel.addEventListener("pointermove", (event) => {
        if (drag?.pointerId !== event.pointerId) return;
        dragEdge(drag.edge, drag.rect, event.clientX - drag.x, event.clientY - drag.y);
    });
    panel.addEventListener("lostpointercapture", (event) => {
        if (drag?.pointerId === event.pointerId) drag = undefined;
    });
    window.addEventListener("resize", () => {
        if (customSize && !panel.hidden) applySize(customSize, getResizeBounds());
    });

    function addMessage(text: string, className = "") {
        const message = element("div", `message ${className}`.trim());
        if (text) message.append(element("p", "", text));
        log.append(message);
        return message;
    }

    addMessage("Chào bạn! Bạn có thể hỏi mình về tiếng Nhật hoặc chủ đề khác mà bạn quan tâm.");
    const prompts = element("div", "suggestions");
    for (const suggestion of suggestions) {
        const prompt = button(suggestion, "suggestion");
        prompt.addEventListener("click", () => {
            void ask(suggestion);
        });
        prompts.append(prompt);
    }
    log.append(prompts);

    let pending = false;

    document.addEventListener("mimi-explain", (e: Event) => {
        const detail = (e as CustomEvent<string>).detail;
        setOpen(true);
        if (pending) {
            addMessage(
                "Gemini đang trả lời câu trước. Khi xong, bạn hãy bấm lại “Vì sao mình sai?”."
            );
            return;
        }
        void ask(detail, "Vì sao mình sai?");
    });

    async function ask(question: string, label = question) {
        if (!question || pending) return;
        pending = true;
        send.disabled = true;
        for (const prompt of Array.from(prompts.children) as HTMLButtonElement[]) {
            prompt.disabled = true;
        }
        addMessage(label, "user");
        const status = addMessage("Gemini đang trả lời…");
        log.scrollTop = log.scrollHeight;
        try {
            const response = await fetch("https://mimikara-chat.letu112233998877.workers.dev/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    question: `${answerStyle}\n\nCâu hỏi của người dùng:\n${question}`
                })
            });

            const data = (await response.json()) as { answer?: string; error?: string };
            addMessage(
                response.ok
                    ? data.answer || "Chưa có câu trả lời."
                    : data.error || "Có lỗi xảy ra."
            );
        } catch {
            addMessage("Mình chưa kết nối được với Gemini. Bạn thử lại nhé.");
        } finally {
            status.remove();
            pending = false;
            send.disabled = false;
            for (const prompt of Array.from(prompts.children) as HTMLButtonElement[]) {
                prompt.disabled = false;
            }
            log.scrollTop = log.scrollHeight;
        }
    }

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const question = input.value.trim();
        if (!question || pending) return;
        input.value = "";
        input.focus();
        void ask(question);
    });

    panel.append(header, log, form);
    for (const edge of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
        const grip = edge === "nw" ? button("", "resize-grip") : element("div", "resize-grip");
        grip.dataset.edge = edge;
        if (edge === "nw") {
            grip.setAttribute("aria-label", "Đổi kích thước ô chat bằng phím mũi tên");
            grip.addEventListener("keydown", (event) => {
                const steps: Record<string, [number, number]> = {
                    ArrowLeft: [-20, 0],
                    ArrowRight: [20, 0],
                    ArrowUp: [0, -20],
                    ArrowDown: [0, 20]
                };
                const step = steps[(event as KeyboardEvent).key];
                if (!step) return;
                event.preventDefault();
                dragEdge(edge, panel.getBoundingClientRect(), step[0], step[1]);
            });
        } else {
            grip.setAttribute("aria-hidden", "true");
        }
        panel.append(grip);
    }
    shadow.append(style, panel, launcher);
    document.body.append(host);
}
