import React from "react";
import { useActions } from "../actions.js";

// Pinned fragments are raw material. Drag one into the draft (or click
// "insert") — nothing is ever inserted automatically.
export default function Scratchpad({ state, dispatch }) {
  const actions = useActions();
  const pinned = state.pins.map((id) => state.fragments[id]).filter(Boolean);

  const insert = (text) => {
    const sep = state.draft && !state.draft.endsWith("\n") ? "\n\n" : "";
    dispatch({ type: "SET_DRAFT", draft: state.draft + sep + text });
  };

  return (
    <div className="scratchpad">
      <div className="pins">
        {pinned.length === 0 && <p className="hint">Pin fragments from the graph to collect them here.</p>}
        {pinned.map((f) => (
          <div
            key={f.id}
            className="pin-card"
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/plain", f.text)}
            onMouseEnter={() => actions.hover(f.sources)}
            onMouseLeave={() => actions.hover(null)}
          >
            <div className="pin-meta">
              <span className="lens-tag">{f.kind === "thread" ? f.connection || "thread" : f.lens}</span>
              <span>{f.sources.map((s) => state.items[s]?.label).filter(Boolean).join(" + ")}</span>
            </div>
            <div className="pin-text">{f.text}</div>
            <div className="pin-actions">
              <button className="chip" onClick={() => insert(f.text)}>insert</button>
              <button className="chip ghost" onClick={() => actions.togglePin(f.id)}>unpin</button>
            </div>
          </div>
        ))}
      </div>
      <label className="draft-label" htmlFor="draft">Your draft</label>
      <textarea
        id="draft"
        className="draft"
        value={state.draft}
        placeholder="Write here. Drag pinned fragments in, then make them yours."
        onChange={(e) => dispatch({ type: "SET_DRAFT", draft: e.target.value })}
      />
      <button className="btn" onClick={() => navigator.clipboard?.writeText(state.draft)} disabled={!state.draft}>
        copy draft
      </button>
    </div>
  );
}
