import React, { useEffect, useState } from "react";
import { useActions } from "../actions.js";

function Cell({ cell, onSave, placeholder }) {
  const [val, setVal] = useState(cell?.value || "");
  useEffect(() => setVal(cell?.value || ""), [cell?.value]);
  return (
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
      <div className="table-toolbar">
        <button className="btn" disabled={busy.table || !items.length} onClick={() => actions.fillTable(state.columns, true)}>
          {busy.table ? "filling…" : "fill empty cells"}
        </button>
        <form onSubmit={addColumn} className="add-col">
          <input value={newCol} onChange={(e) => setNewCol(e.target.value)} placeholder='add a column, e.g. "what it smells like"' />
          <button className="btn" type="submit" disabled={!newCol.trim()}>add</button>
        </form>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th className="sticky">item</th>
              {state.columns.map((c) => (
                <th key={c}>
                  <span>{c}</span>
                  <button className="icon-btn" title="Regenerate this column (keeps your edits)" disabled={busy.table} onClick={() => actions.fillTable([c], false)}>↻</button>
                  <button className="icon-btn" title="Remove column" onClick={() => actions.removeColumn(c)}>×</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} onMouseEnter={() => actions.hover([it.id])} onMouseLeave={() => actions.hover(null)}>
                <td className="sticky">
                  <Cell cell={{ value: it.label, byUser: true }} onSave={(v) => v && actions.relabel(it.id, v)} />
                </td>
                {state.columns.map((c) => (
                  <td key={c}>
                    <Cell cell={state.cells[it.id]?.[c]} placeholder="…" onSave={(v) => actions.setCell(it.id, c, v)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Italic cells are provisional suggestions. Anything you type is yours and won't be overwritten.</p>
    </div>
  );
}
