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

![An evolved creature takes the tunnel the original cannot fit through](docs/evolve.gif)

Give it a course and the body adapts. Leg count, bone lengths, trunk size, muscle strength, how far each ligament lets a joint move, elastic knee ligaments and the walk itself are all inherited, mutated and selected. The fastest reliable bodies breed. Still no neural network and no gradients.

The route planner uses each body's own height, width and step, so **shape decides which paths exist**. In the race above, the grey original has to walk around. The evolved one is low enough to go through.

Forty generations of 28 bodies per course, champion against the original ([data](results/evolution.csv)). Each ran from 20 starting positions never used in evolution.

| Course | Original arrives | Time | Champion arrives | Time | Champion's body |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Sprint | 100% | 29 s | 95% | 5 s | 8 legs, 104 cm |
| Tunnels | 100% | 51 s | 100% | 9 s | 8 legs, 55 cm |
| Ledges | 20% | 59 s | 100% | 11 s | 8 legs, 91 cm |
| Beam | 100% | 41 s | 100% | 10 s | 6 legs, 99 cm |
| Rubble | 0% | over 60 s | 100% | 13 s | 8 legs, 94 cm |

The original has 4 legs of 72 cm. Times are averages, with 60 s allowed.

What it found, some of it not what the courses were designed for:

- **Tunnels.** The only champion to use its course's shortcut: 14.4 m straight through instead of 19 m around.
- **Ledges.** It never climbs them. It grew too wide for the stairs and runs right around the outside: longer, but faster.
- **Beam.** No champion uses the narrow beam. The side bridge was good enough.
- **Sprint.** It asks for a slow walk, leans forward and lets the startle reflex's quick catching steps carry it at 3 to 4 m/s. That reflex was written to stop falls.
- **More legs win here.** Extra legs only cost weight in this simulation, which probably flatters them.
- **Specialists.** The sprint champion fails the beam course 10 times out of 10. The ledges and rubble champions manage 9 or 10 out of 10 on everything.

Evolution runs on known courses, so it tests bodies and not exploring. Each result is one run from one random seed.

```sh
npm run evolve -- tunnel 40 28   # course, generations, population. About 10 minutes on 2 cores
npm run matrix                   # every champion on every course
npm run build                    # docs/evolve.html: race generations, or evolve live in the browser
```

[`src/shape.js`](src/shape.js) turns genes into a body, [`src/evolve.js`](src/evolve.js) holds the genes, scoring and breeding, and [`src/courses.js`](src/courses.js) the courses. A body whose parts pass 20 m/s is disqualified, so a physics glitch cannot win.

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
