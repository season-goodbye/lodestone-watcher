import { describe, expect, it } from "vitest";
import { JsonLogger } from "../../src/infrastructure/logger.js";

function setup(level: "debug" | "info" | "warn" | "error") {
  const lines: string[] = [];
  const logger = new JsonLogger(level, (line) => lines.push(line));
  const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines, parsed };
}

describe("JsonLogger", () => {
  it("1行1JSONで severity と message を出力する", () => {
    const { logger, lines, parsed } = setup("debug");

    logger.info("hello", { memberCount: 3 });

    expect(lines[0]?.endsWith("\n")).toBe(true);
    expect(parsed()[0]).toEqual({ severity: "INFO", message: "hello", memberCount: 3 });
  });

  it("warn は Cloud Logging の WARNING にする", () => {
    const { logger, parsed } = setup("debug");
    logger.warn("careful");
    expect(parsed()[0]?.severity).toBe("WARNING");
  });

  it("設定したレベル未満は出力しない", () => {
    const { logger, parsed } = setup("warn");

    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");

    expect(parsed().map((entry) => entry.message)).toEqual(["w", "e"]);
  });

  it("Error を name / message / stack に展開する", () => {
    const { logger, parsed } = setup("debug");

    logger.error("failed", { error: new TypeError("boom", { cause: new Error("root") }) });

    expect(parsed()[0]?.error).toMatchObject({
      name: "TypeError",
      message: "boom",
      stack: expect.stringContaining("boom"),
      cause: { name: "Error", message: "root" },
    });
  });

  it("フィールドで severity / message を上書きできない", () => {
    const { logger, parsed } = setup("debug");
    logger.info("real", { severity: "ERROR", message: "fake" });
    expect(parsed()[0]).toMatchObject({ severity: "INFO", message: "real" });
  });
});
