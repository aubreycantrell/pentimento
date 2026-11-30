import React, { useEffect, useMemo, useRef } from "react";
import { ReactFlow, Background, Controls, useNodesState, useEdgesState, useReactFlow } from "@xyflow/react";
import { nodeTypes } from "./nodes.jsx";
import { buildNodes, buildEdges } from "../layout.js";

export default function GraphView({ state, busy, onSelectionChange, onPositions }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges] = useEdgesState([]);

  // Rebuild from domain state, preserving drags, selection and measurements.
  useEffect(() => {
    setNodes((prev) => buildNodes(state, prev, busy));
  }, [state.items, state.fragments, state.imageUrl, state.positions, state.connectSel, busy, setNodes]);

  useEffect(() => {
    setEdges(buildEdges(state));
  }, [state.items, state.fragments, setEdges]);

  const selectedItemIds = useMemo(
    () => nodes.filter((n) => n.selected && n.type === "item").map((n) => n.id.slice(5)),
    [nodes]
  );
  useEffect(() => onSelectionChange(selectedItemIds), [selectedItemIds.join(","), onSelectionChange]);

  // When new branches appear, pan so they and their parent are in view.
  const { fitView } = useReactFlow();
  const seen = useRef(null);
  useEffect(() => {
    const ids = Object.keys(state.fragments);
    if (seen.current === null) {
      seen.current = new Set(ids); // don't jump on initial load / restore
      return;
    }
    const fresh = ids.filter((id) => !seen.current.has(id));
    seen.current = new Set(ids);
    if (!fresh.length) return;
    const focus = new Set(fresh.map((id) => `frag:${id}`));
    for (const id of fresh) {
      const f = state.fragments[id];
      if (f.parentId) focus.add(f.parentId);
      else f.sources.forEach((s) => focus.add(`item:${s}`));
    }
    // Wait a frame so the new nodes are measured.
    requestAnimationFrame(() =>
      fitView({ nodes: [...focus].map((id) => ({ id })), padding: 0.25, duration: 450, maxZoom: 1 })
    );
  }, [state.fragments, fitView]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={(_, node, dragged) => {
        const positions = {};
        for (const n of dragged?.length ? dragged : [node]) positions[n.id] = n.position;
        onPositions(positions);
      }}
      multiSelectionKeyCode={["Shift", "Meta", "Control"]}
      fitView
      fitViewOptions={{ padding: 0.2 }}
      minZoom={0.2}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={24} size={1} color="var(--grid)" />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
