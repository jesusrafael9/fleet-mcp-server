import { z } from 'zod';
import { DEFAULT_STDIO_SCOPES, parseScopes, type Scope } from './security/scopes.js';

export interface Config {
  seed: number;
  /** Start of the simulated window, at midnight UTC. */
  epoch: Date;
  dbPath: string;
  /** What a stdio client may do. HTTP clients get their scopes from their token instead. */
  scopes: Scope[];
  http: HttpConfig;
}

export interface HttpConfig {
  /** Interface to listen on. Loopback unless told otherwise. */
  host: string;
  port: number;
  /** Requests each API token may make per minute. */
  rateLimitPerMinute: number;
  /** Browser origins allowed to call the server; none by default. */
  allowedOrigins: string[];
}

/** Raised for invalid configuration. The message names the variable, never its value. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const isRealDate = (value: string): boolean => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const blankAsUnset = (value: unknown): unknown => (value === '' ? undefined : value);

const areScopes = (value: string): boolean => {
  try {
    parseScopes(value);
    return true;
  } catch {
    return false;
  }
};

const isOriginList = (value: string): boolean =>
  value.split(',').every((origin) => {
    try {
      return new URL(origin.trim()).origin === origin.trim() && /^https?:/.test(origin.trim());
    } catch {
      return false;
    }
  });

const integer = (min: number, max: number, fallback: number) =>
  z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^\d{1,6}$/)
      .refine((value) => Number(value) >= min && Number(value) <= max)
      .default(String(fallback)),
  );

const schema = z.object({
  FLEET_SEED: z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^\d{1,9}$/)
      .default('42'),
  ),
  FLEET_EPOCH: z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isRealDate)
      .default('2026-01-05'),
  ),
  FLEET_DB_PATH: z.preprocess(blankAsUnset, z.string().min(1).max(1024).default('data/fleet.db')),
  FLEET_SCOPES: z.preprocess(
    blankAsUnset,
    z.string().max(200).refine(areScopes).default(DEFAULT_STDIO_SCOPES.join(' ')),
  ),
  FLEET_HTTP_HOST: z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^[A-Za-z0-9.:_-]{1,255}$/)
      .default('127.0.0.1'),
  ),
  FLEET_HTTP_PORT: integer(0, 65_535, 3400),
  FLEET_RATE_LIMIT_PER_MINUTE: integer(1, 100_000, 120),
  FLEET_HTTP_ALLOWED_ORIGINS: z.preprocess(
    blankAsUnset,
    z.string().max(2000).refine(isOriginList).optional(),
  ),
});

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(`invalid configuration: ${names.join(', ')}`);
  }
  return {
    seed: Number(parsed.data.FLEET_SEED),
    epoch: new Date(`${parsed.data.FLEET_EPOCH}T00:00:00.000Z`),
    dbPath: parsed.data.FLEET_DB_PATH,
    scopes: parseScopes(parsed.data.FLEET_SCOPES),
    http: {
      host: parsed.data.FLEET_HTTP_HOST,
      port: Number(parsed.data.FLEET_HTTP_PORT),
      rateLimitPerMinute: Number(parsed.data.FLEET_RATE_LIMIT_PER_MINUTE),
      allowedOrigins: (parsed.data.FLEET_HTTP_ALLOWED_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin !== ''),
    },
  };
}
