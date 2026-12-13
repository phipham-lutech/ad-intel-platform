import { pino, type Logger as PinoLogger } from "pino";

import { redactValue, scrubString } from "./redact";

export type Logger = PinoLogger;

export interface LogSink {
  write(line: string): void;
}

export interface LoggerOptions {
  service: string;
  level?: string;
  destination?: LogSink;
  secrets?: readonly string[];
}

const DEFAULT_LEVEL = "info";

// Last line of defense: every serialized log line goes through here, whatever the caller put in it.
function redactingSink(inner: LogSink, secrets: readonly string[]): LogSink {
  return {
    write(line) {
      const body = line.endsWith("\n") ? line.slice(0, -1) : line;
      try {
        inner.write(`${JSON.stringify(redactValue(JSON.parse(body), secrets))}\n`);
      } catch {
        inner.write(`${scrubString(body, secrets)}\n`);
      }
    },
  };
}

export function createLogger(options: LoggerOptions): Logger {
  const sink = redactingSink(
    options.destination ?? { write: (line) => process.stdout.write(line) },
    options.secrets ?? [],
  );
  return pino(
    {
      level: options.level ?? process.env["LOG_LEVEL"] ?? DEFAULT_LEVEL,
      base: { service: options.service },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    sink,
  );
}

function describe(message: unknown): string {
  if (typeof message === "string") return message;
  if (message instanceof Error) return message.message;
  return JSON.stringify(message);
}

export class NestLoggerAdapter {
  constructor(private readonly logger: Logger) {}

  log(message: unknown, ...params: unknown[]): void {
    this.logger.info(this.fields(params), describe(message));
  }

  error(message: unknown, ...params: unknown[]): void {
    const [stack, context] = params.length >= 2 ? params : [undefined, params[0]];
    const fields: Record<string, unknown> = this.fields([context]);
    if (typeof stack === "string") fields["stack"] = stack;
    this.logger.error(fields, describe(message));
  }

  warn(message: unknown, ...params: unknown[]): void {
    this.logger.warn(this.fields(params), describe(message));
  }

  debug(message: unknown, ...params: unknown[]): void {
    this.logger.debug(this.fields(params), describe(message));
  }

  verbose(message: unknown, ...params: unknown[]): void {
    this.logger.trace(this.fields(params), describe(message));
  }

  fatal(message: unknown, ...params: unknown[]): void {
    this.logger.fatal(this.fields(params), describe(message));
  }

  private fields(params: readonly unknown[]): Record<string, unknown> {
    const context = params.at(-1);
    return typeof context === "string" ? { context } : {};
  }
}
