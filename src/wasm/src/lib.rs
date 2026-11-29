use serde::Serialize;
use wasm_bindgen::prelude::*;

const BOARD_CELLS: usize = 16;
const ACTIONS: [u8; 4] = [0, 1, 2, 3];

#[derive(Serialize)]
struct Observation {
    state: Vec<u32>,
    score: u32,
    steps: u32,
    done: bool,
    won: bool,
    max_tile: u32,
    legal_actions: Vec<u8>,
    action_mask: [bool; 4],
}

#[derive(Serialize)]
struct StepResult {
    state: Vec<u32>,
    score: u32,
    reward: u32,
    steps: u32,
    done: bool,
    valid: bool,
    won: bool,
    max_tile: u32,
    legal_actions: Vec<u8>,
    action_mask: [bool; 4],
}

#[wasm_bindgen]
pub struct Game2048 {
    board: [u32; BOARD_CELLS],
    score: u32,
    steps: u32,
    rng_state: u64,
}

#[wasm_bindgen]
impl Game2048 {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> Game2048 {
        let mut game = Game2048 {
            board: [0; BOARD_CELLS],
            score: 0,
            steps: 0,
            rng_state: 0,
        };
        game.reset_state(seed);
        game
    }

    pub fn reset(&mut self, seed: u32) -> Result<JsValue, JsValue> {
        self.reset_state(seed);
        self.observation()
    }

    pub fn observation(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.make_observation())
            .map_err(|error| JsValue::from_str(&error.to_string()))
    }

    pub fn step(&mut self, action: u8) -> Result<JsValue, JsValue> {
        if action > 3 {
            return Err(JsValue::from_str(
                "Action must be 0 (up), 1 (right), 2 (down), or 3 (left).",
            ));
        }
        if self.is_done() {
            return Err(JsValue::from_str(
                "Game is over. Call reset(seed) before taking another step.",
            ));
        }

        let (valid, reward) = move_board(&mut self.board, action);
        if valid {
            self.score = self.score.saturating_add(reward);
            self.spawn_tile();
        }
        self.steps = self.steps.saturating_add(1);

        let result = self.make_step_result(reward, valid);
        serde_wasm_bindgen::to_value(&result).map_err(|error| JsValue::from_str(&error.to_string()))
    }
}

impl Game2048 {
    fn reset_state(&mut self, seed: u32) {
        self.board = [0; BOARD_CELLS];
        self.score = 0;
        self.steps = 0;
        self.rng_state = if seed == 0 {
            0x9E37_79B9_7F4A_7C15
        } else {
            u64::from(seed)
        };
        self.spawn_tile();
        self.spawn_tile();
    }

    fn next_random(&mut self) -> u64 {
        let mut value = self.rng_state;
        value ^= value >> 12;
        value ^= value << 25;
        value ^= value >> 27;
        self.rng_state = value;
        value.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn spawn_tile(&mut self) {
        let empty_cells: Vec<usize> = self
            .board
            .iter()
            .enumerate()
            .filter_map(|(index, value)| (*value == 0).then_some(index))
            .collect();
        if empty_cells.is_empty() {
            return;
        }

        let empty_index = (self.next_random() % empty_cells.len() as u64) as usize;
        let board_index = empty_cells[empty_index];
        self.board[board_index] = if self.next_random() % 10 == 0 { 4 } else { 2 };
    }

    fn legal_actions(&self) -> Vec<u8> {
        legal_actions_for(&self.board)
    }

    fn is_done(&self) -> bool {
        self.legal_actions().is_empty()
    }

    fn make_observation(&self) -> Observation {
        let legal_actions = self.legal_actions();
        let max_tile = self.board.iter().copied().max().unwrap_or(0);
        Observation {
            state: self.board.to_vec(),
            score: self.score,
            steps: self.steps,
            done: legal_actions.is_empty(),
            won: max_tile >= 2048,
            max_tile,
            action_mask: std::array::from_fn(|action| legal_actions.contains(&(action as u8))),
            legal_actions,
        }
    }

    fn make_step_result(&self, reward: u32, valid: bool) -> StepResult {
        let legal_actions = self.legal_actions();
        let max_tile = self.board.iter().copied().max().unwrap_or(0);
        StepResult {
            state: self.board.to_vec(),
            score: self.score,
            reward,
            steps: self.steps,
            done: legal_actions.is_empty(),
            valid,
            won: max_tile >= 2048,
            max_tile,
            action_mask: std::array::from_fn(|index| legal_actions.contains(&(index as u8))),
            legal_actions,
        }
    }
}

fn legal_actions_for(board: &[u32; BOARD_CELLS]) -> Vec<u8> {
    ACTIONS
        .into_iter()
        .filter(|action| {
            let mut candidate = *board;
            move_board(&mut candidate, *action).0
        })
        .collect()
}

fn line_indices(action: u8, line: usize) -> [usize; 4] {
    match action {
        0 => [line, line + 4, line + 8, line + 12],
        1 => [line * 4 + 3, line * 4 + 2, line * 4 + 1, line * 4],
        2 => [line + 12, line + 8, line + 4, line],
        3 => [line * 4, line * 4 + 1, line * 4 + 2, line * 4 + 3],
        _ => unreachable!("actions are validated before moving the board"),
    }
}

fn merge_line(line: [u32; 4]) -> ([u32; 4], u32) {
    let values: Vec<u32> = line.into_iter().filter(|value| *value != 0).collect();
    let mut merged = [0; 4];
    let mut input = 0;
    let mut output = 0;
    let mut reward: u32 = 0;

    while input < values.len() {
        if input + 1 < values.len() && values[input] == values[input + 1] {
            let value = values[input].saturating_mul(2);
            merged[output] = value;
            reward = reward.saturating_add(value);
            input += 2;
        } else {
            merged[output] = values[input];
            input += 1;
        }
        output += 1;
    }

    (merged, reward)
}

fn move_board(board: &mut [u32; BOARD_CELLS], action: u8) -> (bool, u32) {
    if action > 3 {
        return (false, 0);
    }

    let original = *board;
    let mut reward: u32 = 0;
    for line in 0..4 {
        let indices = line_indices(action, line);
        let values = indices.map(|index| board[index]);
        let (merged, line_reward) = merge_line(values);
        reward = reward.saturating_add(line_reward);
        for (index, value) in indices.into_iter().zip(merged) {
            board[index] = value;
        }
    }

    (*board != original, reward)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_each_pair_once_and_rewards_the_merged_values() {
        let mut board = [2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

        let (valid, reward) = move_board(&mut board, 3);

        assert!(valid);
        assert_eq!(reward, 8);
        assert_eq!(board, [4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }

    #[test]
    fn merges_in_all_four_directions() {
        for action in ACTIONS {
            let mut board = [0; BOARD_CELLS];
            match action {
                0 | 2 => {
                    board[0] = 2;
                    board[4] = 2;
                }
                1 | 3 => {
                    board[0] = 2;
                    board[1] = 2;
                }
                _ => unreachable!(),
            }

            let (valid, reward) = move_board(&mut board, action);

            assert!(valid);
            assert_eq!(reward, 4);
            assert_eq!(board[line_indices(action, 0)[0]], 4);
        }
    }

    #[test]
    fn invalid_moves_do_not_change_the_board_or_become_legal() {
        let board = [2, 4, 8, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        let mut unchanged = board;

        assert_eq!(move_board(&mut unchanged, 3), (false, 0));
        assert_eq!(unchanged, board);
        assert!(!legal_actions_for(&board).contains(&3));
    }

    #[test]
    fn full_board_without_adjacent_matches_has_no_legal_actions() {
        let board = [
            2, 4, 2, 4, //
            4, 2, 4, 2, //
            2, 4, 2, 4, //
            4, 2, 4, 2,
        ];

        assert!(legal_actions_for(&board).is_empty());
    }

    #[test]
    fn resetting_with_the_same_seed_reproduces_the_initial_board() {
        let mut first = Game2048::new(123);
        let mut second = Game2048::new(123);

        first.reset_state(123);
        second.reset_state(123);

        assert_eq!(first.board, second.board);
        assert_eq!(first.board.iter().filter(|value| **value != 0).count(), 2);
    }

    #[test]
    fn initialization_always_places_two_tiles() {
        for seed in [0, 1, 2, 3, 123, 12345] {
            let game = Game2048::new(seed);
            assert_eq!(
                game.board.iter().filter(|value| **value != 0).count(),
                2,
                "seed {seed} should start with two tiles"
            );
        }
    }

    #[test]
    fn a_sequence_of_moves_never_loses_tile_value() {
        let mut game = Game2048::new(1);

        for action in [3, 0, 1, 3, 2, 0, 3, 1, 2, 2, 0, 1, 3, 0] {
            let before_sum: u32 = game.board.iter().sum();
            let (valid, _) = move_board(&mut game.board, action);
            if valid {
                game.spawn_tile();
            }
            let after_sum: u32 = game.board.iter().sum();
            let added_value = after_sum - before_sum;

            if valid {
                assert!(added_value == 2 || added_value == 4);
            } else {
                assert_eq!(added_value, 0);
            }
        }
    }
}
