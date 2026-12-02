type FrameMessage = { type: "frame"; state: number[]; action: number; score: number; over: boolean };

type StatsMessage = {
    type: "stats";
    episodes: number;
    moves: number;
    bestScore: number;
    bestTile: number;
    average: number;
    history: number[];
    games: number;
    shown: number;
};

function getRequiredElement<T extends Element>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing required game element: ${selector}`);
    return element;
}

const boardElement = getRequiredElement<HTMLElement>("#board");
const scoreElement = getRequiredElement<HTMLElement>("#score");
const bestScoreElement = getRequiredElement<HTMLElement>("#best-score");
const statusElement = getRequiredElement<HTMLElement>("#status");
const resetButton = getRequiredElement<HTMLButtonElement>("#reset-training");
const threadSelect = getRequiredElement<HTMLSelectElement>("#thread");
const chartElement = getRequiredElement<SVGElement>("#chart");
const statElements = {
    episodes: getRequiredElement<HTMLElement>("#stat-episodes"),
    moves: getRequiredElement<HTMLElement>("#stat-moves"),
    average: getRequiredElement<HTMLElement>("#stat-average"),
    bestTile: getRequiredElement<HTMLElement>("#stat-best-tile"),
};

let previousState: number[] | undefined;

function render(state: number[]): void {
    boardElement.replaceChildren();
    for (const value of state) {
        const tile = document.createElement("div");
        tile.className = "tile";
        tile.setAttribute("role", "gridcell");
        tile.setAttribute("aria-label", value === 0 ? "Empty" : String(value));
        if (value !== 0) {
            tile.dataset.value = String(value);
            tile.textContent = String(value);
        }
        boardElement.append(tile);
    }

}

const SLIDE_MS = 120;

type TileMove = { dest: number; sources: number[] };

function planMoves(state: number[], action: number): TileMove[] {
    const moves: TileMove[] = [];
    for (let n = 0; n < 4; n++) {
        const line = [0, 1, 2, 3].map((k) =>
            action === 0 ? n + 4 * k : action === 1 ? 4 * n + 3 - k : action === 2 ? n + 4 * (3 - k) : 4 * n + k,
        );
        let last: TileMove | undefined;
        let lastMerged = false;
        let next = 0;
        for (const index of line) {
            const value = state[index];
            if (value === 0) continue;
            if (last && !lastMerged && state[last.sources[0]] === value) {
                last.sources.push(index);
                lastMerged = true;
            } else {
                last = { dest: line[next++], sources: [index] };
                lastMerged = false;
                moves.push(last);
            }
        }
    }
    return moves;
}

function animateMove(before: number[], after: number[], action: number): void {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cells = Array.from(boardElement.children) as HTMLElement[];
    const boardRect = boardElement.getBoundingClientRect();
    const options = { duration: SLIDE_MS, easing: "ease-out" } as const;
    const occupied = new Set<number>();

    for (const { dest, sources } of planMoves(before, action)) {
        occupied.add(dest);
        const destRect = cells[dest].getBoundingClientRect();
        const offset = (source: number) => {
            const rect = cells[source].getBoundingClientRect();
            return `translate(${rect.left - destRect.left}px, ${rect.top - destRect.top}px)`;
        };
        const merged = sources.length > 1;

        if (merged) {
            const ghost = cells[sources[1]].cloneNode(true) as HTMLElement;
            ghost.removeAttribute("role");
            ghost.setAttribute("aria-hidden", "true");
            ghost.dataset.value = String(before[sources[1]]);
            ghost.textContent = String(before[sources[1]]);
            Object.assign(ghost.style, {
                position: "absolute",
                left: `${destRect.left - boardRect.left}px`,
                top: `${destRect.top - boardRect.top}px`,
                width: `${destRect.width}px`,
                height: `${destRect.height}px`,
                zIndex: "1",
                pointerEvents: "none",
            });
            boardElement.append(ghost);
            ghost
                .animate([{ transform: offset(sources[1]) }, { transform: "none" }], options)
                .finished.then(() => ghost.remove(), () => ghost.remove());
        }

        const frames: Keyframe[] = [{ transform: offset(sources[0]) }, { transform: "none" }];
        cells[dest].style.zIndex = "2";
        cells[dest]
            .animate(frames, options)
            .finished.then(
                () => {
                    cells[dest].style.zIndex = "";
                    if (merged) {
                        cells[dest].animate(
                            [{ transform: "scale(1.15)" }, { transform: "scale(1)" }],
                            { duration: 100, easing: "ease-out" },
                        );
                    }
                },
                () => {},
            );
    }

    after.forEach((value, index) => {
        if (value !== 0 && !occupied.has(index)) {
            cells[index].animate(
                [{ transform: "scale(0)" }, { transform: "scale(1)" }],
                { duration: 120, delay: SLIDE_MS, easing: "ease-out", fill: "backwards" },
            );
        }
    });
}

const format = new Intl.NumberFormat();

function drawChart(history: number[]): void {
    if (history.length < 2) {
        chartElement.replaceChildren();
        return;
    }
    const max = Math.max(...history, 1);
    const points = history
        .map((value, i) => `${(i / (history.length - 1)) * 200},${48 - (value / max) * 46}`)
        .join(" ");
    chartElement.innerHTML = `<polyline points="${points}" fill="none" stroke="#f67c5f" stroke-width="2" vector-effect="non-scaling-stroke" />`;
}

function showFrame(frame: FrameMessage): void {
    scoreElement.textContent = format.format(frame.score);
    if (frame.over) {
        statusElement.textContent = "Game over — the agent is starting a new game.";
        return;
    }
    statusElement.textContent = "The agent is playing and learning.";
    const before = previousState;
    render(frame.state);
    previousState = frame.state;
    if (before && frame.action >= 0) animateMove(before, frame.state, frame.action);
}

function showStats(stats: StatsMessage): void {
    bestScoreElement.textContent = format.format(stats.bestScore);
    statElements.episodes.textContent = format.format(stats.episodes);
    statElements.moves.textContent = format.format(stats.moves);
    statElements.average.textContent = format.format(stats.average);
    statElements.bestTile.textContent = format.format(stats.bestTile);
    if (threadSelect.options.length !== stats.games) {
        threadSelect.replaceChildren(
            ...Array.from({ length: stats.games }, (_, i) => new Option(`Game ${i + 1}`, String(i))),
        );
    }
    if (document.activeElement !== threadSelect) threadSelect.value = String(stats.shown);
    drawChart(stats.history);
}

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

worker.addEventListener("message", (event: MessageEvent<FrameMessage | StatsMessage>) => {
    if (event.data.type === "frame") showFrame(event.data);
    else showStats(event.data);
});

worker.addEventListener("error", (event) => {
    statusElement.textContent = "Could not start the training worker.";
    console.error(event);
});

threadSelect.addEventListener("change", () => {
    previousState = undefined;
    worker.postMessage({ type: "show", index: Number(threadSelect.value) });
});

resetButton.addEventListener("click", () => {
    if (!confirm("Erase all training progress and start over?")) return;
    previousState = undefined;
    worker.postMessage({ type: "reset" });
});

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") worker.postMessage({ type: "save" });
});
window.addEventListener("pagehide", () => worker.postMessage({ type: "save" }));
