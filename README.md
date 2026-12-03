[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/201845076/tiny-nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/201845076/tiny-nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
# tiny-nonogram-solver

A nonogram solver for the make.fun bounty "Build the best nonogram solver". One program answers all 10 puzzles of a set in a single run: exact line solving (forward/backward DP over block placements), cell probing at every search node, and depth-first search branching on whole line placements, budgeted purely by counted line solves so two runs write byte-identical answers.
