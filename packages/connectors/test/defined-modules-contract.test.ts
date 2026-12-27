/** The plugin contract for the described services that came after the first five. */
import { MODULE_CASES } from './defined-cases/index.js';
import { describeDefinedContract } from './defined-suite.js';

for (const c of MODULE_CASES) describeDefinedContract(c);
