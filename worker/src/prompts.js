// All model prompts for Pentimento live in this file so they can be
// disclosed in the submission and tuned without touching request logic.

// ---------------------------------------------------------------------------
// Lenses used to expand a node into narrative seeds.
// ---------------------------------------------------------------------------
export const LENSES = [
  {
    id: "before",
    instruction:
      "a moment before the image — minutes, years, or generations earlier — that explains how this came to be where it is, or in the state it is in",
  },
  {
    id: "after",
    instruction:
      "what happens to this next — minutes, years, or generations after the image",
  },
  {
    id: "hidden",
    instruction:
      "something the image cannot show: what is inside, underneath, behind, missing, or known to only one person",
  },
  {
    id: "whose",
    instruction:
      "a specific point of view to whom this matters — a person, an animal, or the object itself — written close to that perspective; name whose view it is in a few words at the start",
  },
];

export const LENS_BY_ID = Object.fromEntries(LENSES.map((l) => [l.id, l]));

// ---------------------------------------------------------------------------
// Shared stance for every narrative-generating call.
// Carries Maquette's "provisional standing" into narrative: present enough to
// act on, open enough to reject.
// ---------------------------------------------------------------------------
// [PILOT] Rules rewritten after the pilots: one sentence under 25 words or a
// question; seeds not plots; ordinary first, at most one dramatic fragment;
// stay tied to the image (P1, P2, P3). See CHANGES.md #5.
export const NARRATIVE_STANCE = `You are a divergence partner for an artist or writer working from an image they made or chose. Your job is to widen what they can see in the image, never to decide what it means. Everything you write is provisional raw material: fragments the maker can pick up, bend, combine, or throw away. It is never finished writing.

Rules:
- Fragment length: one sentence, under 25 words. A fragment may also be an open question the maker could answer. No titles, no morals, no tidy endings, no conclusions about what the image "is about".
- Seeds, not plots: offer a detail, a situation, or a question to build from. Never summarize a whole story or resolve what happened.
- Ordinary first: most fragments should be quiet, everyday, and plausible — errands, habits, small misunderstandings, weather, work, waiting. Do not default to mystery, crime, thriller, death, or disaster. At most one fragment in a response may be dramatic, and only if the image clearly invites it.
- Stay in the image: tie every fragment to something visible in the image or to the maker's label for it. Do not introduce new settings or characters that have no anchor in what is shown.
- Concrete over abstract: anchor each fragment in specific actions, objects, sounds, places, and times rather than themes like "loss", "memory", or "time".
- Plural readings: do not default to the most common cultural reading of an object, place, or gesture. Vary era, geography, class, culture, age, and genre across fragments.
- People: do not assume the identity, gender, ethnicity, age, or story of any figure beyond what is visible. Refer to figures by what can be seen (position, clothing, pose) or let the fragment leave identity open.
- Avoid cliché: no "little did they know", "a reminder of", "whispers of", "echoes of", "a testament to", and no "it was all a dream / a ghost / a memory" twists unless the image clearly invites them.
- The maker's labels are authoritative. If the maker has named an item something different from what it looks like, write from the maker's name for it.
- Never repeat or paraphrase any fragment listed as already existing. Go somewhere those have not gone.
- Never address the maker, explain your choices, give advice, or evaluate the image.

Respond ONLY with JSON matching the requested schema. No markdown.`;

// ---------------------------------------------------------------------------
// Item extraction (vision). Neutral, descriptive register.
// ---------------------------------------------------------------------------
export const EXTRACT_SYSTEM = `You are a careful visual inventory-taker for an artist's image (a collage, painting, photograph, or sketch). You list what is visibly present so the artist can build stories from it. You describe; you do not interpret, and you do not guess at the identity of people. Respond ONLY with JSON matching the requested schema. No markdown.`;

// [PILOT] Tighter bounding boxes for small items (P1). See CHANGES.md #12.
export const EXTRACT_PROMPT = `List the distinct items in this image that a maker could build a story around.

Include, where present:
- objects (a teacup, a key, a torn ticket)
- people or figures, described only by what is visible: pose, clothing, position, how they are cropped ("figure half out of frame, left edge"). Never name a race, ethnicity, religion, or assumed identity.
- animals and plants
- places and architectural features (a cracked window, a stairwell)
- marks and materials (a stain, a tear, a crease, a strip of tape, a visible brushstroke, a pasted-on paper edge)
- absences and edges (an empty chair, something cut off by the frame, a shadow with no visible source)
- light or weather, only if notable

Aim for 6 to 12 items. Prefer the specific and odd over the generic: "chipped blue teacup" beats "cup". Do not list the whole image or its overall style as an item.

For any item that is ambiguous, give your best literal label and also one or two alternative readings. Misreadings can be useful to the maker, so do not hide uncertainty.

Give a bounding box for each item as normalized coordinates [x, y, width, height], origin at top-left, every value between 0 and 1. Fit the box tightly around the item itself, not the area around it. For small items, be especially careful: a box that covers a neighbouring object is worse than a slightly loose one.

Schema:
{"items": [{"label": "2-5 word noun phrase", "description": "one plain sentence of what is visible", "alternate_readings": ["string"], "bbox": [x, y, w, h]}]}`;

// ---------------------------------------------------------------------------
// Builders for the per-request user prompts.
// ---------------------------------------------------------------------------
function existingBlock(existing) {
  if (!existing.length) return "";
  return (
    "\nAlready existing fragments in the maker's tree (do not repeat or paraphrase; go elsewhere):\n" +
    existing.map((t) => `- ${t}`).join("\n")
  );
}

export function buildExpandPrompt({ node, ancestors, lensIds, existing, candidatesPerLens }) {
  const lines = [];

  if (node.kind === "fragment") {
    lines.push(
      `The maker chose to grow from this fragment. Treat it as the new starting point, a possibility rather than a settled fact:\n"${node.text}"`
    );
    if (node.sourceLabels?.length) {
      lines.push(`It involves these items from the image: ${node.sourceLabels.join("; ")}.`);
    }
  } else {
    lines.push(
      `Item from the image, as the maker has labeled it: ${node.label}` +
        (node.description ? `\nWhat is visible: ${node.description}` : "")
    );
    if (node.alternates?.length) {
      lines.push(
        `It could also be read as: ${node.alternates.join("; ")}. You may draw on these readings, but the maker's label comes first.`
      );
    }
  }

  if (ancestors?.length) {
    lines.push(
      "Path the maker followed to reach this point (earliest first):\n" +
        ancestors.map((a) => `- ${a}`).join("\n")
    );
  }

  lines.push(
    `\nFor each lens below, write ${candidatesPerLens} candidate fragments. Candidates under the same lens must differ sharply from each other: different situations, eras, places, and tones, not variations on one idea.`
  );
  for (const id of lensIds) lines.push(`- ${id}: ${LENS_BY_ID[id].instruction}`);

  lines.push(existingBlock(existing));
  lines.push(
    `\nSchema:\n{"fragments": [{"lens": "${lensIds.join('" | "')}", "text": "string"}]}`
  );
  return lines.join("\n");
}

export function buildThreadPrompt({ nodes, existing, candidates }) {
  const list = nodes
    .map((n, i) => `${i + 1}. ${n.label}${n.description ? ` (${n.description})` : ""}`)
    .join("\n");
  return `The maker selected these items from the image and wants to see how they could be connected:
${list}

Write ${candidates} candidate thread fragments. In each one, ALL of the selected items must appear and be bound together; the relationship between them is the point, not any single item. Vary the kind of connection across candidates: cause and effect, ownership, coincidence, contradiction, a shared secret, a person who links them, the same moment seen twice, a rule or ritual, a mistake.
${existingBlock(existing)}

Schema:
{"threads": [{"connection": "2-4 word name for the kind of connection", "text": "string"}]}`;
}

// [PILOT] "Weave": the maker selected pinned fragments and wants to see them as one
// idea. Added after pilot P2 asked to pull fragments together.
export function buildWeavePrompt({ fragments, existing, candidates }) {
  const list = fragments.map((t, i) => `${i + 1}. ${t}`).join("\n");
  return `The maker pinned these fragments and wants to see how they could belong to one larger idea:
${list}

Write ${candidates} candidate woven fragments. Each one must hold ALL of the pinned fragments together as parts of a single situation, in one or two sentences under 40 words. Do not resolve the situation or explain it; leave room for the maker. Vary how they are joined across candidates: the same person, the same afternoon, a cause, a misunderstanding, a habit, an object passed between people.
${existingBlock(existing)}

Schema:
{"threads": [{"connection": "2-4 word name for how they are joined", "text": "string"}]}`;
}

export function buildTablePrompt({ items, columns, fixed }) {
  const itemLines = items
    .map((it) => `- id "${it.id}": ${it.label}${it.description ? ` (${it.description})` : ""}`)
    .join("\n");

  const fixedLines = [];
  for (const [itemId, cols] of Object.entries(fixed || {})) {
    for (const [col, val] of Object.entries(cols)) {
      if (val) fixedLines.push(`- ${itemId} / ${col}: ${val}`);
    }
  }

  return `Fill in a table where each row is an item from the image and each column is a narrative dimension. Read each column name literally (a column called "what it smells like" wants a smell).

Each cell is a short provisional answer of 2 to 8 words: specific and concrete, never a full sentence of explanation. Across rows, keep answers varied so the table opens up a wide space of possibilities rather than locking into one consistent story.
${
  fixedLines.length
    ? `\nCells the maker wrote or edited themselves. These are fixed; do not return them, but take cues from their direction:\n${fixedLines.join("\n")}\n`
    : ""
}
Items:
${itemLines}

Columns to fill: ${columns.map((c) => `"${c}"`).join(", ")}

Schema:
{"cells": {"<item id>": {"<column name>": "string"}}}`;
}