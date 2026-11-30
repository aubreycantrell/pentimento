import React, { useState } from "react";
import { useActions } from "../actions.js";
import { fragmentTag } from "../state.js";

// Pinned fragments are raw material. Drag one into the draft (or click
// "insert") — nothing is ever inserted automatically.
export default function Scratchpad({ state, dispatch, busy }) {
  const actions = useActions();
  const pinned = state.pins.map((id) => state.fragments[id]).filter(Boolean);
  // [PILOT] P2 wanted "an easier way to pull a few fragments together into a bigger idea"
  const [chosen, setChosen] = useState([]);
  const chosenLive = chosen.filter((id) => state.pins.includes(id));

  const insert = (text) => {
    const sep = state.draft && !state.draft.endsWith("\n") ? "\n\n" : "";
    dispatch({ type: "SET_DRAFT", draft: state.draft + sep + text });
  };
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <div className="scratchpad">
      {/* [PILOT] P3 wasn't sure pins would stay when switching items */}
      <p className="panel-intro">Pins stay here while you explore any item, and are saved with your session.</p>
      {pinned.length >= 2 && (
        <div className="weave-row">
          <button
            className="btn accent"
            disabled={chosenLive.length < 2 || busy.weave}
            onClick={async () => {
              await actions.weave(chosenLive);
              setChosen([]);
            }}
          >
            {busy.weave ? "weaving…" : `weave ${chosenLive.length >= 2 ? chosenLive.length + " " : ""}into one idea`}
          </button>
          <span className="hint">tick two or more pins</span>
        </div>
      )}
      <div className="pins">
        {pinned.length === 0 && <p className="hint">Pin fragments from the graph (☆ pin) to collect them here.</p>}
        {pinned.map((f) => (
          <div
            key={f.id}
            className={`pin-card ${chosenLive.includes(f.id) ? "is-chosen" : ""}`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/plain", f.text)}
            onMouseEnter={() => actions.hover(f.sources)}
            onMouseLeave={() => actions.hover(null)}
          >
            <div className="pin-meta">
              <input type="checkbox" checked={chosenLive.includes(f.id)} onChange={() => toggle(f.id)} aria-label="choose for weaving" />
              <span className="lens-tag">{fragmentTag(f)}</span>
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
