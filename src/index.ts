import init, { Game2048 } from "./wasm/pkg/hello_wasm.js";

type Observation = {
    state: number[];
    score: number;
    steps: number;
    done: boolean;
    won: boolean;
    max_tile: number;
    legal_actions: number[];
    action_mask: boolean[];
};

type StepResult = Observation & {
    reward: number;
    valid: boolean;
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
const newGameButton = getRequiredElement<HTMLButtonElement>("#new-game");
const actionButtons = document.querySelectorAll<HTMLButtonElement>("[data-action]");

let game: Game2048 | undefined;
let bestScore = Number(localStorage.getItem("2048-best-score") ?? 0);

function randomSeed(): number {
    return Math.floor(Math.random() * 0x1_0000_0000);
}

function render(observation: Observation): void {
    boardElement.replaceChildren();
    for (const value of observation.state) {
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

    scoreElement.textContent = String(observation.score);
    if (observation.score > bestScore) {
        bestScore = observation.score;
        localStorage.setItem("2048-best-score", String(bestScore));
    }
    bestScoreElement.textContent = String(bestScore);

    for (const button of actionButtons) {
        const action = Number(button.dataset.action);
        button.disabled = observation.done || !observation.action_mask[action];
    }

    statusElement.textContent = observation.done
        ? "Game over. Start a new game to play again."
        : observation.won
          ? "2048 reached! Keep going or start a new game."
          : "Use arrow keys or WASD to move.";
}

function move(action: number): void {
    if (!game) return;
    const result = game.step(action) as StepResult;
    render(result);
    if (!result.valid && !result.done) {
        statusElement.textContent = "That move does not change the board.";
    }
}

function startNewGame(): void {
    if (!game) return;
    render(game.reset(randomSeed()) as Observation);
}

const keyActions: Record<string, number> = {
    ArrowUp: 0,
    w: 0,
    ArrowRight: 1,
    d: 1,
    ArrowDown: 2,
    s: 2,
    ArrowLeft: 3,
    a: 3,
};

document.addEventListener("keydown", (event) => {
    const action = keyActions[event.key] ?? keyActions[event.key.toLowerCase()];
    if (action === undefined) return;
    event.preventDefault();
    if (game && !game.observation().done) move(action);
});

for (const button of actionButtons) {
    button.addEventListener("click", () => {
        const action = Number(button.dataset.action);
        if (Number.isInteger(action) && action >= 0 && action < 4) move(action);
    });
}

newGameButton.addEventListener("click", startNewGame);

async function start(): Promise<void> {
    try {
        await init({
            module_or_path: new URL("../src/wasm/pkg/hello_wasm_bg.wasm", import.meta.url),
        });
        game = new Game2048(randomSeed());
        render(game.observation() as Observation);
    } catch (error) {
        statusElement.textContent = "Could not load the 2048 game engine.";
        console.error(error);
    }
}

void start();
