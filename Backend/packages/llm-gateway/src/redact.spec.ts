import { redactingLogger } from "./redact";
import { GEMINI_KEY, OPENAI_KEY, capturingLogger } from "./test-support";

describe("redactingLogger", () => {
  it("che mọi API key xuất hiện trong thông điệp info và warn", () => {
    const inner = capturingLogger();
    const logger = redactingLogger(inner, [GEMINI_KEY, OPENAI_KEY]);
    logger.info(`call with ${GEMINI_KEY} and ${GEMINI_KEY}`);
    logger.warn(`Bearer ${OPENAI_KEY}`);
    expect(inner.lines).toEqual(["info call with [redacted] and [redacted]", "warn Bearer [redacted]"]);
  });

  it("bỏ qua chuỗi bí mật quá ngắn để khỏi che nhầm", () => {
    const inner = capturingLogger();
    redactingLogger(inner, ["ab"]).info("abab");
    expect(inner.lines).toEqual(["info abab"]);
  });
});
