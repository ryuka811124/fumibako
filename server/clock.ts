import { dayOf, type Day } from '../shared/dates.js';
import { config } from './config.js';

/** Today in Japan, or the fixed day from FUMIBAKO_TODAY. */
export const today = (): Day => config.today ?? dayOf(new Date());
