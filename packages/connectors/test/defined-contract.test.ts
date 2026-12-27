/** The plugin contract for the first five services that are described by data. */
import { CASES } from './defined-cases.js';
import { describeDefinedContract } from './defined-suite.js';

for (const c of CASES) describeDefinedContract(c);
