/** Our side: the scenes of ios/Reference.swift, chosen by the same keys, in the address. */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { glassDrawn } from "@glass-hq/liquid-glass";
import {
  GlassButton,
  GlassGroup,
  GlassMenu,
  GlassMenuItem,
  GlassMenuPopup,
  GlassMenuSubmenu,
  GlassMenuSubmenuPopup,
  GlassMenuSubmenuTrigger,
  GlassMenuTrigger,
  GlassProvider,
  GlassSegmented,
  GlassSegmentedItem,
  GlassSlider,
  GlassSurface,
  GlassSwitch,
  GlassTab,
  GlassTabBar,
  GlassToolbar,
  GlassToolbarButton,
} from "@glass-hq/liquid-glass/react";

const keys = new URLSearchParams(location.search);
const option = (key: string, fallback: string) => keys.get(key) ?? fallback;
const material = option("MATERIAL", "regular") as "regular" | "clear";
document.documentElement.style.colorScheme = option("STYLE", "light");

const backdrop = `/backdrop-${option("BG", "day")}.png`;

const at = (x: number, y: number, width?: number, height?: number): CSSProperties => ({
  position: "absolute",
  left: x,
  top: y,
  ...(width !== undefined && { width }),
  ...(height !== undefined && { height }),
});

/** Still pieces of glass: "x,y,width,height,radius;…". */
function Pieces() {
  const tints = keys.get("TINT")?.split(",");
  const pieces = option(
    "GLASS",
    "20,80,48,48,24;90,80,200,48,24;20,150,360,64,32;20,240,300,160,30;20,430,360,280,34",
  );
  return pieces.split(";").map((piece, index) => {
    const [x, y, width, height, radius] = piece.split(",").map(Number) as [
      number,
      number,
      number,
      number,
      number,
    ];
    return (
      <GlassSurface
        key={piece}
        interactive={option("INTERACTIVE", "0") === "1"}
        tint={tints && `#${tints[index % tints.length]!}`}
        radius={radius * 2 >= height ? "capsule" : radius}
        style={at(x, y, width, height)}
      />
    );
  });
}

const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d={d} />
  </svg>
);
const star = "m12 2 3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6l-6.2 3.5 1.4-7L2 9.3l7-.8z";
const house = "M12 3 2 12h3v8h5v-6h4v6h5v-8h3z";
const line = (d: string): ReactNode => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** Its tabs, and a search tab among them (`plain`) or on its own beside them (`active`). */
function Bar() {
  const [tab, setTab] = useState("Home");
  const search = option("SEARCH", "plain");
  const names = ["Home", "Library", "Profile", "Browse", "Radio"].slice(
    0,
    Number(option("TABS", "3")),
  );
  if (search === "plain") names.push("Search");
  const bar = (style: CSSProperties) => (
    <GlassTabBar value={tab} onValueChange={setTab} style={style}>
      {names.map((name) => (
        <GlassTab key={name} value={name} icon={<Icon d={house} />} label={name} />
      ))}
    </GlassTabBar>
  );
  if (search !== "active") return bar(at(21, 791, 360));
  return (
    <GlassGroup spacing={6} style={{ ...at(21, 791, 360, 62), display: "flex", gap: 8 }}>
      {bar({ flex: 1 })}
      <GlassButton aria-label="Search" style={{ width: 62, height: 62, padding: 0 }}>
        <svg viewBox="0 0 24 24" width="28" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zm5-1.5L21 21" />
        </svg>
      </GlassButton>
    </GlassGroup>
  );
}

const Segments = (props: { glass?: boolean; style: CSSProperties }) => (
  <GlassSegmented aria-label="Range" defaultValue="Week" {...props}>
    {["Day", "Week", "Month"].map((name) => (
      <GlassSegmentedItem key={name} value={name}>
        {name}
      </GlassSegmentedItem>
    ))}
  </GlassSegmented>
);

function Controls() {
  return (
    <>
      <GlassSwitch aria-label="On" defaultChecked style={at(40, 100)} />
      <GlassSwitch aria-label="Off" style={at(160, 100)} />
      <GlassSlider
        aria-label="Slider"
        defaultValue={0.4}
        max={1}
        step={0}
        style={at(40, 160, 300)}
      />
      <GlassSlider
        aria-label="Stepped"
        defaultValue={0.5}
        max={1}
        step={0.25}
        ticks
        style={at(40, 210, 300)}
      />
      <Segments style={at(40, 270, 300)} />
      <GlassMenu>
        <GlassMenuTrigger style={at(40, 330, 110, 48)}>Menu</GlassMenuTrigger>
        <GlassMenuPopup>
          <GlassMenuItem icon={line("M8 8h12v12H8zM4 16V4h12")}>Copy</GlassMenuItem>
          <GlassMenuItem icon={line("M12 15V3m-4 4 4-4 4 4M5 11v10h14V11")}>Share</GlassMenuItem>
          <GlassMenuSubmenu>
            <GlassMenuSubmenuTrigger icon={line("M8 20V4M4 8l4-4 4 4M16 4v16m-4-4 4 4 4-4")}>
              Sort By
            </GlassMenuSubmenuTrigger>
            <GlassMenuSubmenuPopup>
              <GlassMenuItem checked>Name</GlassMenuItem>
              <GlassMenuItem checked={false}>Date Added</GlassMenuItem>
            </GlassMenuSubmenuPopup>
          </GlassMenuSubmenu>
          <GlassMenuItem destructive icon={line("M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15")}>
            Delete
          </GlassMenuItem>
        </GlassMenuPopup>
      </GlassMenu>
      <GlassButton aria-label="Star" style={{ ...at(170, 330, 48, 48), padding: 0 }}>
        <Icon d={star} />
      </GlassButton>
      <Bar />
    </>
  );
}

const icons: Record<string, ReactNode> = {
  star: <path d={star} />,
  ellipsis: [5, 12, 19].map((x) => <circle key={x} cx={x} cy="12" r="2" />),
  heart: <path d="M12 21C5 16 2 12.5 2 8.5A5 5 0 0 1 12 6a5 5 0 0 1 10 2.5C22 12.5 19 16 12 21z" />,
};

/** Buttons on one piece of glass, "star,ellipsis,heart". A menu opens from each ellipsis. */
const Tools = ({ items, style }: { items: string; style: CSSProperties }) => (
  <GlassToolbar style={{ ...style, justifyContent: "space-around" }}>
    {items.split(",").map((name) => {
      const icon = (
        <svg viewBox="0 0 24 24" width="22" fill="currentColor" aria-hidden="true">
          {icons[name]}
        </svg>
      );
      if (name !== "ellipsis") return <GlassToolbarButton key={name}>{icon}</GlassToolbarButton>;
      return (
        <GlassMenu key={name}>
          <GlassMenuTrigger render={<GlassToolbarButton />}>{icon}</GlassMenuTrigger>
          <GlassMenuPopup>
            <GlassMenuItem icon={line("M8 8h12v12H8zM4 16V4h12")}>Copy</GlassMenuItem>
            <GlassMenuItem icon={line("M12 15V3m-4 4 4-4 4 4M5 11v10h14V11")}>Share</GlassMenuItem>
          </GlassMenuPopup>
        </GlassMenu>
      );
    })}
  </GlassToolbar>
);

function Toolbars() {
  const items = option("ITEMS", "star,ellipsis,heart");
  return (
    <>
      <Tools items={items} style={at(16, 62, items.split(",").length * 56 - 6, 44)} />
      <Tools items="ellipsis" style={at(342, 62, 44, 44)} />
    </>
  );
}

function Page() {
  return (
    <GlassProvider material={material}>
      <img id="backdrop" alt="" src={backdrop} />
      {{
        controls: <Controls />,
        bar: <Segments glass style={at(108, 60.33, 186)} />,
        toolbar: <Toolbars />,
      }[option("SCENE", "glass")] ?? <Pieces />}
    </GlassProvider>
  );
}

const picture = new Image();
picture.src = backdrop;
await picture.decode();
flushSync(() => createRoot(document.querySelector("#root")!).render(<Page />));
await glassDrawn();
document.title = "ready";
