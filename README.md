# 2048

A browser-playable 2048 game with a deterministic, seeded WebAssembly environment for reinforcement-learning agents.

## Play

Run `wasm-pack build --target web` from `src/wasm`, then run `npm run build`. The game is controlled with the arrow keys or WASD; the on-screen controls are available on touch devices.

## Reinforcement-learning API

The generated WebAssembly module is in `src/wasm/pkg`. Its `Game2048` class provides a seeded environment:

```js
import init, { Game2048 } from "./wasm/pkg/hello_wasm.js";

await init();
const env = new Game2048(1234);

const observation = env.observation();
const result = env.step(0);
// result.state, result.reward, result.done, result.action_mask
```

- `new Game2048(seed)` and `env.reset(seed)` initialize the same board for the same seed.
- `state` is a row-major array of 16 tile values; empty cells are `0`.
- Actions are `0` up, `1` right, `2` down, and `3` left.
- `legal_actions` lists available actions; `action_mask` is a four-element boolean mask in action order.
- `step(action)` returns the new state, score, score-delta `reward`, `done`, `valid`, `won`, `max_tile`, legal actions, and step count. Invalid moves leave the board unchanged, spawn no tile, and return a reward of `0`.
- `done` means no moves remain. Reaching `2048` sets `won` but does not end the episode.
- Invalid action numbers and stepping after `done` return errors; reset the environment to start a new episode.

The GitHub Pages workflow builds the WASM package before bundling and publishing the site.
