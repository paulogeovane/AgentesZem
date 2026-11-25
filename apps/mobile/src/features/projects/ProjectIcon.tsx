import {
  PROJECT_ICON_CELLS,
  projectIconRuns,
  projectIconTones,
  projectLetters,
} from "@agenteschat/ui/sky/project-icon";
import { Canvas, Rect } from "@shopify/react-native-skia";
import { memo, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "@/ui/theme";

/**
 * A project's icon (ADR 0171, addendum 2026-12-03), as the web draws it and on the agents' own canvas (`AgentAvatar`:
 * Skia): an agent's tile (radius 30% of the side, the framed avatar's hairline) in its pixel sky of the project's
 * colour, its initials in the 3×5 pixel font where the agent would stand, in the agent body's tones
 * (`@agenteschat/ui/sky/project-icon`, the same grid and tones as the web's). Whole cells: crisp at 20, 30 and 40.
 * Decorative: its name is beside it, or its button says it.
 */
function ProjectIconView({ name, color, size = 30 }: { name: string; color?: string | null; size?: number }) {
  const { scheme, colors: c } = useTheme();
  const dark = scheme === "dark";
  const runs = useMemo(() => projectIconRuns(name), [name]);
  const tones = useMemo(() => projectIconTones(color, dark), [color, dark]);
  const cell = size / PROJECT_ICON_CELLS;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`project-icon-${projectLetters(name)}`}
      style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3, borderColor: c.line }]}
    >
      <Canvas style={{ width: size, height: size }}>
        {runs.map((r) => (
          <Rect
            key={`${r.x}.${r.y}`}
            x={r.x * cell}
            y={r.y * cell}
            // A hair over, so neighbouring runs never leave a seam between them.
            width={r.w * cell + 0.5}
            height={cell + 0.5}
            color={tones[r.k]}
          />
        ))}
      </Canvas>
    </View>
  );
}

export const ProjectIcon = memo(ProjectIconView);

const styles = StyleSheet.create({
  tile: { overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
});
