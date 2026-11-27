// Saved world views in app/fixtures, loaded on demand with `?fixture=<name>` (for example `real-large8-r9`). Each is
// its own lazy chunk, so none of them weighs on a normal page load.

import { normalizeWorld } from "./normalize";
import type { WorldView } from "./types";

const FILES = import.meta.glob<unknown>("../../fixtures/*.json", { import: "default" });
const NAME = /^[a-z0-9-]{1,48}$/;

export function isFixtureName(name: string | null): name is string {
  return !!name && name !== "1" && NAME.test(name);
}

export async function loadFixture(name: string): Promise<WorldView> {
  const load = FILES[`../../fixtures/${name}.json`];
  if (!load) throw new Error(`There is no saved fixture called “${name}”.`);
  return normalizeWorld(await load());
}
