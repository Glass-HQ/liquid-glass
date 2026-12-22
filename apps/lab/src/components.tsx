/** Every component, in the states worth comparing. */

import {
  GlassButton,
  GlassContextMenu,
  GlassContextMenuTrigger,
  GlassGroup,
  GlassMenu,
  GlassMenuHeading,
  GlassMenuItem,
  GlassMenuPopup,
  GlassMenuSeparator,
  GlassMenuSubmenu,
  GlassMenuSubmenuPopup,
  GlassMenuSubmenuTrigger,
  GlassMenuTrigger,
  GlassPad,
  GlassProgressiveBlur,
  GlassSegmented,
  GlassSegmentedItem,
  GlassSlider,
  GlassSurface,
  GlassSwitch,
  GlassTab,
  GlassTabBar,
  GlassToolbar,
  GlassToolbarButton,
  GlassToolbarSeparator,
  GlassToolbarSpacer,
} from "@glass-hq/liquid-glass/react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "./icon";
import type { IconName } from "./icon";

type Component = (look: { tint?: string | undefined }) => ReactNode;

const Buttons: Component = ({ tint }) => (
  <div className="row">
    <GlassButton tint={tint}>Continue</GlassButton>
    <GlassButton tint={tint} className="round" aria-label="Add">
      <Icon name="plus" />
    </GlassButton>
    <GlassButton tint={tint} disabled>
      Disabled
    </GlassButton>
  </div>
);

const Group: Component = ({ tint }) => (
  <GlassGroup spacing={14} tint={tint} className="row">
    {(["heart", "star", "share"] as const).map((name) => (
      <GlassButton key={name} className="round" aria-label={name}>
        <Icon name={name} />
      </GlassButton>
    ))}
  </GlassGroup>
);

const Tool = ({ name }: { name: IconName }) => (
  <GlassToolbarButton aria-label={name}>
    <Icon name={name} />
  </GlassToolbarButton>
);

const Toolbar: Component = ({ tint }) => (
  <GlassToolbar aria-label="Toolbar" tint={tint}>
    <Tool name="heart" />
    <Tool name="star" />
    <GlassToolbarSeparator />
    <Tool name="share" />
    <GlassToolbarSpacer />
    <GlassMenu>
      <GlassMenuTrigger render={<GlassToolbarButton />} aria-label="More">
        <Icon name="dots" />
      </GlassMenuTrigger>
      <GlassMenuPopup aria-label="More">
        <Rows />
      </GlassMenuPopup>
    </GlassMenu>
  </GlassToolbar>
);

const TabBar: Component = ({ tint }) => (
  <GlassGroup spacing={6} tint={tint} className="tabs">
    <GlassTabBar defaultValue="heart" aria-label="Tabs">
      <GlassTab value="heart" label="Loved" icon={<Icon name="heart" />} />
      <GlassTab value="star" label="Starred" icon={<Icon name="star" />} />
      <GlassTab value="copy" label="Copies" icon={<Icon name="copy" />} />
    </GlassTabBar>
    <GlassButton className="round search" aria-label="Search">
      <Icon name="search" />
    </GlassButton>
  </GlassGroup>
);

const Segments: Component = () => (
  <GlassSegmented glass defaultValue="Week" aria-label="Period">
    {["Day", "Week", "Month", "Year"].map((name) => (
      <GlassSegmentedItem key={name} value={name}>
        {name}
      </GlassSegmentedItem>
    ))}
  </GlassSegmented>
);

const Switches: Component = ({ tint }) => (
  <div className="row">
    <GlassSwitch aria-label="On" defaultChecked tint={tint} />
    <GlassSwitch aria-label="Off" tint={tint} />
    <GlassSwitch aria-label="Disabled" disabled />
  </div>
);

const Sliders: Component = ({ tint }) => (
  <div className="sliders">
    <GlassSlider defaultValue={40} tint={tint} aria-label="Any value" />
    <GlassSlider defaultValue={2} max={5} ticks tint={tint} aria-label="In steps" />
  </div>
);

const Pad: Component = () => {
  const [at, setAt] = useState({ x: 0.3, y: 0.4 });
  return <GlassPad className="pad" value={at} onValueChange={setAt} aria-label="Colour" />;
};

const Rows = () => (
  <>
    <GlassMenuItem icon={<Icon name="share" />}>Share</GlassMenuItem>
    <GlassMenuItem icon={<Icon name="star" />} detail="Shows it first">
      Favourite
    </GlassMenuItem>
    <GlassMenuSubmenu>
      <GlassMenuSubmenuTrigger icon={<Icon name="plus" />}>Add to</GlassMenuSubmenuTrigger>
      <GlassMenuSubmenuPopup>
        {["Library", "Reading List", "New Album"].map((name, index) => (
          <GlassMenuItem key={name} checked={index === 0}>
            {name}
          </GlassMenuItem>
        ))}
      </GlassMenuSubmenuPopup>
    </GlassMenuSubmenu>
    <GlassMenuSeparator />
    <GlassMenuItem icon={<Icon name="trash" />} destructive>
      Delete
    </GlassMenuItem>
  </>
);

const Menus: Component = ({ tint }) => {
  const [sort, setSort] = useState("Name");
  return (
    <div className="row">
      <GlassMenu>
        <GlassMenuTrigger tint={tint} className="round" aria-label="More">
          <Icon name="dots" />
        </GlassMenuTrigger>
        <GlassMenuPopup aria-label="More">
          <Rows />
        </GlassMenuPopup>
      </GlassMenu>
      <GlassMenu>
        <GlassMenuTrigger tint={tint}>Sort by {sort}</GlassMenuTrigger>
        <GlassMenuPopup aria-label="Sort">
          <GlassMenuHeading>Sort by</GlassMenuHeading>
          {["Name", "Date", "Size"].map((name) => (
            <GlassMenuItem key={name} checked={name === sort} onSelect={() => setSort(name)}>
              {name}
            </GlassMenuItem>
          ))}
        </GlassMenuPopup>
      </GlassMenu>
    </div>
  );
};

const ContextMenu: Component = () => (
  <GlassContextMenu>
    <GlassContextMenuTrigger className="area">Right-click, or hold</GlassContextMenuTrigger>
    <GlassMenuPopup aria-label="Actions">
      <Rows />
    </GlassMenuPopup>
  </GlassContextMenu>
);

/** Small glass is a button, large glass a menu: frost, bend and shadow change with its shorter side. */
const Surfaces: Component = ({ tint }) => (
  <div className="row">
    {[
      [28, 28],
      [44, 44],
      [120, 44],
      [96, 96],
      [240, 96],
      [300, 220],
    ].map(([width, height]) => (
      <GlassSurface
        key={`${width} ${height}`}
        interactive
        tint={tint}
        radius={height! > 64 ? 32 : "capsule"}
        className="surface"
        style={{ width, height }}
      >
        {width! > 44 && `${width} × ${height}`}
      </GlassSurface>
    ))}
  </div>
);

const Overlays: Component = ({ tint }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="row">
      <GlassButton tint={tint} onClick={() => dialog.current!.showModal()}>
        Dialog
      </GlassButton>
      <GlassButton tint={tint} popoverTarget="popover">
        Popover
      </GlassButton>
      <dialog ref={dialog} onClick={() => dialog.current!.close()}>
        <GlassSurface radius={32} className="surface sheet">
          Click to close
        </GlassSurface>
      </dialog>
      <div id="popover" popover="auto">
        <GlassSurface radius={32} className="surface sheet">
          Click beside it to close
        </GlassSurface>
      </div>
    </div>
  );
};

const EdgeBlur: Component = () => <GlassProgressiveBlur className="edges" top={160} bottom={160} />;

const each: Record<string, Component> = {
  Button: Buttons,
  Group,
  Toolbar,
  "Tab bar": TabBar,
  Segments,
  Switch: Switches,
  Slider: Sliders,
  Pad,
  Menu: Menus,
  "Context menu": ContextMenu,
  Surface: Surfaces,
  Overlay: Overlays,
};

const Everything: Component = (look) =>
  Object.entries(each).map(([name, Each]) => <Each key={name} {...look} />);

export const components: Record<string, Component> = {
  Everything,
  ...each,
  "Edge blur": EdgeBlur,
};
