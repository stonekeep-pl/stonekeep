/** What every described service does, for the services that came after the first five. */
import { MODULE_CASES } from './defined-cases/index.js';
import { describeDefinedBehaviour, useServer } from './defined-suite.js';

useServer();
for (const c of MODULE_CASES) describeDefinedBehaviour(c);
