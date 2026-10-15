import React, { useState } from "react";
import { getAccessCode, setAccessCode } from "../api.js";

export default function UploadView({ onFile, loading, error }) {
  const [code, setCode] = useState(getAccessCode());
  const [drag, setDrag] = useState(false);

  const pick = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    setAccessCode(code.trim());
    onFile(file);
  };

  return (
    <div className="upload">
      <header className="masthead">
        <span className="sheet-no">00</span>
        <h1>Pentimento</h1>
        <p className="lede">
          Bring an image you made or chose. Pentimento finds the things inside it and branches them into possible
          stories. Everything it writes is raw material for you to pick up, bend, or throw away.
        </p>
      </header>

      <label
        className={`drop ${drag ? "is-drag" : ""} ${loading ? "is-busy" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          pick(e.dataTransfer.files?.[0]);
        }}
      >
        <input type="file" accept="image/*" hidden disabled={loading} onChange={(e) => pick(e.target.files?.[0])} />
        {loading ? (
          <>
            <span className="drop-title">Looking closely…</span>
            <div className="hatch-bar" />
          </>
        ) : (
          <>
            <span className="drop-title">Drop an image here</span>
            <span className="hint">or click to choose a collage, painting, photograph, or sketch</span>
          </>
        )}
      </label>

      <div className="code-row">
        <label htmlFor="code">Access code</label>
        <input id="code" type="password" value={code} onChange={(e) => setCode(e.target.value)} placeholder="from the study team" />
      </div>

      {error && <p className="error">{error}</p>}

      <p className="privacy">
        Your image is stored only for this session, is never used beyond the model calls, and can be deleted at any
        time with "delete session".
      </p>
    </div>
  );
}
