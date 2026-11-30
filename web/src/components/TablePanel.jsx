import React, { useEffect, useState } from "react";
import { useActions } from "../actions.js";
import { COLUMN_HELP } from "../state.js";

function Cell({ cell, onSave, placeholder, onGrow }) {
  const [val, setVal] = useState(cell?.value || "");
  useEffect(() => setVal(cell?.value || ""), [cell?.value]);
  return (
    <div className="cell-wrap">
      <textarea
        rows={2}
        className={`cell ${cell?.byUser ? "by-user" : cell?.value ? "by-ai" : ""}`}
        value={val}
        placeholder={placeholder}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => {
          if (val.trim() !== (cell?.value || "")) onSave(val.trim());
        }}
      />
      {/* [PILOT] P2: "the table could be more useful if clicking on a cell actually opened that idea" */}
      {onGrow && cell?.value && (
        <button className="cell-grow" title="Open this idea in the graph and grow branches from it" onClick={onGrow}>
          ↗ grow
        </button>
      )}
    </div>
  );
}

export default function TablePanel({ state, busy }) {
  const actions = useActions();
  const [newCol, setNewCol] = useState("");
  const items = Object.values(state.items);

  const addColumn = (e) => {
    e.preventDefault();
    const name = newCol.trim().toLowerCase();
    if (!name) return;
    setNewCol("");
    actions.addColumn(name);
  };

  return (
    <div className="table-panel">
      {/* [PILOT] P1 and P3 didn't know what the table was for */}
      <p className="panel-intro">
        Each row is an item from your image. Each column asks it one question. Compare across rows, edit any cell, or
        press ↗ grow to open a cell in the graph.
      </p>
      <div className="table-toolbar">
        <button className="btn" disabled={busy.table || !items.length} onClick={() => actions.fillTable(state.columns, true)}>
          {busy.table ? "filling…" : "fill empty cells"}
        </button>
        <form onSubmit={addColumn} className="add-col">
          <input value={newCol} onChange={(e) => setNewCol(e.target.value)} placeholder='ask a new question, e.g. "what it smells like"' />
          <button className="btn" type="submit" disabled={!newCol.trim()}>add</button>
        </form>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th className="sticky">item</th>
              {state.columns.map((c) => (
                <th key={c} title={COLUMN_HELP[c] || c}>
                  <span>{c}</span>
                  <button className="icon-btn" title="Regenerate this column (keeps your edits)" disabled={busy.table} onClick={() => actions.fillTable([c], false)}>↻</button>
                  <button className="icon-btn" title="Remove column" onClick={() => actions.removeColumn(c)}>×</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className={`c${it.color ?? 0}`} onMouseEnter={() => actions.hover([it.id])} onMouseLeave={() => actions.hover(null)}>
                <td className="sticky row-head">
                  <span className="swatch" />
                  <Cell cell={{ value: it.label, byUser: true }} onSave={(v) => v && actions.relabel(it.id, v)} />
                </td>
                {state.columns.map((c) => (
                  <td key={c}>
                    <Cell
                      cell={state.cells[it.id]?.[c]}
                      placeholder="…"
                      onSave={(v) => actions.setCell(it.id, c, v)}
                      onGrow={() => actions.growCell(it.id, c)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Italic cells are suggestions. Anything you type is yours and won't be overwritten.</p>
    </div>
  );
}
