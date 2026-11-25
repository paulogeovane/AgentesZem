import { describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { ProjectIcon, projectLetters } from "../src";
import { bodyTones } from "../src/agent/engine.js";
import { avatarSkyTones } from "../src/sky/avatar";
import { glyphOf, inkCells, PIXEL_FONT, PROJECT_ICON_CELLS, projectIconRuns } from "../src/sky/project-icon";

describe("project icon glyphs", () => {
  test("every glyph is 3×5 and draws something", () => {
    for (const [ch, rows] of Object.entries(PIXEL_FONT)) {
      expect(rows.length).toBe(5);
      for (const row of rows) expect(row).toMatch(/^[#.]{3}$/);
      expect(rows.join("").includes("#")).toBe(true);
      // No two glyphs alike, or two letters would read the same.
      for (const [other, them] of Object.entries(PIXEL_FONT))
        if (other !== ch) expect(them.join("")).not.toBe(rows.join(""));
    }
    expect(Object.keys(PIXEL_FONT)).toHaveLength(36);
  });

  test("letters: two words' first letters, else a word's first two; accents fold to their letter", () => {
    expect(projectLetters("Obra Sul")).toBe("OS");
    expect(projectLetters("Site")).toBe("SI");
    expect(projectLetters("x")).toBe("X");
    expect(projectLetters("ação-2")).toBe("A2");
    expect(glyphOf("ç")).toBe("C");
    expect(glyphOf("É")).toBe("E");
    expect(glyphOf("ø")).toBe("O");
    expect(glyphOf("漢")).toBeNull();
  });

  test("the letters sit on the grid, centred, the glyph's own pixels", () => {
    const n = PROJECT_ICON_CELLS;
    const cells = inkCells("Obra Sul");
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    // 7 cells wide and 5 tall on 10: 1 on the left, 2 on the right; 2 above, 3 under.
    expect([Math.min(...xs), n - 1 - Math.max(...xs)]).toEqual([1, 2]);
    expect([Math.min(...ys), n - 1 - Math.max(...ys)]).toEqual([2, 3]);
    // O's top row ".#." at the left letter, S's ".##" at the right one (4 cells on).
    const row = cells.filter(([, y]) => y === 2).map(([x]) => x - 1);
    expect(row).toEqual([1, 5, 6]);
    expect(inkCells("X")).toHaveLength(PIXEL_FONT.X?.join("").replaceAll(".", "").length ?? 0);
    // No letter at all still draws a mark of its own, mirrored.
    const pattern = inkCells("🚀");
    expect(pattern.length).toBeGreaterThan(0);
    for (const [x, y] of pattern) expect(pattern.some(([x2, y2]) => y2 === y && x2 === 8 - x)).toBe(true);
  });

  test("runs cover every row: the sky's two tones around the letters in the body's", () => {
    const n = PROJECT_ICON_CELLS;
    const runs = projectIconRuns("Obra Sul");
    for (let y = 0; y < n; y++) expect(runs.filter((r) => r.y === y).reduce((s, r) => s + r.w, 0)).toBe(n);
    const inked = runs.filter((r) => r.k.startsWith("i")).reduce((s, r) => s + r.w, 0);
    expect(inked).toBe(inkCells("Obra Sul").length);
    expect(runs.some((r) => r.k === "s0")).toBe(true);
    expect(runs.some((r) => r.k === "s1")).toBe(true);
    // Neighbouring runs differ: a row is as few rects as it can be.
    for (let i = 1; i < runs.length; i++)
      if (runs[i]?.y === runs[i - 1]?.y) expect(runs[i]?.k).not.toBe(runs[i - 1]?.k);
  });

  test("the component: crisp SVG cells, the colour's tones for both themes, a custom colour too", () => {
    const { container } = render(<ProjectIcon name="Obra Sul" color="#e0115f" size={40} />);
    const el = container.querySelector(".ac-projicon") as HTMLElement;
    expect(el.dataset.letters).toBe("OS");
    expect(el.getAttribute("aria-hidden")).toBe("true");
    expect(el.style.width).toBe("40px");
    expect(el.querySelector("svg")?.getAttribute("shape-rendering")).toBe("crispEdges");
    const tones = bodyTones("#e0115f");
    const [skyTop] = avatarSkyTones("#e0115f", false);
    const [, darkBottom] = avatarSkyTones("#e0115f", true);
    expect(el.style.getPropertyValue("--pi-i0-light")).toBe(tones[0] as string);
    expect(el.style.getPropertyValue("--pi-i2-dark")).toBe(tones[4] as string);
    expect(el.style.getPropertyValue("--pi-s0-light")).toBe(skyTop);
    expect(el.style.getPropertyValue("--pi-s1-dark")).toBe(darkBottom);
    const kinds = new Set(Array.from(el.querySelectorAll("rect")).map((r) => r.getAttribute("class")));
    expect([...kinds].every((k) => /^ac-projicon__[si][012]$/.test(k ?? ""))).toBe(true);
  });
});
