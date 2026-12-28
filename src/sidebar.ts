import { startDictation } from "./dictation";
import { renderHome, selectN3Tab } from "./home-view";
import { getCurrentLevelUnits, setActiveNav, state } from "./state";
import { UNIT_READINGS } from "./unit-readings";

function showLessons(subject: string): void {
    if (document.getElementById("selection-screen")?.classList.contains("hidden")) renderHome();
    selectN3Tab(subject);
    const section = document.getElementById("lib-contents");
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: "start" });
}

function choosePractice(reading: boolean): void {
    const dialog = document.querySelector<HTMLDialogElement>("#practice-dialog")!;
    const list = document.getElementById("practice-units")!;
    const level = state.currentLevel.toUpperCase();
    document.getElementById("practice-heading")!.textContent =
        (reading ? "Đọc hiểu" : "Nghe và gõ chính tả") + " · " + level;
    list.replaceChildren();
    for (const unit of getCurrentLevelUnits()) {
        const story = UNIT_READINGS[unit.id];
        if (reading ? !story : !unit.items.length) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = unit.code + " · " + (reading ? story.title : unit.title);
        button.addEventListener("click", () => {
            dialog.close();
            if (!reading) {
                startDictation(unit.items, unit.code + " · " + level);
                return;
            }
            showLessons("vocab");
            const card = document.getElementById("unit-card-" + unit.id);
            card?.setAttribute("open", "");
            card?.querySelector(".unit-extras")?.setAttribute("open", "");
            const passage = card?.querySelector<HTMLDetailsElement>(".unit-reading");
            if (passage) {
                passage.open = true;
                passage.querySelector("summary")?.focus({ preventScroll: true });
                passage.scrollIntoView({ block: "start" });
                setActiveNav("nav-read");
            }
        });
        list.append(button);
    }
    if (!list.childElementCount) list.textContent = "Chưa có bài học ở cấp độ này.";
    dialog.showModal();
}

export function setupSidebar(): void {
    const nav = document.getElementById("header-nav")!;
    const desktop = document.getElementById("desktop-sidebar")!;
    const drawer = document.querySelector<HTMLDialogElement>("#mobile-sidebar")!;
    const open = document.getElementById("side-open")!;
    const toggle = document.getElementById("side-toggle")!;
    const tip = document.getElementById("side-tip")!;
    const mobile = window.matchMedia("(max-width: 980px)");
    const root = document.documentElement;

    function updateToggle(): void {
        const compact = root.classList.contains("side-compact");
        toggle.setAttribute("aria-expanded", String(!compact));
        toggle.setAttribute("aria-label", compact ? "Mở rộng thanh bên" : "Thu gọn thanh bên");
        tip.hidden = true;
    }

    function placeNav(): void {
        drawer.close();
        (mobile.matches ? drawer : desktop).append(nav);
        updateToggle();
    }
    placeNav();
    mobile.addEventListener("change", placeNav);
    toggle.addEventListener("click", () => {
        const compact = root.classList.toggle("side-compact");
        updateToggle();
        try {
            localStorage.setItem("manabi.sidebar", compact ? "compact" : "expanded");
        } catch {
            // Keep the selected layout for this tab when browser storage is unavailable.
        }
    });
    open.addEventListener("click", () => {
        drawer.showModal();
        open.setAttribute("aria-expanded", "true");
        document.getElementById("side-close")?.focus();
    });
    drawer.addEventListener("close", () => open.setAttribute("aria-expanded", "false"));
    drawer.addEventListener("click", event => {
        if (event.target === drawer) drawer.close();
    });
    // Close the modal before a navigation action moves focus or opens another dialog.
    nav.addEventListener("click", event => {
        tip.hidden = true;
        if (drawer.open && (event.target as Element).closest("button")) drawer.close();
    }, true);

    for (const button of nav.querySelectorAll<HTMLButtonElement>(".side-link")) {
        const showTip = () => {
            if (mobile.matches || !root.classList.contains("side-compact")) return;
            const rect = button.getBoundingClientRect();
            tip.textContent = button.querySelector(".side-label")?.textContent ?? "";
            tip.style.top = Math.min(innerHeight - 22, Math.max(22, rect.top + rect.height / 2)) + "px";
            tip.hidden = false;
        };
        button.addEventListener("mouseenter", showTip);
        button.addEventListener("focus", showTip);
        button.addEventListener("mouseleave", () => tip.hidden = true);
        button.addEventListener("blur", () => tip.hidden = true);
        button.addEventListener("keydown", e => { if (e.key === "Escape") tip.hidden = true; });
        button.addEventListener("click", () => {
            if (state.isLoadingLevel) return;
            if (button.dataset.subject) showLessons(button.dataset.subject);
            if (button.dataset.practice) choosePractice(button.dataset.practice === "read");
        });
    }
    nav.addEventListener("scroll", () => tip.hidden = true, true);
    document.querySelectorAll<HTMLElement>("[data-open-dialog]").forEach(button => {
        button.addEventListener("click", () => {
            const dialog = document.getElementById(button.dataset.openDialog!) as HTMLDialogElement;
            dialog.showModal();
        });
    });
    document.querySelectorAll<HTMLDialogElement>("#cards-dialog, #test-options").forEach(dialog => {
        dialog.addEventListener("click", event => {
            if ((event.target as Element).closest(".side-choices button")) dialog.close();
        }, true);
    });
}
