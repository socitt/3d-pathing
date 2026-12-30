# 3D pathing

A four-legged creature made of bones, ligaments and muscles walks the shortest route it can see through a 3D world: up stairs, over and under bridges, through crawl spaces, around drops. There is no neural network. The controller is plain JavaScript you can read.

![The creature explores, plans and reaches its goal](docs/demo.gif)

White is what it has seen. Yellow is unknown. Blue is its current plan, black is where it walked, and red is the best route with full knowledge.

## Results

These are for the original, hand-designed body.

Tested on 128 generated worlds that were never used while writing or tuning, after the code was frozen ([data](results/heldout.csv)).

| | Arrived | SPL | Extra distance when it arrives |
| :--- | ---: | ---: | ---: |
| First walk, sees only what its eyes reach | 109 / 128 (85%) | 0.743 | 22% on average |
| Second walk, keeps its memory of the first | 114 / 128 (89%) | 0.825 | 11% on average |

The median successful first walk is as short as the best route. The average is higher because sometimes the only stairs are on the far side and it has to go and find them. Of the 19 failures, 10 ran out of time (3 minutes), 8 fell into the chasm and 1 could not get up.

[SPL](https://arxiv.org/abs/1807.06757) is success weighted by path length: 1 means always arriving by the shortest route. "Best route" is an any-angle search with full knowledge and the same body limits. It is near-optimal, not proven optimal. Walked distance is lightly smoothed to ignore body sway, and arrival counts within 0.45 m, so a walk can measure slightly shorter than "best".

## Run it

```sh
npm install
npm run build        # writes docs/index.html and docs/evolve.html, open them in a browser
npm test
npm run eval -- 0 40 # walk worlds 0 to 39
```

The simulator needs only Node. `three` and `esbuild` are for the viewer. In the viewer, drag to orbit, pinch to zoom, and tap ground it has seen to move the goal.

## Evolution

![An evolved creature climbs a hill of ledges that stops the original at the first step](docs/evolve.gif)

Give it a course and the body adapts. Leg count, bone lengths, trunk size, muscle strength, how far each ligament lets a joint move, elastic knee ligaments and the walk itself are all inherited, mutated and selected. The fastest reliable bodies breed. Still no neural network and no gradients.

Every course is a causeway over a drop, so there is no way around. The route planner uses each body's own height, width and step, so **shape decides which paths exist**. A body with no way through walks as far as it can, and is scored on that.

Champion against the original, from 20 starting positions not used in evolution, with 60 s allowed ([data](results/evolution.csv)):

| Course | Original (4 legs, 72 cm) | Champion | Champion's body |
| :--- | :--- | :--- | :--- |
| **Sprint.** Flat ground | 20/20, 33 s | 20/20, 10 s | 4 legs, 140 cm |
| **Tunnels.** Tunnels 0.4, 0.6 and 0.8 m high | 20/20, 33 s | 20/20, 9 s | 4 legs, 82 cm |
| **Ledges.** A wall of 0.4 m ledges | 0/20, gets 25% of the way | 20/20, 18 s | 6 legs, 139 cm |
| **Beam.** One 0.6 m beam over a drop | 0/20, gets 29% of the way | 16/20, 10 s | 6 legs, 99 cm |
| **Rubble.** Loose 0.2 and 0.4 m blocks | 5/20, 58 s | 20/20, 11 s | 6 legs, 144 cm |
| **Terraces.** A 1.6 m hill of mixed steps | 0/20, gets 18% of the way | 19/20, 15 s | 8 legs, 144 cm |
| **Bridges.** Islands at different heights, joined by beams | 0/20, gets 40% of the way | 18/20, 13 s | 6 legs, 107 cm |
| **Hurdles.** Bars to step over and duck under | 0/20, gets 30% of the way | 4/20, 54 s | 8 legs, 119 cm |
| **Gauntlet.** Ledges, low roof, beam, rubble, doorway | 0/20, gets 13% of the way | 20/20, 16 s | 8 legs, 121 cm |

Hurdles is not really solved. The gauntlet champion's 20 of 20 is on the simulator in Node. In Chrome, where math rounds differently, it sometimes falls.

### Specialists and one all-rounder

Each champion on every course, arrivals out of 20:

| Evolved on ↓ / run on → | Sprint | Tunnels | Ledges | Beam | Rubble | Terraces | Bridges | Hurdles | Gauntlet |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sprint | 20 | 0 | 1 | 0 | 8 | 0 | 0 | 0 | 0 |
| Tunnels | 17 | 20 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Ledges | 20 | 0 | 20 | 0 | 20 | 18 | 0 | 0 | 0 |
| Beam | 20 | 0 | 0 | 16 | 8 | 0 | 1 | 0 | 0 |
| Rubble | 20 | 0 | 19 | 0 | 20 | 10 | 0 | 0 | 0 |
| Terraces | 20 | 0 | 19 | 0 | 20 | 19 | 0 | 0 | 0 |
| Bridges | 20 | 5 | 12 | 14 | 20 | 8 | 18 | 0 | 13 |
| Hurdles | 20 | 20 | 20 | 0 | 20 | 9 | 0 | 4 | 0 |
| Gauntlet | 20 | 20 | 20 | 16 | 20 | 20 | 11 | 0 | 20 |

The beam body cannot climb ledges and the ledge body cannot cross beams. The gauntlet champion, bred on a bit of everything, is the best all-rounder.

### Random maps

`docs/evolve.html` has a Random map button. It strings together ledges, stairs, low roofs, beams, rubble, hurdles and doorways, checks that some body could cross, and evolves on it live in the browser with the leading family racing side by side. The same number always gives the same map: `npm run evolve -- random-123`.

### How selection works

- 100 points for arriving, up to 100 more for speed, a little off for energy and falls. Bodies that do not arrive get up to 80 for distance covered.
- Each extra pair of legs costs 3% of the score. Without a price, almost everything grew eight legs.
- Six courses start from the original creature. Bridges, hurdles, the gauntlet and random maps combine skills, so they start from the other winners. Starting from the original, bridges stalled halfway after 36 generations.

Evolution finds every loophole, so some rules exist to close them:

- A body whose parts pass 20 m/s is disqualified, so a physics glitch cannot win.
- Only distance covered with a foot on the ground counts. Before that, bodies that could not cross a gap leapt off the edge to score a little further. The six courses that start from the original were evolved before this rule.

An earlier version of this page said the ledges champion chose to run around the ledges. That was wrong. A planner bug made every 0.4 m ledge look like a cliff, so climbing was impossible. It is fixed and has a test.

Evolution runs on known courses, so it tests bodies and not exploring. Each result is one run from one random seed.

```sh
npm run evolve -- sprint,tunnel,ledges,beam,rubble,terraces 36 28 # courses, generations, population
npm run evolve -- bridges,hurdles,gauntlet 45 32 2                # ... and random seed. About 10 minutes a course on 2 cores
npm run matrix -- 20                                              # every champion on every course
npm run build                                                     # docs/evolve.html
```

[`src/shape.js`](src/shape.js) turns genes into a body, [`src/evolve.js`](src/evolve.js) holds the genes, scoring and breeding, and [`src/courses.js`](src/courses.js) the courses and random maps.

## How it works

`muscles = policy.act(obs, step)`. The policy gets its own pose, foot contacts, a depth image and the goal position. It never gets the world.

| File | What it does |
| :--- | :--- |
| [`src/world.js`](src/world.js) | Generates voxel worlds from a seed |
| [`src/body.js`](src/body.js) | Physics: 19 point masses, rigid bones, tension-only ligaments, 24 force-limited muscles |
| [`src/eyes.js`](src/eyes.js) | Depth rays, and the memory built from them: open, solid or unknown |
| [`src/planner.js`](src/planner.js) | A* over every walkable level, then pulled tight into straight lines |
| [`src/policy.js`](src/policy.js) | Route following, gait, balance and reflexes |

- **Body.** Muscle forces come in equal and opposite pairs, so it can only move by pushing on the ground. A test checks this. Each modelled muscle stands for an opposing pair, so it can push as well as pull.
- **Shortest visible path.** Unseen ground is assumed walkable at 1.3 times the cost. The creature heads into the unknown when that looks shorter, and replans as it sees more.
- **Constraints.** 0.2 m steps, 0.8 m of headroom when crouched, and clearance from walls and drops.
- **Walking.** One foot moves at a time. Six muscle lengths per leg come from inverse kinematics.

## What came from "Beating Neural Nets with Code"

This project borrows its method from [Trinkle23897/beating-neural-nets](https://github.com/Trinkle23897/beating-neural-nets) by Jiayi Weng, not its code:

1. The policy is code, with a strict `policy(obs, step)` boundary.
2. Learning means finding a failure, changing the rule that caused it, and rerunning the same seeds.
3. Numbers are tuned without gradients ([`scripts/tune.js`](scripts/tune.js)).
4. The final version is frozen, then tested once on worlds it has never met.
5. Solved problems are cached. Here that is the map it keeps for the second walk.

Failures that shaped it, on the 40 development worlds:

| Finding | Arrived |
| :--- | ---: |
| Creeping gait, but vision sometimes marked open air as solid | 0 / 40 |
| Fixed the ray rounding error behind those phantom blocks | 20 / 40 |
| Stumble reflex: a stopped foot lifts instead of pushing harder | 22 / 40 |
| Gait numbers tuned | 28 / 40 |
| Righting reflex, remembers where stairs are not, tuned with vision on | 33 / 40 |

The rows are not a clean experiment: time limits and the rule for ending a fall also changed along the way. The table below is one.

### What each rule is worth

One rule removed at a time, on 48 other worlds ([data](results/ablation.csv)).

| Removed | Arrived | SPL | Falls |
| :--- | ---: | ---: | ---: |
| Nothing | 42 / 48 | 0.800 | 14 |
| Slowing on rough ground | 35 | 0.676 | 70 |
| Body pitch on stairs | 36 | 0.706 | 41 |
| Stumble reflex | 38 | 0.715 | 40 |
| Foothold choice | 39 | 0.743 | 17 |
| Any-angle routes | 41 | 0.769 | 19 |
| Crouching | 40 | 0.775 | 18 |
| Startle reflex | 41 | 0.780 | 19 |
| Sticking with a route unless a new one is clearly better | 42 | 0.782 | 17 |
| Righting reflex | 41 | 0.788 | 19 |
| Ruling out unseen stairs nearby | 41 | 0.788 | 14 |
| Backing out when stuck | 43 | 0.813 | 9 |

With 48 worlds, differences of a world or two are noise. Backing out when stuck may not be earning its place.

## Limits

- Stairs are where it falls. Turning to face them squarely was tried and made things worse.
- It knows its own position exactly, and its depth image has no noise.
- Results repeat exactly within one JavaScript engine. Browsers round some math differently from Node, so the same world can play out differently there.
- Development used worlds 0 to 39 and 100 to 109, tuning used 200 to 235, the held-out test 1000 to 1127, and the rule table 2000 to 2047.

## Reproduce

```sh
node scripts/eval.js 1000 128 '{}' results/heldout.csv # about 7 minutes on 2 cores
node scripts/ablate.js 2000 48
node scripts/tune.js 1 20                              # random seed, minutes
node scripts/build.js --record && python3 scripts/record.py # add `evolve` for the second GIF
```
