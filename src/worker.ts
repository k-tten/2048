// Background trainer: an n-tuple network learned with TD(0) on afterstates.
// Many games are interleaved and all update the same shared network.

const CELLS = 16;
const LEVELS = 12;
const TABLE_SIZE = LEVELS ** 6;
const SHAPES = [
    [0, 1, 2, 3, 4, 5],
    [4, 5, 6, 7, 8, 9],
    [0, 1, 2, 4, 5, 6],
    [4, 5, 6, 8, 9, 10],
];
const GAME_COUNT = 8;
const ALPHA = 0.1;
const DISPLAY_STEP_MS = 220;
const DISPLAY_RESTART_MS = 1800;
const STATS_INTERVAL_MS = 400;
const SAVE_INTERVAL_MS = 60_000;
const HISTORY_WINDOW = 100;
const MAX_HISTORY = 300;

type Stats = {
    episodes: number;
    moves: number;
    bestScore: number;
    bestTile: number;
    recent: number[];
    history: number[];
};

type Game = {
    board: Uint8Array;
    score: number;
    prevAfter: Uint8Array;
    hasPrev: boolean;
};

const ctx = self as unknown as {
    postMessage(message: unknown): void;
    onmessage: ((event: MessageEvent) => void) | null;
};

function mapCell(index: number, transform: number): number {
    let r = Math.floor(index / 4);
    let c = index % 4;
    for (let i = 0; i < transform % 4; i++) [r, c] = [c, 3 - r];
    if (transform >= 4) c = 3 - c;
    return r * 4 + c;
}

const SYMMETRIES: number[][][] = SHAPES.map((shape) =>
    Array.from({ length: 8 }, (_, t) => shape.map((cell) => mapCell(cell, t))),
);

// Lines ordered from the edge tiles slide toward, per action (0 up, 1 right, 2 down, 3 left).
const LINES: number[][][] = [0, 1, 2, 3].map((action) =>
    [0, 1, 2, 3].map((n) =>
        [0, 1, 2, 3].map((k) =>
            action === 0 ? n + 4 * k : action === 1 ? 4 * n + 3 - k : action === 2 ? n + 4 * (3 - k) : 4 * n + k,
        ),
    ),
);

let weights: Float32Array[] = [];
let stats: Stats = emptyStats();
let games: Game[] = [];
let shown = 0;
let dirty = false;

function emptyStats(): Stats {
    return { episodes: 0, moves: 0, bestScore: 0, bestTile: 0, recent: [], history: [] };
}

function initWeights(): void {
    weights = SHAPES.map(() => new Float32Array(TABLE_SIZE));
}

function value(board: Uint8Array): number {
    let total = 0;
    for (let s = 0; s < SHAPES.length; s++) {
        const table = weights[s];
        for (const positions of SYMMETRIES[s]) {
            let index = 0;
            for (let k = 0; k < 6; k++) index = index * LEVELS + Math.min(board[positions[k]], LEVELS - 1);
            total += table[index];
        }
    }
    return total;
}

function adjust(board: Uint8Array, delta: number): void {
    for (let s = 0; s < SHAPES.length; s++) {
        const table = weights[s];
        for (const positions of SYMMETRIES[s]) {
            let index = 0;
            for (let k = 0; k < 6; k++) index = index * LEVELS + Math.min(board[positions[k]], LEVELS - 1);
            table[index] += delta;
        }
    }
}

const FEATURES = SHAPES.length * 8;
const line = new Uint8Array(4);

// Writes the slid board to `out` and returns the merge reward, or -1 if nothing moved.
function slide(board: Uint8Array, action: number, out: Uint8Array): number {
    out.set(board);
    let reward = 0;
    let moved = false;
    for (const indices of LINES[action]) {
        let count = 0;
        let merged = false;
        for (let k = 0; k < 4; k++) {
            const v = board[indices[k]];
            if (v === 0) continue;
            if (count > 0 && !merged && line[count - 1] === v) {
                line[count - 1] = v + 1;
                reward += 2 ** (v + 1);
                merged = true;
            } else {
                line[count++] = v;
                merged = false;
            }
        }
        for (let k = 0; k < 4; k++) {
            const v = k < count ? line[k] : 0;
            if (out[indices[k]] !== v) moved = true;
            out[indices[k]] = v;
        }
    }
    return moved ? reward : -1;
}

function spawn(board: Uint8Array): void {
    const empty: number[] = [];
    for (let i = 0; i < CELLS; i++) if (board[i] === 0) empty.push(i);
    if (empty.length === 0) return;
    board[empty[Math.floor(Math.random() * empty.length)]] = Math.random() < 0.9 ? 1 : 2;
}

function newGame(): Game {
    const game: Game = {
        board: new Uint8Array(CELLS),
        score: 0,
        prevAfter: new Uint8Array(CELLS),
        hasPrev: false,
    };
    spawn(game.board);
    spawn(game.board);
    return game;
}

const candidates = Array.from({ length: 4 }, () => new Uint8Array(CELLS));

type StepOutcome = { action: number; over: boolean };

function step(game: Game): StepOutcome {
    let best = -1;
    let bestValue = -Infinity;
    let bestReward = 0;
    for (let a = 0; a < 4; a++) {
        const reward = slide(game.board, a, candidates[a]);
        if (reward < 0) continue;
        const v = reward + value(candidates[a]);
        if (v > bestValue) {
            bestValue = v;
            bestReward = reward;
            best = a;
        }
    }

    if (best < 0) {
        if (game.hasPrev) adjust(game.prevAfter, (ALPHA / FEATURES) * (0 - value(game.prevAfter)));
        dirty = true;
        recordEpisode(game);
        return { action: -1, over: true };
    }

    if (game.hasPrev) adjust(game.prevAfter, (ALPHA / FEATURES) * (bestValue - value(game.prevAfter)));
    const after = candidates[best];
    game.score += bestReward;
    game.prevAfter.set(after);
    game.hasPrev = true;
    game.board.set(after);
    spawn(game.board);
    stats.moves++;
    dirty = true;
    return { action: best, over: false };
}

function recordEpisode(game: Game): void {
    const maxExp = Math.max(...game.board);
    stats.episodes++;
    stats.bestScore = Math.max(stats.bestScore, game.score);
    stats.bestTile = Math.max(stats.bestTile, 2 ** maxExp);
    stats.recent.push(game.score);
    if (stats.recent.length > HISTORY_WINDOW) stats.recent.shift();
    if (stats.episodes % HISTORY_WINDOW === 0) {
        const average = stats.recent.reduce((a, b) => a + b, 0) / stats.recent.length;
        stats.history.push(Math.round(average));
        if (stats.history.length > MAX_HISTORY) stats.history.shift();
    }
}

function toValues(board: Uint8Array): number[] {
    return Array.from(board, (v) => (v === 0 ? 0 : 2 ** v));
}

// --- persistence ---

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("2048-trainer", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("kv");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function dbGet<T>(key: string): Promise<T | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction("kv").objectStore("kv").get(key);
        request.onsuccess = () => resolve(request.result as T | undefined);
        request.onerror = () => reject(request.error);
    });
}

async function dbPutAll(entries: Record<string, unknown>): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        const store = tx.objectStore("kv");
        for (const [key, entry] of Object.entries(entries)) store.put(entry, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function dbClear(): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

let saving = false;

async function save(): Promise<void> {
    if (saving || !dirty) return;
    saving = true;
    dirty = false;
    try {
        await dbPutAll({ weights, stats });
        lastSave = performance.now();
    } catch (error) {
        dirty = true;
        lastSave = performance.now();
        console.error("Could not save training progress", error);
    } finally {
        saving = false;
    }
}

async function load(): Promise<void> {
    initWeights();
    try {
        const savedWeights = await dbGet<Float32Array[]>("weights");
        const savedStats = await dbGet<Stats>("stats");
        if (savedWeights && savedWeights.length === SHAPES.length && savedWeights.every((w) => w.length === TABLE_SIZE)) {
            weights = savedWeights;
            if (savedStats) stats = { ...emptyStats(), ...savedStats };
        }
    } catch (error) {
        console.error("Could not load training progress", error);
    }
}

// --- main loop ---

let lastSave = performance.now();
let lastStats = 0;
let nextDisplayStep = 0;
let displayResumeAt = 0;

function postStats(): void {
    const recent = stats.recent;
    ctx.postMessage({
        type: "stats",
        episodes: stats.episodes,
        moves: stats.moves,
        bestScore: stats.bestScore,
        bestTile: stats.bestTile,
        average: recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : 0,
        history: stats.history,
        games: GAME_COUNT,
        shown,
    });
}

function postFrame(action: number, over: boolean): void {
    const game = games[shown];
    ctx.postMessage({ type: "frame", state: toValues(game.board), action, score: game.score, over });
}

function tick(): void {
    const now = performance.now();

    if (now >= displayResumeAt && now >= nextDisplayStep) {
        const game = games[shown];
        const outcome = step(game);
        nextDisplayStep = now + DISPLAY_STEP_MS;
        if (outcome.over) {
            postFrame(-1, true);
            games[shown] = newGame();
            displayResumeAt = now + DISPLAY_RESTART_MS;
            setTimeout(() => postFrame(-1, false), DISPLAY_RESTART_MS);
        } else {
            postFrame(outcome.action, false);
        }
    }

    while (performance.now() - now < 20) {
        for (let i = 0; i < GAME_COUNT; i++) {
            if (i === shown) continue;
            if (step(games[i]).over) games[i] = newGame();
        }
    }

    if (now - lastStats >= STATS_INTERVAL_MS) {
        lastStats = now;
        postStats();
    }
    if (now - lastSave >= SAVE_INTERVAL_MS) void save();
    setTimeout(tick, 0);
}

ctx.onmessage = (event: MessageEvent) => {
    const message = event.data as { type: string; index?: number };
    if (message.type === "show" && typeof message.index === "number") {
        shown = Math.max(0, Math.min(GAME_COUNT - 1, message.index));
        nextDisplayStep = 0;
        displayResumeAt = 0;
        postFrame(-1, false);
        postStats();
    } else if (message.type === "save") {
        void save();
    } else if (message.type === "reset") {
        void dbClear().then(() => {
            initWeights();
            stats = emptyStats();
            games = Array.from({ length: GAME_COUNT }, newGame);
            dirty = false;
            postFrame(-1, false);
            postStats();
        });
    }
};

void load().then(() => {
    games = Array.from({ length: GAME_COUNT }, newGame);
    postFrame(-1, false);
    postStats();
    tick();
});
