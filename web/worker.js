import { evaluate } from '../src/evolve.js';
import { COURSES } from '../src/courses.js';

const levels = {};
onmessage = ({ data: { job, id, genome, trials } }) => {
  levels[id] ??= { world: COURSES[id].build(), reference: [[0, 0, 0], [1, 0, 0]], seed: id };
  postMessage({ job, result: evaluate(levels[id], genome, trials) });
};
