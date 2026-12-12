import { GlassProgressiveBlur } from "@glass-sdk/liquid-glass/react";
import { Section, Stage } from "../lib/ui";

const messages = [
  "A solid bubble, so any light lost where the blur takes over from the page shows as a band.",
  "Plain text straight on the photo is the other half: only the letters are there to blur.",
  "Scroll slowly and watch a bubble cross each blur. It should soften evenly, with no stripe.",
  "The blur softens only what scrolls; the photo behind stays sharp.",
  "At the faint side of each blur the page shows exactly as it is.",
  "One more, so there is something under the bottom blur too.",
  "And a last one to scroll to.",
];

/** A see-through scroller whose two ends blur, over a photo and over a see-through pane. */
export function Progressive({ night }: { night: boolean }) {
  return (
    <Section
      id="progressive"
      title="Progressive blur"
      note="What scrolls blurs into each end, over what it scrolls on, which stays as it is: no band shows where nothing has scrolled under an end."
    >
      <Stage photo="50% 40%" night={night} height={420} className="progressive-stage">
        <GlassProgressiveBlur className="progressive-frame" top={96} bottom={96}>
          <div className="progressive-scroller">
            {messages.map((message, i) => (
              <div key={i} className="progressive-row">
                <p className="progressive-bubble">{message}</p>
                <p className="progressive-text">{message}</p>
              </div>
            ))}
          </div>
        </GlassProgressiveBlur>
      </Stage>
      {/* A tinted pane in a see-through window: at rest its edges must look like its middle. */}
      <Stage photo="50% 40%" night={night} height={420} className="progressive-stage">
        <div className="progressive-window">
          <div className="progressive-pane">
            <GlassProgressiveBlur className="progressive-frame" top={96} bottom={96}>
              <div className="progressive-scroller">
                {messages.map((message, i) => (
                  <p key={i} className="progressive-ink">
                    {message}
                  </p>
                ))}
              </div>
            </GlassProgressiveBlur>
          </div>
        </div>
      </Stage>
    </Section>
  );
}
