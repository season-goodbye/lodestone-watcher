/** Lodestone の HTML が想定した構造ではない */
export class LodestoneParseError extends Error {
  override readonly name = "LodestoneParseError";
}
