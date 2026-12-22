import { GlassProvider } from "@glass-hq/liquid-glass/react";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { backdrops } from "./backdrops";
import { components } from "./components";
import "./style.css";

/** Every setting and its values. The first is what it starts with. */
const settings = {
  component: Object.keys(components),
  behind: Object.keys(backdrops),
  glass: ["Regular", "Clear"],
  appearance: matchMedia("(prefers-color-scheme: dark)").matches
    ? ["Dark", "Light"]
    : ["Light", "Dark"],
  tint: ["None", "Blue", "Pink", "Yellow"],
  // On a phone there is only the one.
  sizes: matchMedia("(pointer: fine)").matches ? ["Mouse", "Touch"] : ["Touch"],
} as const;
type Setting = keyof typeof settings;
/** Those with something to choose. */
const shown = Object.entries(settings).filter(([, values]) => values.length > 1);

const tints: Record<string, string> = { Blue: "#0088ff", Pink: "#ff2d55", Yellow: "#ffcc00" };

/** The address keeps what is chosen, so a reload or a link shows the same. */
function useSettings() {
  const [chosen, choose] = useState(() => {
    const address = new URLSearchParams(location.search);
    return Object.fromEntries(
      Object.entries(settings).map(([name, values]) => [name, address.get(name) ?? values[0]]),
    ) as Record<Setting, string>;
  });
  useEffect(() => {
    const changed = Object.entries(chosen).filter(
      ([name, value]) => value !== settings[name as Setting][0],
    );
    history.replaceState(null, "", `?${new URLSearchParams(changed)}`);
    const page = document.documentElement;
    page.style.colorScheme = chosen.appearance.toLowerCase();
    page.dataset["lgSizes"] = chosen.sizes.toLowerCase();
  }, [chosen]);
  return [
    chosen,
    (name: Setting, value: string) => choose((now) => ({ ...now, [name]: value })),
  ] as const;
}

function Lab() {
  const [chosen, choose] = useSettings();
  const Component = components[chosen.component]!;
  const Behind = backdrops[chosen.behind]!;
  return (
    <>
      <form className="panel" aria-label="Settings">
        {shown.map(([name, values]) => (
          <fieldset key={name}>
            <legend>{name}</legend>
            {values.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name={name}
                  value={value}
                  checked={chosen[name as Setting] === value}
                  onChange={() => choose(name as Setting, value)}
                />
                {value}
              </label>
            ))}
          </fieldset>
        ))}
      </form>
      <main>
        <div className="behind">
          <Behind />
        </div>
        <GlassProvider material={chosen.glass === "Clear" ? "clear" : "regular"}>
          <div className="stage" key={chosen.component}>
            <Component tint={tints[chosen.tint]} />
          </div>
        </GlassProvider>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
);
