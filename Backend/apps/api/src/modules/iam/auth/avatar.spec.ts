import { readdirSync } from "node:fs";
import { join } from "node:path";

import { AVATAR_IDS } from "./avatar";

const ASSETS = join(__dirname, "../../../../../../../Frontend/src/assets/avatars");

describe("AVATAR_IDS", () => {
  it("matches the picture files shipped by the Frontend", () => {
    const files = readdirSync(ASSETS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((theme) =>
        readdirSync(join(ASSETS, theme.name)).map((file) => `${theme.name}-${file.replace(/\.svg$/, "")}`),
      );
    expect([...AVATAR_IDS].sort()).toEqual(files.sort());
  });
});
