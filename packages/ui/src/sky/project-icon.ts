/**
 * A project's icon (ADR 0171, addendum 2026-12-03): an agent's tile with the project's initials standing where the
 * agent would. The tile is the avatar's own pixel sky (`avatarSkyCell`, its two soft tones of the colour, per theme);
 * the letters are in the agent body's tones (`bodyTones`, Bayer-dithered by `toneAt`: lighter at the top, deeper at the
 * bottom), so a project and an agent of one colour are drawn in the same tones. A 10×10 grid, the letters in a 3×5
 * pixel font; a name with no letter the font draws gets a mirrored pattern of its own instead.
 */
import { bodyTones, toneAt } from "../agent/engine.js";
import { avatarSkyCell, avatarSkyTones } from "./avatar";

/** Cells per side: 2 screen pixels each at 20px, 4 at 40. */
export const PROJECT_ICON_CELLS = 10;

/** A 3×5 font: A–Z and 0–9, `#` a pixel. Accented letters draw as their base letter. */
export const PIXEL_FONT: Record<string, readonly [string, string, string, string, string]> = {
  A: [".#.", "#.#", "###", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  C: [".##", "#..", "#..", "#..", ".##"],
  D: ["##.", "#.#", "#.#", "#.#", "##."],
  E: ["###", "#..", "##.", "#..", "###"],
  F: ["###", "#..", "##.", "#..", "#.."],
  G: [".##", "#..", "#.#", "#.#", ".##"],
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  I: ["###", ".#.", ".#.", ".#.", "###"],
  J: ["..#", "..#", "..#", "#.#", ".#."],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
  M: ["#.#", "###", "###", "#.#", "#.#"],
  N: ["##.", "#.#", "#.#", "#.#", "#.#"],
  O: [".#.", "#.#", "#.#", "#.#", ".#."],
  P: ["##.", "#.#", "##.", "#..", "#.."],
  Q: [".#.", "#.#", "#.#", "##.", ".##"],
  R: ["##.", "#.#", "##.", "#.#", "#.#"],
  S: [".##", "#..", ".#.", "..#", "##."],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  U: ["#.#", "#.#", "#.#", "#.#", "###"],
  V: ["#.#", "#.#", "#.#", "#.#", ".#."],
  W: ["#.#", "#.#", "###", "###", "#.#"],
  X: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
  Z: ["###", "..#", ".#.", "#..", "###"],
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["##.", "..#", ".#.", "#..", "###"],
  "3": ["##.", "..#", ".#.", "..#", "##."],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "##.", "..#", "##."],
  "6": [".##", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", ".#.", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "##."],
};

/** Letters the font has no glyph for of their own. */
const FOLD: Record<string, string> = { Ø: "O", Æ: "A", Œ: "O", ß: "S", Ð: "D", Þ: "P", Ł: "L", Đ: "D" };

/** A character as the font draws it ("ç" → "C", "Ø" → "O"), or null. */
export function glyphOf(ch: string): string | null {
  const up = ch.toUpperCase();
  const base = (FOLD[up] ?? up).normalize("NFD").replace(/\p{M}+/gu, "");
  const first = base[0];
  return first && first in PIXEL_FONT ? first : null;
}

/** "Obra Sul" → "OS", "Site" → "SI", "Ação 2" → "A2": the icon's letters (one or two), uppercase. */
export function projectLetters(name: string): string {
  const words = name
    .split(/[\s\-_.·/]+/)
    .filter(Boolean)
    .map((w) => Array.from(w));
  const picked = words.length > 1 ? [words[0]?.[0], words[1]?.[0]] : [words[0]?.[0], words[0]?.[1]];
  return picked
    .filter((c): c is string => !!c)
    .join("")
    .toUpperCase();
}

/**
 * A cell's kind: `s0`/`s1` the sky's top and bottom tones, `i0`..`i2` the letters' deep, middle and light tones (the
 * body's, picked per theme in CSS: `.ac-projicon`).
 */
export type IconCell = "s0" | "s1" | "i0" | "i1" | "i2";

/** One run of a kind of cell in a row. */
export interface IconRun {
  x: number;
  y: number;
  w: number;
  k: IconCell;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** The letters' cells (`[x, y]`) on the grid: centred, one cell apart; a mirrored 3×5 pattern without any. */
export function inkCells(name: string): [number, number][] {
  const glyphs = Array.from(projectLetters(name))
    .map(glyphOf)
    .filter((g): g is string => !!g);
  const cells: [number, number][] = [];
  const y0 = Math.floor((PROJECT_ICON_CELLS - 5) / 2);
  if (glyphs.length === 0) {
    // No letter to draw (an emoji, a script the font hasn't): a pattern of the name's own, mirrored like a face.
    const h = hash(name || "?");
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 2; x++)
        if ((h >> (y * 2 + x)) & 1 || (x === 1 && y === 2)) {
          cells.push([3 + x, y0 + y]);
          if (x === 0) cells.push([5, y0 + y]);
        }
    return cells;
  }
  const width = glyphs.length * 3 + (glyphs.length - 1);
  // Two letters (7 cells) leave 3, one letter 7: the odd cell on the right, where the light falls away.
  const x0 = Math.floor((PROJECT_ICON_CELLS - width) / 2);
  glyphs.forEach((g, i) => {
    const rows = PIXEL_FONT[g] ?? [];
    rows.forEach((row, y) => {
      for (let x = 0; x < 3; x++) if (row[x] === "#") cells.push([x0 + i * 4 + x, y0 + y]);
    });
  });
  return cells;
}

/** The grid as runs per row: the sky, and the letters in the body's dithered tones. */
export function projectIconRuns(name: string): IconRun[] {
  const n = PROJECT_ICON_CELLS;
  const ink = new Set(inkCells(name).map(([x, y]) => y * n + x));
  const kind = (x: number, y: number): IconCell => {
    if (!ink.has(y * n + x)) return avatarSkyCell(x, y, n) ? "s1" : "s0";
    const t = toneAt(x, y, n);
    return t >= 3 ? "i2" : t >= 2 ? "i1" : "i0";
  };
  const runs: IconRun[] = [];
  for (let y = 0; y < n; y++) {
    let start = 0;
    let k = kind(0, y);
    for (let x = 1; x <= n; x++) {
      const next = x < n ? kind(x, y) : null;
      if (next !== k) {
        runs.push({ x: start, y, w: x - start, k });
        start = x;
        if (next) k = next;
      }
    }
  }
  return runs;
}

/**
 * Each kind of cell's colour in a theme: the sky's two soft tones, and the letters in the body's tones (on a light sky
 * its bottom and deep tones; on a dark one its middle to light tones). The web sets them as CSS variables
 * (`projectIconVars`), the phone paints them.
 */
export function projectIconTones(color: string | null | undefined, dark: boolean): Record<IconCell, string> {
  const tones = bodyTones(color ?? undefined);
  const tone = (i: number) => tones[i] ?? tones[0] ?? "#888888";
  const [s0, s1] = avatarSkyTones(color ?? undefined, dark);
  return dark ? { s0, s1, i0: tone(3), i1: tone(3), i2: tone(4) } : { s0, s1, i0: tone(0), i1: tone(1), i2: tone(1) };
}
