import { type CSSProperties, useMemo } from "react";
import { cx } from "../cx";
import { PROJECT_ICON_CELLS, projectIconRuns, projectIconTones, projectLetters } from "../sky/project-icon";

export { projectLetters };

/** The tones a colour's icon is drawn in, both themes', as the CSS variables `.ac-projicon` picks from. */
export function projectIconVars(color: string | undefined): CSSProperties {
  // The letters on a light sky: the body's bottom and deep tones; on a dark one, its middle to light tones (shared with
  // the phone's icon: `projectIconTones`).
  const light = projectIconTones(color, false);
  const dark = projectIconTones(color, true);
  return {
    "--pi-s0-light": light.s0,
    "--pi-s1-light": light.s1,
    "--pi-s0-dark": dark.s0,
    "--pi-s1-dark": dark.s1,
    "--pi-i0-light": light.i0,
    "--pi-i1-light": light.i1,
    "--pi-i2-light": light.i2,
    "--pi-i0-dark": dark.i0,
    "--pi-i1-dark": dark.i1,
    "--pi-i2-dark": dark.i2,
  } as CSSProperties;
}

/**
 * A project's icon (ADR 0171, addendum 2026-12-03): an agent's tile (a rounded square, radius 30% of the side, the
 * inset hairline and the faint top highlight of a framed `Avatar`, in its pixel sky) with the project's initials in
 * pixels where the agent would stand, in the agent body's tones of the project's colour (`../sky/project-icon`). Crisp
 * SVG cells, so it is sharp at any size and in a page's markup as is; the theme picks its tones in CSS. `size` in px;
 * without it, 20 or what the place's CSS says. Decorative: its name is beside it, or its button says it.
 */
export function ProjectIcon({
  name,
  color,
  size,
  className,
  style,
}: {
  name: string;
  color?: string | null;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const runs = useMemo(() => projectIconRuns(name), [name]);
  const vars = useMemo(() => projectIconVars(color ?? undefined), [color]);
  const n = PROJECT_ICON_CELLS;
  return (
    <span
      className={cx("ac-projicon", className)}
      data-letters={projectLetters(name)}
      aria-hidden="true"
      style={{ ...vars, ...(size ? { width: size, height: size } : null), ...style }}
    >
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${n} ${n}`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        focusable="false"
      >
        {runs.map((r) => (
          <rect key={`${r.x}.${r.y}`} x={r.x} y={r.y} width={r.w} height={1} className={`ac-projicon__${r.k}`} />
        ))}
      </svg>
    </span>
  );
}
