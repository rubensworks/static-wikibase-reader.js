import { QueryEngineBase } from '@comunica/actor-init-query';
// Compiled from comunica/orcid/config.json by `npm run comunica:orcid`.
import engineFactory from './orcid-engine.cjs';

export function createEngine(): QueryEngineBase {
  return new QueryEngineBase(engineFactory());
}
