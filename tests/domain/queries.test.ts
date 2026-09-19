import { WorldRepository } from '../helpers/world-repository.js';
import { describeQueryContract } from './query-contract.js';

describeQueryContract('in-memory', (world) => new WorldRepository(world));
