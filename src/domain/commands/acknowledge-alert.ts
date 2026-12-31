import { AlertAlreadyAcknowledgedError, AlertNotFoundError } from '../errors.js';
import { type AlertReport, listTemperatureAlerts } from '../queries/temperature.js';
import type { FleetRepository } from '../repository.js';
import type { AlertAcknowledgement } from '../types.js';

export interface AcknowledgeAlertInput {
  alertId: string;
  /** Free text written by the client; stored as data. */
  note: string;
  /** Who acknowledges: the actor label of the client. */
  by: string;
}

/**
 * Finds the alert as it is known right now and checks that it can be
 * acknowledged. An alert that has not started yet does not exist for anyone.
 */
export function planAlertAcknowledgement(
  repo: FleetRepository,
  now: Date,
  alertId: string,
): AlertReport {
  const alert = listTemperatureAlerts(repo, now, {}).find((candidate) => candidate.id === alertId);
  if (!alert) throw new AlertNotFoundError(alertId);
  if (alert.acknowledged) throw new AlertAlreadyAcknowledgedError(alert.id);
  return alert;
}

/** Checks the rules against the current state and, if they hold, records the acknowledgement. */
export function acknowledgeAlert(
  repo: FleetRepository,
  now: Date,
  input: AcknowledgeAlertInput,
): { alert: AlertReport; acknowledgement: AlertAcknowledgement } {
  const alert = planAlertAcknowledgement(repo, now, input.alertId);
  const acknowledgement = { at: now.toISOString(), by: input.by, note: input.note };
  repo.acknowledgeAlert(alert.id, acknowledgement);
  return { alert, acknowledgement };
}
