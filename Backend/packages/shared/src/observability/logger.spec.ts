import { createLogger, NestLoggerAdapter } from "./logger";

const TOKEN = "EAAGm0PX4ZCpsBAtoken1234567890";

function capture(secrets: readonly string[] = []) {
  const lines: string[] = [];
  const logger = createLogger({
    service: "test-service",
    level: "debug",
    destination: { write: (line) => void lines.push(line) },
    secrets,
  });
  return { lines, logger, last: () => JSON.parse(lines.at(-1) ?? "{}") as Record<string, unknown> };
}

describe("createLogger", () => {
  it("writes one json object per line with service, level name and iso time", () => {
    const { logger, last, lines } = capture();
    logger.info({ account: "act_1" }, "pulled");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.endsWith("\n")).toBe(true);
    expect(last()).toMatchObject({ service: "test-service", level: "info", account: "act_1", msg: "pulled" });
    expect(String(last()["time"])).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("never writes a token passed as a field, header, message or error", () => {
    const { logger, lines } = capture();
    logger.info({ access_token: TOKEN }, "field");
    logger.info({ req: { headers: { authorization: `Bearer ${TOKEN}`, cookie: `sid=${TOKEN}` } } }, "headers");
    logger.info(`token is access_token=${TOKEN}`);
    logger.error({ err: new Error(`401 for Bearer ${TOKEN}`) }, "failed");
    logger.warn({ url: `https://graph.example/v1/me?access_token=${TOKEN}` }, "url");
    expect(lines.length).toBe(5);
    for (const line of lines) expect(line).not.toContain(TOKEN);
  });

  it("masks a configured secret even in free text", () => {
    const { logger, lines } = capture(["plain-secret-value-1"]);
    logger.info("connecting with plain-secret-value-1");
    expect(lines[0]).not.toContain("plain-secret-value-1");
  });

  it("scrubs a line that is not json", () => {
    const lines: string[] = [];
    const logger = createLogger({ service: "s", destination: { write: (line) => void lines.push(line) } });
    expect(logger.level).toBe("info");
    logger.info(`x ${TOKEN}`);
    expect(lines.join("")).not.toContain(TOKEN);
  });

  it("filters below the configured level", () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: "s",
      level: "warn",
      destination: { write: (line) => void lines.push(line) },
    });
    logger.info("quiet");
    logger.warn("loud");
    expect(lines).toHaveLength(1);
  });
});

describe("NestLoggerAdapter", () => {
  it("maps nest calls to levels and keeps the context", () => {
    const { logger, last } = capture();
    const adapter = new NestLoggerAdapter(logger);
    adapter.log("started", "Bootstrap");
    expect(last()).toMatchObject({ level: "info", msg: "started", context: "Bootstrap" });
    adapter.error("boom", "stack-line", "PostgresPool");
    expect(last()).toMatchObject({ level: "error", msg: "boom", context: "PostgresPool", stack: "stack-line" });
    adapter.warn("careful");
    expect(last()).toMatchObject({ level: "warn", msg: "careful" });
    adapter.debug("d");
    expect(last()).toMatchObject({ level: "debug" });
  });

  it("redacts tokens sent through the nest logger", () => {
    const { logger, lines } = capture();
    new NestLoggerAdapter(logger).error(`Bearer ${TOKEN}`, undefined, "Ctx");
    expect(lines.join("")).not.toContain(TOKEN);
  });
});
