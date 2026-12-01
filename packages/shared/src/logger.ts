export const DENY_FIELDS: ReadonlySet<string> = new Set(["args", "output", "text", "body"]);

type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, unknown>;
const RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface Logger {
  debug(msg: string, fields?: Fields): void;
  info(msg: string, fields?: Fields): void;
  warn(msg: string, fields?: Fields): void;
  error(msg: string, fields?: Fields): void;
  child(traceId: string): Logger;
}

export interface LoggerOptions {
  traceId?: string;
  level?: Level;
  write?: (line: string) => void;
}

function scrub(value: unknown): unknown {
  if (value instanceof Date) return value.toJSON();
  if (value instanceof Error) return { name: value.name };
  if (Array.isArray(value)) return value.map(scrub);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !DENY_FIELDS.has(key))
        .map(([key, v]) => [key, scrub(v)]),
    );
  }
  return value;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const { traceId, level = "info", write = (line) => process.stdout.write(`${line}\n`) } = options;
  const emit = (lvl: Level, msg: string, fields: Fields = {}) => {
    if (RANK[lvl] < RANK[level]) return;
    const entry = {
      ts: new Date().toISOString(),
      level: lvl,
      msg,
      traceId,
      ...(scrub(fields) as Fields),
    };
    write(JSON.stringify(entry));
  };
  return {
    debug: (msg, fields) => emit("debug", msg, fields),
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
    child: (id) => createLogger({ ...options, traceId: id }),
  };
}
