import React, { useEffect, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { useActions } from "../actions.js";
import { LENSES } from "../state.js";

// Edges attach at the node center; handles are invisible.
function CenterHandles() {
  const style = { left: "50%", top: "50%", opacity: 0, pointerEvents: "none" };
  return (
    <>
      <Handle type="target" position={Position.Top} style={style} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={style} isConnectable={false} />
    </>
  );
}

function InlineEdit({ value, onSave, multiline, className }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  useEffect(() => setVal(value), [value]);

  if (!editing) {
    return (
      <div className={className} onDoubleClick={() => setEditing(true)} title="Double-click to rewrite">
        {value}
      </div>
    );
  }
  const commit = () => {
    setEditing(false);
    const v = val.trim();
    if (v && v !== value) onSave(v);
    else setVal(value);
  };
  const props = {
    className: `nodrag nowheel inline-input ${className}`,
    autoFocus: true,
    value: val,
    onChange: (e) => setVal(e.target.value),
    onBlur: commit,
    onKeyDown: (e) => {
      if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        commit();
      }
      if (e.key === "Escape") {
        setVal(value);
        setEditing(false);
      }
    },
  };
  return multiline ? <textarea rows={4} {...props} /> : <input {...props} />;
}

export function RootNode({ data }) {
  return (
    <div className="node root-node">
      <CenterHandles />
      {data.imageUrl ? <img src={data.imageUrl} alt="your image" draggable={false} /> : <div className="root-empty" />}
      <div className="root-label">your image</div>
    </div>
  );
}

export function ItemNode({ id, data, selected }) {
  const actions = useActions();
  const { item, busy } = data;

  return (
    <div
      className={`node item-node ${selected ? "is-selected" : ""} ${busy ? "is-busy" : ""}`}
      onMouseEnter={() => actions.hover([item.id])}
      onMouseLeave={() => actions.hover(null)}
    >
      <CenterHandles />
      <div className="node-kicker">
        {item.manual ? "added by you" : "seen in the image"}
        <button className="nodrag icon-btn" title="Remove item and its branches" onClick={() => actions.removeItem(item.id)}>
          ×
        </button>
      </div>
      <InlineEdit className="item-label" value={item.label} onSave={(v) => actions.relabel(item.id, v)} />
      {item.alternates?.length > 0 && (
        <div className="alts">
          <span>or</span>
          {item.alternates.map((a) => (
            <button key={a} className="nodrag chip ghost" title="Use this reading instead" onClick={() => actions.swapReading(item.id, a)}>
              {a}
            </button>
          ))}
        </div>
      )}
      <div className="lens-row">
        {LENSES.map((l) => (
          <button key={l} className="nodrag chip" disabled={busy} onClick={() => actions.expand(id, [l])}>
            {l}
          </button>
        ))}
        <button className="nodrag chip solid" disabled={busy} onClick={() => actions.expand(id, LENSES)}>
          all
        </button>
      </div>
      {busy && <div className="hatch" />}
    </div>
  );
}

export function FragmentNode({ id, data, selected }) {
  const actions = useActions();
  const { fragment: f, busy, sourceLabels } = data;
  const tag = f.kind === "thread" ? f.connection || "thread" : f.lens;

  return (
    <div
      className={`node frag-node ${f.kind === "thread" ? "is-thread" : ""} ${f.pinned ? "is-pinned" : ""} ${selected ? "is-selected" : ""} ${busy ? "is-busy" : ""}`}
      onMouseEnter={() => actions.hover(f.sources)}
      onMouseLeave={() => actions.hover(null)}
    >
      <CenterHandles />
      <div className="node-kicker">
        <span className="lens-tag">{tag}</span>
        {f.edited && <span className="edited-tag">rewritten</span>}
      </div>
      <InlineEdit className="frag-text" multiline value={f.text} onSave={(v) => actions.rewrite(f.id, v)} />
      <div className="sources" title="Items this fragment came from">
        from: {sourceLabels.join(" + ") || "—"}
      </div>
      <div className="frag-actions">
        <button className="nodrag chip" onClick={() => actions.togglePin(f.id)}>
          {f.pinned ? "unpin" : "pin"}
        </button>
        <button className="nodrag chip" disabled={busy} onClick={() => actions.expand(id, LENSES)} title="Re-root: grow new branches from this fragment">
          grow from here
        </button>
        <button className="nodrag chip ghost" onClick={() => actions.prune(f.id)} title="Remove this branch">
          prune
        </button>
      </div>
      {busy && <div className="hatch" />}
    </div>
  );
}

export const nodeTypes = { root: RootNode, item: ItemNode, fragment: FragmentNode };
