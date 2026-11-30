import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { api, downscaleImage } from "./api.js";
import {
  LENSES,
  LENS_HELP,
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
  const [notice, setNotice] = useState(null); // [PILOT] {text, undo?} — undo for prune, confirmation for pin
  // [PILOT] first-run guide for people new to creative tools (P3)
  const [showGuide, setShowGuide] = useState(() => {
    try {
      return localStorage.getItem("pentimento.guideSeen") !== "1";
    } catch {
      return true;
    }
  });
  const closeGuide = () => {
    setShowGuide(false);
    try {
      localStorage.setItem("pentimento.guideSeen", "1");
    } catch {}
  };
  const flash = (n) => setNotice({ ...n, key: Date.now() });
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.undo ? 8000 : 2500);
    return () => clearTimeout(t);
  }, [notice]);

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
          dispatch({ type: "CLEAR_CONNECT" });
        } catch (e) {
          fail(e);
        } finally {
          setBusyKey("thread", false);
        }
      },

      // [PILOT] P2: combine pinned fragments into one larger idea.
      weave: async (fragIds) => {
        const s = stateRef.current;
        const frags = fragIds.map((id) => s.fragments[id]).filter(Boolean);
        if (frags.length < 2) return;
        setBusyKey("weave", true);
        try {
          const { threads } = await api.weave({
            sessionId: s.sessionId,
            fragments: frags.map((f) => f.text),
            count: 2,
            existing: existingTexts(s, null),
          });
          const sources = [...new Set(frags.flatMap((f) => f.sources))];
          const made = threads.map((t) => ({
            id: uid("w"),
            kind: "weave",
            connection: t.connection,
            text: t.text,
            novelty: t.novelty,
            parentId: null,
            sources,
            pinned: false,
            edited: false,
          }));
          dispatch({ type: "ADD_FRAGMENTS", fragments: made });
          // Pin them so they land in the scratchpad, where the maker asked for them.
          for (const f of made) dispatch({ type: "TOGGLE_PIN", id: f.id });
          flash({ text: `${made.length} woven ideas added to your pins and the graph` });
        } catch (e) {
          fail(e);
        } finally {
          setBusyKey("weave", false);
        }
      },

      toggleConnect: (id) => dispatch({ type: "TOGGLE_CONNECT", id }),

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
      togglePin: (id) => {
        const f = stateRef.current.fragments[id];
        dispatch({ type: "TOGGLE_PIN", id });
        if (f && !f.pinned) flash({ text: "Pinned · saved in your scratchpad" });
      },
      // [PILOT] prune is now reversible (P1, P2)
      prune: (id) => {
        dispatch({ type: "PRUNE", id });
        flash({ text: "Branch pruned", undo: true });
      },
      undoPrune: () => {
        dispatch({ type: "UNDO_PRUNE" });
        setNotice(null);
      },

      // [PILOT] P2: open a table cell as a branch in the graph and grow from it.
      growCell: async (itemId, col) => {
        const s = stateRef.current;
        const value = s.cells[itemId]?.[col]?.value;
        if (!value || !s.items[itemId]) return;
        const id = uid("c");
        dispatch({
          type: "ADD_FRAGMENTS",
          fragments: [{ id, kind: "cell", connection: col, text: `${col}: ${value}`, parentId: itemNodeId(itemId), sources: [itemId], pinned: false, edited: false }],
        });
        // Let the reducer commit before expanding from the new node.
        await new Promise((r) => setTimeout(r, 0));
        actionsRef.current.expand(fragNodeId(id), LENSES);
      },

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
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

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
  // [PILOT] Connecting is driven only by the visible "+ connect" toggles;
  // graph selection (shift-click) no longer feeds it, so the toolbar state
  // always matches what the maker sees on the items.
  const toConnect = state.connectSel.filter((id) => state.items[id]);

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
            disabled={toConnect.length < 2 || busy.thread}
            onClick={() => actions.connect(toConnect)}
            title="Press + connect on two or more items, then here"
          >
            {busy.thread ? "threading…" : toConnect.length >= 2 ? `connect ${toConnect.length} items` : "connect items"}
          </button>
          {toConnect.length === 1 && <span className="status">choose one more item</span>}
          {state.trash.length > 0 && (
            <button className="btn ghost" onClick={actions.undoPrune} title="Bring back the last pruned branch">
              ↶ restore pruned ({state.trash.length})
            </button>
          )}
          <button className="btn ghost" onClick={() => setShowGuide(true)}>how it works</button>
          <div className="spacer" />
          <span className="status">
            {Object.keys(state.items).length} items · {fragCount} fragments · {saveStatus}
          </span>
          <button className="btn ghost" onClick={newImage}>new image</button>
          <button className="btn ghost danger" onClick={deleteSession}>delete session</button>
        </header>

        {notice && (
          <div className="notice" role="status">
            {notice.text}
            {notice.undo && (
              <button className="chip solid" onClick={actions.undoPrune}>
                undo
              </button>
            )}
          </div>
        )}

        {showGuide && (
          <div className="guide-scrim" onClick={closeGuide}>
            <div className="guide" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="How Pentimento works">
              <h2>How Pentimento works</h2>
              <p className="guide-lede">
                There's no right answer here. The goal is to see more stories in your image than you would alone. Take
                what's useful, rewrite it, or throw it away.
              </p>
              <ol>
                <li><b>Check the items.</b> Each box is something found in your image. If one is wrong, press ✎ rename, pick a "could also be" reading, or keep the mistake if you like it.</li>
                <li><b>Open an item through a lens.</b>
                  <ul className="guide-lenses">
                    {LENSES.map((l) => (
                      <li key={l}><span className="lens-tag">{l}</span> {LENS_HELP[l]}</li>
                    ))}
                  </ul>
                </li>
                <li><b>Connect items.</b> Press + connect on two or more items, then Connect in the toolbar.</li>
                <li><b>Keep what you like.</b> ☆ pin sends a fragment to your scratchpad. Prune hides a branch; you can restore it.</li>
                <li><b>Compare in the table</b> and write in the scratchpad when you're ready.</li>
              </ol>
              <button className="btn accent" onClick={closeGuide}>start exploring</button>
            </div>
          </div>
        )}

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
              Click a lens to open an item · + connect two items to link them · double-click any text to rewrite it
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
            {tab === "table" ? <TablePanel state={state} busy={busy} /> : <Scratchpad state={state} dispatch={dispatch} busy={busy} />}
          </aside>
        </main>
      </div>
    </ActionsContext.Provider>
  );
}

// Re-exported for tests / debugging.
export { itemNodeId, fragNodeId };
