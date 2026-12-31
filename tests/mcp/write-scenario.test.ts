import { describe, expect, it } from 'vitest';
import { generateFleet } from '../../src/simulator/generate.js';
import { seededApp } from '../helpers/app.js';
import { findReassignment, must } from '../helpers/finders.js';
import { connectTestClient } from '../helpers/mcp-client.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

interface Alert {
  id: string;
  truck_id: string;
  severity: string;
  ongoing: boolean;
  acknowledged: boolean;
}

interface ListedRoute {
  id: string;
  status: string;
  requires_refrigeration: boolean;
  truck_id: string | null;
  driver_id: string | null;
}

interface ListedTruck {
  id: string;
  refrigerated: boolean;
  status: string;
}

/**
 * The scenario of the spec, on the production wiring (SQLite, simulated
 * clock, scopes, confirmation, audit): detect an alert, investigate, propose
 * a reassignment, confirm it. The test plays the agent and only uses what the
 * tools return, as a model would.
 */
describe('scenario: a cold-chain alert ends in a confirmed reassignment', () => {
  const { alert: target, route: nextRoute } = findReassignment(world);
  // Ten minutes into the excursion: the dispatcher's agent catches it while it happens.
  const now = new Date(Date.parse(target.startedAt) + 10 * 60_000);

  it('detects the alert, investigates, proposes the reassignment and confirms it', async () => {
    const seeded = seededApp(world, now);
    const fleet = await connectTestClient(
      seeded.contextFor(['fleet:read', 'fleet:write', 'alerts:ack'], 'token:tok_dispatch'),
    );

    // 1. Detect: an open, ongoing, critical alert.
    const alerts = (await fleet.call('list_temperature_alerts', { open_only: true })).data
      ?.alerts as Alert[];
    const alert = must(
      alerts.find((a) => a.ongoing),
      'an ongoing alert',
    );
    expect(alert).toMatchObject({ id: target.id, truck_id: target.truckId, acknowledged: false });

    // 2. Investigate: the truck is out of range right now, and its history confirms it.
    const status = (await fleet.call('get_truck_status', { truck_id: alert.truck_id })).data;
    expect(status).toMatchObject({ last_temperature: { in_range: false } });
    const history = (
      await fleet.call('get_temperature_history', {
        truck_id: alert.truck_id,
        from: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
        to: now.toISOString(),
      })
    ).data as { points: { max_c: number; min_c: number }[] };
    const latest = must(history.points.at(-1), 'a latest reading');
    expect(latest.max_c > 8 || latest.min_c < 2).toBe(true);

    // 3. What is at risk: the next refrigerated route planned for that truck.
    const nextDay = nextRoute.date;
    const routes = (await fleet.call('list_routes', { date: nextDay })).data
      ?.routes as ListedRoute[];
    const atRisk = must(
      routes.find((r) => r.truck_id === alert.truck_id && r.status === 'planned'),
      'a planned route of the truck',
    );
    expect(atRisk).toMatchObject({ id: nextRoute.id, requires_refrigeration: true });

    // 4. Who can take it: a refrigerated truck that is not in the workshop and is free that day.
    const reefers = (await fleet.call('list_trucks', { refrigerated: true })).data
      ?.trucks as ListedTruck[];
    const busy = new Set(routes.map((r) => r.truck_id));
    const candidate = must(
      reefers.find((t) => t.status !== 'maintenance' && !busy.has(t.id)),
      'a free refrigerated truck',
    );
    const args = {
      route_id: atRisk.id,
      truck_id: candidate.id,
      driver_id: must(atRisk.driver_id, 'the driver of the route'),
    };

    // 5. Propose: nothing changes yet; the summary is what a human would approve.
    const proposal = await fleet.call('assign_route', args);
    expect(proposal.data).toMatchObject({
      status: 'confirmation_required',
      summary: `Will assign route ${atRisk.id} (${nextDay}, requires refrigeration) to truck ${candidate.id} and driver ${args.driver_id}. It replaces truck ${alert.truck_id} and driver ${args.driver_id}.`,
      truck_id: { from: alert.truck_id, to: candidate.id },
      expires_in_seconds: 300,
    });
    const unchanged = (await fleet.call('list_routes', { date: nextDay })).data
      ?.routes as ListedRoute[];
    expect(unchanged.find((r) => r.id === atRisk.id)?.truck_id).toBe(alert.truck_id);

    // 6. Confirm: the same arguments plus the token.
    const confirmed = { ...args, confirmation_token: proposal.data?.confirmation_token };
    const executed = await fleet.call('assign_route', confirmed);
    expect(executed.data).toMatchObject({ status: 'executed', truck_id: { to: candidate.id } });

    // A retry of the confirmation (a model may repeat a call) changes nothing more.
    expect((await fleet.call('assign_route', confirmed)).data).toEqual(executed.data);

    // 7. Verify through the read tools, then acknowledge the alert, also in two steps.
    const after = (await fleet.call('list_routes', { date: nextDay })).data
      ?.routes as ListedRoute[];
    expect(after.find((r) => r.id === atRisk.id)).toMatchObject({
      truck_id: candidate.id,
      driver_id: args.driver_id,
      status: 'planned',
    });
    expect(after.filter((r) => r.id !== atRisk.id)).toEqual(
      routes.filter((r) => r.id !== atRisk.id),
    );

    const ackArgs = { alert_id: alert.id, note: `Route ${atRisk.id} moved to ${candidate.id}.` };
    const ackProposal = await fleet.call('acknowledge_alert', ackArgs);
    const ack = await fleet.call('acknowledge_alert', {
      ...ackArgs,
      confirmation_token: ackProposal.data?.confirmation_token,
    });
    expect(ack.data).toMatchObject({ status: 'executed', acknowledged_by: 'token:tok_dispatch' });
    const stillOpen = (await fleet.call('list_temperature_alerts', { open_only: true })).data
      ?.alerts as Alert[];
    expect(stillOpen.some((a) => a.id === alert.id)).toBe(false);

    // 8. The whole session is on record, in order, under the client's name.
    const trail = seeded.contextFor().audit.tail(100);
    expect(trail.every((entry) => entry.actor === 'token:tok_dispatch')).toBe(true);
    expect(trail.map((entry) => `${entry.tool}:${entry.outcome}`)).toEqual([
      'list_temperature_alerts:ok',
      'get_truck_status:ok',
      'get_temperature_history:ok',
      'list_routes:ok',
      'list_trucks:ok',
      'assign_route:confirmation_required',
      'list_routes:ok',
      'assign_route:ok',
      'assign_route:ok',
      'list_routes:ok',
      'acknowledge_alert:confirmation_required',
      'acknowledge_alert:ok',
      'list_temperature_alerts:ok',
    ]);
  });

  it('stops at the proposal for a client that may read and propose nothing', async () => {
    const seeded = seededApp(world, now);
    const fleet = await connectTestClient(seeded.contextFor(['fleet:read']));
    const outcome = await fleet.call('assign_route', {
      route_id: nextRoute.id,
      truck_id: 'T-01',
      driver_id: 'D-01',
    });
    expect(outcome.isError).toBe(true);
    expect(seeded.contextFor().repo.getRoute(nextRoute.id)?.truckId).toBe(target.truckId);
  });
});
