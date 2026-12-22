/** What can lie under glass. Those that fill the page scroll with it; the others stay. */

import { GlassSurface } from "@glass-hq/liquid-glass/react";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

const words =
  "The light comes over the ridge a little later every morning, and by noon the whole valley is warm. Then the shade crosses the river, and one after the other the windows turn gold. ";

const Text = () => (
  <article>
    {Array.from({ length: 12 }, (_, index) => (
      <section key={index}>
        <h2>Morning {index + 1}</h2>
        <p>
          {words.repeat(2)}
          <a href="#read">Read on</a>
        </p>
      </section>
    ))}
  </article>
);

/** Drawn again every frame. */
function Canvas() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    let frame = 0;
    const draw = (now: number) => {
      context.fillStyle = "#112233";
      context.fillRect(0, 0, 800, 600);
      context.fillStyle = "#ffdd33";
      context.fillRect(340 + 300 * Math.sin(now / 700), 200, 120, 200);
      frame = requestAnimationFrame(draw);
    };
    draw(0);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas className="still" ref={canvas} width={800} height={600} />;
}

const fill = (name: string) => () => <div className={name} />;
const still = (children: ReactNode) => () => <div className="still">{children}</div>;

export const backdrops: Record<string, () => ReactNode> = {
  Day: fill("day"),
  Night: fill("night"),
  Text,
  White: fill("white"),
  Black: fill("black"),
  Stripes: fill("stripes"),
  Grid: fill("grid"),
  Video: () => <video className="still" src="clip.mp4" muted loop autoPlay playsInline />,
  Canvas,
  Moving: still(<div className="moving" />),
  Fading: still(<div className="day fading" />),
  Turned: still(<div className="day turned" />),
  Frost: () => (
    <>
      <Text />
      <div className="still frost" />
    </>
  ),
  "Other glass": () => (
    <>
      <div className="day" />
      <div className="still middle">
        <GlassSurface radius={48} className="under" />
      </div>
    </>
  ),
  "Iframe (unseen)": () => (
    <iframe className="still" title="Frame" srcDoc="<body style='background:gold'>" />
  ),
};
