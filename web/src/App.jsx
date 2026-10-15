import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { api, downscaleImage } from "./api.js";
import {
  reducer,
  initialState,
  uid,
  persistable,
  ancestorTexts,
  existingTexts,
  itemNodeId,
  fragNodeId,
} from "./state.js";
import { ActionsContext } from "./actions.js";
import UploadView from "./components/UploadView.jsx";
import GraphView from "./components/GraphView.jsx";
import TablePanel from "./components/TablePanel.jsx";
import Scratchpad from "./components/Scratchpad.jsx";
import ImagePreview from "./components/ImagePreview.jsx";

function sessionFromUrl() {
  return new URLSearchParams(location.search).get("s");
}
function setSessionInUrl(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set("s", id);
  else url.searchParams.delete("s");
  history.replaceState(null, "", url);
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const [busy, setBusy] = useState({});
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [selected, setSelected] = useState([]);
  const [tab, setTab] = useState("table");
  const [saveStatus, setSaveStatus] = useState("");
  const [newItem, setNewItem] = useState("");

  const setBusyKey = (key, on) =>
    setBusy((b) => {
      const n = { ...b };
      if (on) n[key] = true;
      else delete n[key];
      return n;
    });

  const fail = (e) => setError(e?.message || String(e));

  // ---- restore a session from ?s= ----
  useEffect(() => {
    const sid = sessionFromUrl();
    if (!sid) return;
    (async () => {
      try {
        setUploading(true);
        const [{ state: saved }, imageUrl] = await Promise.all([api.loadSession(sid), api.loadImage(sid)]);
        dispatch({ type: "RESTORE", saved, sessionId: sid, imageUrl });
      } catch (e) {
        setSessionInUrl(null);
        fail(new Error(`Couldn't reopen that session (${e.message}).`));
      } finally {
        setUploading(false);
      }
    })();
  }, []);

  // ---- autosave (debounced) ----
  const saved = useMemo(() => JSON.stringify(persistable(state)), [state]);
  useEffect(() => {
    if (!state.sessionId) return;
    setSaveStatus("unsaved");
    const t = setTimeout(async () => {
      try {
        await api.saveSession(state.sessionId, JSON.parse(saved));
        setSaveStatus("saved");
      } catch {
        setSaveStatus("save failed");
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [saved, state.sessionId]);

  // ---- upload + extraction ----
  const onFile = async (file) => {
    setError("");
    setUploading(true);
    try {
      const { blob, width, height } = await downscaleImage(file);
      const { sessionId, items } = await api.extract(blob);
      dispatch({ type: "LOAD_SESSION", sessionId, items, imageUrl: URL.createObjectURL(blob), imageSize: { width, height } });
      setSessionInUrl(sessionId);
    } catch (e) {
      fail(e);
    } finally {
      setUploading(false);
    }
  };

  // ---- table fill (shared by several actions) ----
  const fillTable = useCallback(async (columns, onlyEmpty) => {
    const s = stateRef.current;
    const items = Object.values(s.items).map(({ id, label, description }) => ({ id, label, description }));
    if (!items.length || !columns.length) return;
    const fixed = {};
    for (const [itemId, row] of Object.entries(s.cells)) {
      for (const [col, c] of Object.entries(row)) if (c.byUser && c.value) (fixed[itemId] ||= {})[col] = c.value;
    }
    setBusyKey("table", true);
    try {
      const { cells } = await api.fillTable({ sessionId: s.sessionId, items, columns, fixed });
      dispatch({ type: "MERGE_CELLS", cells, onlyEmpty });
    } catch (e) {
      fail(e);
    } finally {
      setBusyKey("table", false);
    }
  }, []);

  // ---- actions available to every node/panel ----
  const actions = useMemo(
    () => ({
      hover: (ids) => dispatch({ type: "SET_HOVER", ids }),

      expand: async (nodeId, lenses) => {
        const s = stateRef.current;
        let node, sources;
        if (nodeId.startsWith("item:")) {
          const it = s.items[nodeId.slice(5)];
          if (!it) return;
          node = { kind: "item", label: it.label, description: it.description, alternates: it.alternates };
          sources = [it.id];
        } else {
          const f = s.fragments[nodeId.slice(5)];
          if (!f) return;
          sources = f.sources;
          node = { kind: "fragment", text: f.text, sourceLabels: sources.map((id) => s.items[id]?.label).filter(Boolean) };
        }
        setBusyKey(nodeId, true);
        try {
          const { fragments } = await api.expand({
            sessionId: s.sessionId,
            node,
            lenses,
            ancestors: ancestorTexts(s, nodeId),
            existing: existingTexts(s, nodeId),
          });
          dispatch({
            type: "ADD_FRAGMENTS",
            fragments: fragments.map((f) => ({
              id: uid("f"),
              kind: "lens",
              lens: f.lens,
              text: f.text,
              novelty: f.novelty,
              parentId: nodeId,
              sources,
              pinned: false,
              edited: false,
            })),
          });
        } catch (e) {
          fail(e);
        } finally {
          setBusyKey(nodeId, false);
        }
      },

      connect: async (itemIds) => {
        const s = stateRef.current;
        const nodes = itemIds.map((id) => s.items[id]).filter(Boolean);
        if (nodes.length < 2) return;
        setBusyKey("thread", true);
        try {
          const { threads } = await api.thread({
            sessionId: s.sessionId,
            nodes: nodes.map(({ label, description }) => ({ label, description })),
            count: 2,
            existing: existingTexts(s, null),
          });
          dispatch({
            type: "ADD_FRAGMENTS",
            fragments: threads.map((t) => ({
              id: uid("t"),
              kind: "thread",
              connection: t.connection,
              text: t.text,
              novelty: t.novelty,
              parentId: null,
              sources: nodes.map((n) => n.id),
              pinned: false,
              edited: false,
            })),
          });
        } catch (e) {
          fail(e);
        } finally {
          setBusyKey("thread", false);
        }
      },

      relabel: (id, label) => dispatch({ type: "UPDATE_ITEM", id, patch: { label } }),
      swapReading: (id, reading) => {
        const it = stateRef.current.items[id];
        if (!it) return;
        dispatch({
          type: "UPDATE_ITEM",
          id,
          patch: { label: reading, alternates: [it.label, ...it.alternates.filter((a) => a !== reading)] },
        });
      },
      removeItem: (id) => dispatch({ type: "REMOVE_ITEM", id }),
      rewrite: (id, text) => dispatch({ type: "UPDATE_FRAGMENT", id, patch: { text, edited: true } }),
      togglePin: (id) => dispatch({ type: "TOGGLE_PIN", id }),
      prune: (id) => dispatch({ type: "PRUNE", id }),

      setCell: (itemId, col, value) => dispatch({ type: "SET_CELL", itemId, col, value, byUser: !!value }),
      addColumn: (name) => {
        dispatch({ type: "ADD_COLUMN", name });
        fillTable([name], true);
      },
      removeColumn: (name) => dispatch({ type: "REMOVE_COLUMN", name }),
      fillTable,
    }),
    [fillTable]
  );

  const addManualItem = (e) => {
    e.preventDefault();
    const label = newItem.trim();
    if (!label) return;
    dispatch({ type: "ADD_ITEM", item: { id: uid("m"), label, description: "", alternates: [], bbox: null, manual: true } });
    setNewItem("");
  };

  const deleteSession = async () => {
    if (!confirm("Delete this session? The image and everything you made here will be removed.")) return;
    try {
      await api.deleteSession(state.sessionId);
    } catch (e) {
      fail(e);
      return;
    }
    setSessionInUrl(null);
    dispatch({ type: "RESET" });
  };

  const newImage = () => {
    setSessionInUrl(null);
    dispatch({ type: "RESET" });
  };

  const onSelectionChange = useCallback((ids) => setSelected(ids), []);
  const onPositions = useCallback((positions) => dispatch({ type: "SET_POSITIONS", positions }), []);

  if (!state.sessionId) {
    return <UploadView onFile={onFile} loading={uploading} error={error} />;
  }

  const fragCount = Object.keys(state.fragments).length;

  return (
    <ActionsContext.Provider value={actions}>
      <div className="workspace">
        <header className="toolbar">
          <div className="brand">
            <span className="sheet-no">01</span> Pentimento
          </div>
          <form className="add-item" onSubmit={addManualItem}>
            <input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="missing something? add an item" />
            <button className="btn" type="submit" disabled={!newItem.trim()}>add</button>
          </form>
          <button
            className="btn accent"
            disabled={selected.length < 2 || busy.thread}
            onClick={() => actions.connect(selected)}
            title="Shift-click two or more items in the graph"
          >
            {busy.thread ? "threading…" : `connect ${selected.length >= 2 ? selected.length + " " : ""}items`}
          </button>
          <div className="spacer" />
          <span className="status">
            {Object.keys(state.items).length} items · {fragCount} fragments · {saveStatus}
          </span>
          <button className="btn ghost" onClick={newImage}>new image</button>
          <button className="btn ghost danger" onClick={deleteSession}>delete session</button>
        </header>

        {error && (
          <div className="toast" onClick={() => setError("")}>
            {error} <span className="hint">(click to dismiss)</span>
          </div>
        )}

        <main className="split">
          <section className="graph">
            <ReactFlowProvider>
              <GraphView state={state} busy={busy} onSelectionChange={onSelectionChange} onPositions={onPositions} />
            </ReactFlowProvider>
            <p className="graph-hint">
              Click a lens to expand an item · shift-click items to connect them · double-click any text to rewrite it
            </p>
          </section>

          <aside className="side">
            <ImagePreview state={state} />
            <div className="tabs">
              <button className={tab === "table" ? "on" : ""} onClick={() => setTab("table")}>table</button>
              <button className={tab === "scratch" ? "on" : ""} onClick={() => setTab("scratch")}>
                scratchpad {state.pins.length ? `(${state.pins.length})` : ""}
              </button>
            </div>
            {tab === "table" ? <TablePanel state={state} busy={busy} /> : <Scratchpad state={state} dispatch={dispatch} />}
          </aside>
        </main>
      </div>
    </ActionsContext.Provider>
  );
}

// Re-exported for tests / debugging.
export { itemNodeId, fragNodeId };
