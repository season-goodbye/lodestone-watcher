import { readFileSync } from "node:fs";

export const BASE_URL = "https://jp.finalfantasyxiv.com";

export function readLodestoneFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/lodestone/${name}`, import.meta.url), "utf8");
}
