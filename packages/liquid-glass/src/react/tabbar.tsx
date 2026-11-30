import { Children, type CSSProperties, type ReactNode } from "react";
import { GlassSegmented, GlassSegmentedItem } from "./segmented";
import type { GlassSegmentedItemProps, GlassSegmentedProps } from "./segmented";

export interface GlassTabBarProps extends Omit<GlassSegmentedProps, "kind" | "floating"> {}

/**
 * The floating tab bar of iOS 26, sized and moving like it: a 58 px capsule of regular glass,
 * tabs of a 28 px icon over a 10 px label, the selected one on a pill that lifts into a magnifying lens under a finger, follows a
 * drag and stretches the bar at its ends.
 *
 * It sizes itself for any number of tabs: each asks for `--lg-tab-width` (104 px) and they all
 * shrink evenly when that is more than the room the bar has, so two tabs make a short bar and
 * five fill a phone's width. Give the bar a `width` to have it fill a space instead.
 */
export function GlassTabBar({
  labelsInGlass = true,
  material = "regular",
  ...props
}: GlassTabBarProps) {
  return (
    <GlassSegmented
      {...props}
      material={material}
      style={{ "--lg-tab-count": Children.count(props.children), ...props.style } as CSSProperties}
      kind="tabs"
      floating
      labelsInGlass={labelsInGlass}
      data-lg-tabbar=""
    />
  );
}

export interface GlassTabProps extends Omit<GlassSegmentedItemProps, "children"> {
  /** The tab's symbol: an `svg` or `img`, drawn at `--lg-tab-icon-size` (28 px) whatever its own size. */
  icon: ReactNode;
  /** The tab's name, shown under the symbol. */
  label: ReactNode;
}

/** One tab: an icon over its label. */
export function GlassTab({ icon, label, ...props }: GlassTabProps) {
  return (
    <GlassSegmentedItem {...props} data-lg-tab="">
      <span data-lg-tab-icon="" aria-hidden="true">
        {icon}
      </span>
      <span data-lg-tab-label="">{label}</span>
    </GlassSegmentedItem>
  );
}
