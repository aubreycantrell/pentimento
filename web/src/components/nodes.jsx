import React, { useEffect, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { useActions } from "../actions.js";
import { LENSES, LENS_HELP, fragmentTag } from "../state.js";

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

// `editing` can be driven from outside so a visible button can open it
// ([PILOT] P1 and P3 never found double-click).
function InlineEdit({ value, onSave, multiline, className, editing, setEditing }) {
  const [local, setLocal] = useState(false);
  const isEditing = editing ?? local;
  const setIsEditing = setEditing ?? setLocal;
  const [val, setVal] = useState(value);
  useEffect(() => setVal(value), [value]);

  if (!isEditing) {
    return (
      <div className={className} onDoubleClick={() => setIsEditing(true)} title="Double-click to rewrite">
        {value}
      </div>
    );
  }
  const commit = () => {
    setIsEditing(false);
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
        setIsEditing(false);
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
  const { item, busy, connecting } = data;
  const [editing, setEditing] = useState(false);

  return (
    <div
      className={`node item-node c${item.color ?? 0} ${selected || connecting ? "is-selected" : ""} ${busy ? "is-busy" : ""}`}
      onMouseEnter={() => actions.hover([item.id])}
      onMouseLeave={() => actions.hover(null)}
    >
      <CenterHandles />
      <div className="node-kicker">
        <span><span className="swatch" />{item.manual ? "added by you" : "seen in the image"}</span>
        <button className="nodrag icon-btn" title="Remove item and its branches" onClick={() => actions.removeItem(item.id)}>
          ×
        </button>
      </div>
      <InlineEdit
        className="item-label"
        value={item.label}
        onSave={(v) => actions.relabel(item.id, v)}
        editing={editing}
        setEditing={setEditing}
      />
      {/* [PILOT] visible correction + connect controls (P1, P2, P3) */}
      <div className="item-tools">
        <button className="nodrag chip ghost" onClick={() => setEditing(true)} title="Rename or correct this item">
          ✎ rename
        </button>
        <button
          className={`nodrag chip ${connecting ? "solid" : "ghost"}`}
          onClick={() => actions.toggleConnect(item.id)}
          title="Choose two or more items, then press Connect in the toolbar"
        >
          {connecting ? "✓ connecting" : "+ connect"}
        </button>
      </div>
      {item.alternates?.length > 0 && (
        <div className="alts">
          <span>could also be</span>
          {item.alternates.map((a) => (
            <button key={a} className="nodrag chip ghost" title="Use this reading instead" onClick={() => actions.swapReading(item.id, a)}>
              {a}
            </button>
          ))}
        </div>
      )}
      <div className="lens-row">
        {LENSES.map((l) => (
          <button key={l} className="nodrag chip" disabled={busy} title={LENS_HELP[l]} onClick={() => actions.expand(id, [l])}>
            {l}
          </button>
        ))}
        <button className="nodrag chip solid" disabled={busy} title="All four lenses" onClick={() => actions.expand(id, LENSES)}>
          all
        </button>
      </div>
      {busy && <div className="hatch" />}
    </div>
  );
}

export function FragmentNode({ id, data, selected }) {
  const actions = useActions();
  const { fragment: f, busy, sources } = data;
  const multi = f.kind === "thread" || f.kind === "weave";

  return (
    <div
      className={`node frag-node c${sources[0]?.color ?? 0} ${multi ? "is-thread" : ""} ${f.pinned ? "is-pinned" : ""} ${selected ? "is-selected" : ""} ${busy ? "is-busy" : ""}`}
      onMouseEnter={() => actions.hover(f.sources)}
      onMouseLeave={() => actions.hover(null)}
    >
      <CenterHandles />
      {/* [PILOT] source items first, in their colours (P1) */}
      <div className="sources-top" title="Items this fragment came from">
        {sources.map((s) => (
          <span key={s.id} className={`src c${s.color ?? 0}`}><span className="swatch" />{s.label}</span>
        ))}
      </div>
      <div className="node-kicker">
        <span className="lens-tag">{fragmentTag(f)}</span>
        {f.edited && <span className="edited-tag">rewritten by you</span>}
      </div>
      <InlineEdit className="frag-text" multiline value={f.text} onSave={(v) => actions.rewrite(f.id, v)} />
      <div className="frag-actions">
        <button className="nodrag chip" onClick={() => actions.togglePin(f.id)}>
          {f.pinned ? "★ pinned" : "☆ pin"}
        </button>
        <button className="nodrag chip" disabled={busy} onClick={() => actions.expand(id, LENSES)} title="Grow new branches from this fragment">
          grow from here
        </button>
        <button className="nodrag chip ghost" onClick={() => actions.prune(f.id)} title="Hide this branch. You can restore it.">
          prune
        </button>
      </div>
      {busy && <div className="hatch" />}
    </div>
  );
}

export const nodeTypes = { root: RootNode, item: ItemNode, fragment: FragmentNode };
