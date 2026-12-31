import {
  DeliveryNotFoundError,
  DeliveryNotReschedulableError,
  InvalidWindowError,
  NoChangeError,
} from '../errors.js';
import type { FleetRepository } from '../repository.js';
import type { IsoTimestamp } from '../types.js';

export const MIN_WINDOW_MINUTES = 30;
export const MAX_WINDOW_HOURS = 12;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export interface RescheduleDeliveryInput {
  deliveryId: string;
  windowStart: Date;
  windowEnd: Date;
}

/** What rescheduling the delivery would change, already checked against every rule. */
export interface DeliveryReschedule {
  deliveryId: string;
  routeId: string;
  stopSeq: number;
  /** When the route plan has the truck at this stop; rescheduling does not move it. */
  plannedArrival: IsoTimestamp;
  windowStart: IsoTimestamp;
  windowEnd: IsoTimestamp;
  previousWindowStart: IsoTimestamp;
  previousWindowEnd: IsoTimestamp;
  /** False means the route plan no longer meets the window: a human has to replan. */
  arrivalWithinWindow: boolean;
}

/**
 * Checks a new delivery window and describes the change without making it.
 * Rules: the planned arrival has not passed; the window lasts between 30
 * minutes and 12 hours, stays within the day of the route and has not ended.
 */
export function planDeliveryReschedule(
  repo: FleetRepository,
  now: Date,
  input: RescheduleDeliveryInput,
): DeliveryReschedule {
  const delivery = repo.getDelivery(input.deliveryId);
  const route = delivery ? repo.getRoute(delivery.routeId) : undefined;
  const stop = route?.stops.find((candidate) => candidate.seq === delivery?.stopSeq);
  if (!delivery || !route || !stop) throw new DeliveryNotFoundError(input.deliveryId);
  if (Date.parse(stop.arriveAt) <= now.getTime()) {
    throw new DeliveryNotReschedulableError(delivery.id);
  }

  const startMs = input.windowStart.getTime();
  const endMs = input.windowEnd.getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) {
    throw new InvalidWindowError('window_start must be earlier than window_end');
  }
  const minutes = (endMs - startMs) / MINUTE_MS;
  if (minutes < MIN_WINDOW_MINUTES || minutes > MAX_WINDOW_HOURS * 60) {
    throw new InvalidWindowError(
      `the window must last between ${String(MIN_WINDOW_MINUTES)} minutes and ${String(MAX_WINDOW_HOURS)} hours`,
    );
  }
  const dayStartMs = Date.parse(`${route.date}T00:00:00.000Z`);
  if (startMs < dayStartMs || endMs > dayStartMs + DAY_MS) {
    throw new InvalidWindowError(`the window must stay within ${route.date}, the day of the route`);
  }
  if (endMs <= now.getTime()) {
    throw new InvalidWindowError('the window cannot end in the past');
  }

  const windowStart = input.windowStart.toISOString();
  const windowEnd = input.windowEnd.toISOString();
  if (windowStart === delivery.windowStart && windowEnd === delivery.windowEnd) {
    throw new NoChangeError(`delivery ${delivery.id} already has this window`);
  }

  const arrivalMs = Date.parse(stop.arriveAt);
  return {
    deliveryId: delivery.id,
    routeId: route.id,
    stopSeq: delivery.stopSeq,
    plannedArrival: stop.arriveAt,
    windowStart,
    windowEnd,
    previousWindowStart: delivery.windowStart,
    previousWindowEnd: delivery.windowEnd,
    arrivalWithinWindow: startMs <= arrivalMs && arrivalMs <= endMs,
  };
}

/** Checks the rules against the current state and, if they hold, makes the change. */
export function rescheduleDelivery(
  repo: FleetRepository,
  now: Date,
  input: RescheduleDeliveryInput,
): DeliveryReschedule {
  const reschedule = planDeliveryReschedule(repo, now, input);
  repo.rescheduleDelivery(reschedule.deliveryId, reschedule.windowStart, reschedule.windowEnd);
  return reschedule;
}
