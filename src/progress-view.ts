import "./styles/progress.css";
import { continueLearning } from "./home-view";
import { getCurrentLevelMeta, getCurrentLevelVocab, showScreen, state } from "./state";
import * as Storage from "./storage";
import { dueItems, savedVocab } from "./study";
import type { StreakDayCell } from "./types";

let period: 7 | 30 = 7;

function element(id: string): HTMLElement {
    return document.getElementById("progress-" + id)!;
}

function renderChart(days: StreakDayCell[]): void {
    const chart = element("chart");
    const max = Math.max(5, ...days.map(day => day.count));
    const step = Math.ceil(max / 5);
    const total = days.reduce((sum, day) => sum + day.count, 0);
    const ticks = Array.from({ length: 6 }, (_, i) =>
        `<span style="bottom:${i * 20}%"><b>${i * step}</b></span>`
    );
    chart.classList.toggle("is-month", period === 30);
    const columns = days.map((day, i) => {
        const date = day.dateKey.slice(5).split("-").reverse().join("/");
        const label = period === 7 ? day.dayLabel : (i % 7 === 0 ? date : "");
        const description = `${day.dayLabel}, ${date} · ${day.count} lượt học`;
        const height = day.count * 100 / (step * 5);
        return `<button type="button" aria-label="${description}" aria-pressed="false">
            <span style="height:${height}%"><b>${day.count}</b></span>
            <small>${label}</small>
        </button>`;
    });
    chart.innerHTML = `<div class="progress-grid" aria-hidden="true">${ticks.join("")}</div>
        <div class="progress-bars">${columns.join("")}</div>`;
    element("detail").textContent = total
        ? `${total} lượt học trong ${period} ngày qua`
        : `Chưa có lượt học trong ${period} ngày qua.`;
}

export function refreshProgress(): void {
    const screen = element("screen");
    if (screen.classList.contains("hidden")) return;

    const stats = Storage.getStudyStats(period);
    const vocab = getCurrentLevelVocab();
    const mastered = new Set(Storage.getMasteredIds());
    const wrong = new Set(Storage.getWrongIds());
    const due = dueItems().length;
    screen.querySelectorAll("[data-progress-level]").forEach(label => {
        label.textContent = getCurrentLevelMeta().code;
    });
    element("current").textContent = stats.currentStreak + " ngày";
    element("best").textContent = stats.longestStreak + " ngày";
    element("mastered").textContent = vocab.filter(item => mastered.has(item.id)).length + " / " + vocab.length;
    element("today").textContent = stats.todayCount + " / " + stats.dailyGoal;
    screen.style.setProperty("--goal-progress", stats.goalProgressPct + "%");
    element("due-count").textContent = due + " từ";
    element("due").toggleAttribute("disabled", !due);
    element("wrong-count").textContent = vocab.filter(item => wrong.has(item.id)).length + " từ";
    element("saved-count").textContent = savedVocab().length + " từ";
    element("options").querySelectorAll("button").forEach(button => {
        button.setAttribute("aria-pressed", String(Number(button.value) === stats.dailyGoal));
    });
    renderChart(stats.days);
}

export function setupProgressView(): void {
    const screen = element("screen");
    const change = element("change-goal");
    const options = element("options");
    function toggleOptions(open: boolean): void {
        options.hidden = !open;
        change.setAttribute("aria-expanded", String(open));
    }

    document.getElementById("nav-btn-progress")!.addEventListener("click", () => {
        if (state.isLoadingLevel) return;
        showScreen("progress-screen");
        toggleOptions(false);
        refreshProgress();
        window.scrollTo(0, 0);
        element("title").focus({ preventScroll: true });
    });
    element("continue").addEventListener("click", continueLearning);
    const ranges = screen.querySelectorAll<HTMLButtonElement>("[data-days]");
    ranges.forEach(button => {
        button.addEventListener("click", () => {
            period = button.dataset.days === "30" ? 30 : 7;
            ranges.forEach(other => other.setAttribute("aria-pressed", String(button === other)));
            renderChart(Storage.getStudyStats(period).days);
        });
    });
    element("chart").addEventListener("click", event => {
        const column = (event.target as Element).closest("button");
        if (!column) return;
        element("chart").querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        column.setAttribute("aria-pressed", "true");
        element("detail").textContent = column.getAttribute("aria-label");
    });
    change.addEventListener("click", () => toggleOptions(options.hidden));
    for (const goal of Storage.VALID_DAILY_GOALS) {
        const button = document.createElement("button");
        button.type = "button";
        button.value = String(goal);
        button.textContent = String(goal);
        button.addEventListener("click", () => {
            Storage.setDailyGoal(goal);
            toggleOptions(false);
            change.focus();
        });
        options.append(button);
    }
}
