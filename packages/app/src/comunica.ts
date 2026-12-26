import { QueryEngineBase } from '@comunica/actor-init-query';
// Compiled from comunica/config.json by `npm run comunica`.
import engineFactory from './comunica-engine.cjs';

export function createEngine(): QueryEngineBase {
  return new QueryEngineBase(engineFactory());
}
