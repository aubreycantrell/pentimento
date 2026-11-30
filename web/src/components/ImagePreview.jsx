import React from "react";
import { useActions } from "../actions.js";

// Explainability: hovering any node, row, or pinned fragment highlights the
// items it came from on the image.
export default function ImagePreview({ state }) {
  const actions = useActions();
  const hover = new Set(state.hover || []);
  const items = Object.values(state.items).filter((it) => it.bbox);

  return (
    <div className="preview">
      <div className="preview-frame">
        {state.imageUrl && <img src={state.imageUrl} alt="your image" draggable={false} />}
        {items.map((it) => {
          const [x, y, w, h] = it.bbox;
          const on = hover.has(it.id);
          return (
            <div
              key={it.id}
              className={`bbox c${it.color ?? 0} ${on ? "on" : ""} ${hover.size && !on ? "dim" : ""}`}
              style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
              onMouseEnter={() => actions.hover([it.id])}
              onMouseLeave={() => actions.hover(null)}
            >
              {on && <span className="bbox-label">{it.label}</span>}
            </div>
          );
        })}
      </div>
      <p className="hint">Boxes are approximate, especially for small items. Hover anything to see where it came from.</p>
    </div>
  );
}
