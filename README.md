# Pentimento

A branching narrative tool for seeing more in an image. Upload a collage, painting, photograph, or sketch; Pentimento identifies the items in it and lets you branch each one into short, provisional narrative seeds. You can connect items into threads, fill a synchronized table of narrative dimensions, and pin fragments to a scratchpad you write from.

Human-AI Interaction (05-318/518), Fall 2026, Option A.

**Walkthrough video:** [VIDEO URL]
**Live demo:** https://aubreycantrell.github.io/pentimento/ (needs the access code from the team)
**Report:** `report/pentimento-report.pdf`

## Infrastructure note: why this is not on AWS

Our signup form planned an AWS stack (Bedrock, Lambda, S3, Amplify). We received the course AWS credits after the system was already built and running on Cloudflare Workers + R2 with an OpenAI API key, which we adapted from our earlier Collage Collaborator project. Moving mid-semester would have meant rewriting the backend and re-testing every prompt on different models, right before our pilot sessions, so we stayed with Cloudflare and OpenAI. Porting would mean replacing `worker/src/index.js`'s fetch handler with a Lambda handler, R2 calls with S3, and the OpenAI calls with Bedrock; the prompts in `prompts.js` would carry over but would need re-tuning.

## Structure

```
pentimento/
├── CHANGES.md               what changed after the pilot sessions, and where in the code
├── docs/
│   ├── pilot-protocol.md    the session script we ran
│   └── pilot-notes.md       notes from the three pilot sessions
├── worker/                  Cloudflare Worker (backend)
│   ├── src/index.js         routes, R2 storage, OpenAI calls, divergence filter
│   ├── src/prompts.js       every prompt the system uses (disclosed here)
│   ├── test/mock-test.mjs   runs the Worker against fake R2 + mocked OpenAI
│   └── wrangler.jsonc
└── web/                     React + React Flow frontend (Vite)
    └── src/
        ├── App.jsx          state wiring, actions, autosave
        ├── state.js         single reducer shared by graph, table, scratchpad
        ├── layout.js        radial default layout
        ├── api.js
        └── components/      nodes, GraphView, TablePanel, Scratchpad, ImagePreview, UploadView
```

## What was reused vs. built

**Imported / adapted from Collage Collaborator and Maquette (IUI Companion '26, CHI 2027 submission):**
- Deployment pattern: GitHub Pages frontend → Cloudflare Worker → OpenAI, with R2 for storage, deployed only via `wrangler deploy`.
- Worker conventions: multipart image upload, chunked base64 encoding of images for model calls, JSON error envelope, CORS handling.
- Visual language: the Maquette "study model" palette (chipboard, tracing paper, blueprint and red pencil), Space Grotesk + Newsreader, pen-hatching progress.
- The design stance: generated output holds *provisional standing*. It is visibly marked as raw material and never auto-inserted into the maker's work.

**Open-source libraries:** React, React Flow (`@xyflow/react`), Vite.

**Built new for this project:**
- Item extraction pipeline (vision model → labeled items, alternate readings, bounding boxes).
- Lens expansion (before / after / hidden / whose), multi-node threads, re-rooting from any fragment.
- After the pilots: visible rename and connect controls, reversible prune, weaving pinned fragments, growing from table cells, item colours, a first-run guide (see `CHANGES.md`).
- Embedding-based divergence filtering (below).
- Graph/table/scratchpad data model and synchronized views.
- Explainability overlay: every node, row, and pinned fragment highlights its source items on the image.
- Private per-session storage with deletion; optional access code.

## Divergence control

For every expansion, thread or weave, the Worker asks the model for more candidates than it will show (4 per lens by default, 6 for 2 threads). It embeds those candidates together with up to 24 fragments already in the tree, then greedily keeps the candidate whose minimum cosine distance to everything already kept is largest. Siblings end up meaningfully different instead of paraphrases. Each fragment carries its `novelty` score (that minimum distance), which is saved with the session and can be used in the pilot analysis.

If the embedding call fails, the Worker falls back to the first candidates rather than failing the request.

## Prompts

All prompts are in `worker/src/prompts.js`:
- `EXTRACT_SYSTEM`, `EXTRACT_PROMPT`: descriptive inventory of the image. Figures are described only by what is visible; ambiguous items get alternate readings, so misreadings stay visible and usable.
- `NARRATIVE_STANCE`: system prompt for all narrative calls. Fragment length, concrete detail, plural cultural readings, no assumed identities, no clichés, the maker's labels are authoritative, never repeat existing fragments.
- `buildExpandPrompt`, `buildThreadPrompt`, `buildWeavePrompt`, `buildTablePrompt`: per-request prompts.

Every narrative call also receives the image (low detail) so seeds stay grounded in what's actually there.

## API

| Route | Method | Body / result |
|---|---|---|
| `/health` | GET | liveness, no auth |
| `/check` | GET | validates access code |
| `/extract` | POST | multipart `image` → `{sessionId, items:[{id,label,description,alternates,bbox}]}` |
| `/expand` | POST | `{sessionId, node:{kind:'item'\|'fragment', label/text, ...}, lenses?, ancestors?, existing?, perLens?}` → `{fragments:[{lens,text,novelty}]}` |
| `/thread` | POST | `{sessionId, nodes:[{label,description}], count?, existing?}` → `{threads:[{connection,text,novelty}]}` |
| `/weave` | POST | `{sessionId, fragments:[string], count?, existing?}` → `{threads:[{connection,text,novelty}]}` |
| `/table/fill` | POST | `{sessionId, items, columns, fixed?}` → `{cells:{itemId:{column:value}}}` |
| `/session/:id` | GET / PUT / DELETE | load / save graph state; DELETE removes the image and state |
| `/session/:id/image` | GET | the uploaded image (bucket stays private) |

All routes except `/health` require the `X-Access-Code` header when `ACCESS_CODE` is set.

## Setup

### 1. Worker

```bash
cd worker
npm install
npx wrangler r2 bucket create pentimento-sessions
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ACCESS_CODE        # recommended; share with pilot users
npx wrangler deploy
```

- Keep the bucket **private** (do not enable a public dev URL). Images are served only through the Worker.
- For automatic deletion, add an R2 lifecycle rule in the Cloudflare dashboard: R2 → `pentimento-sessions` → Settings → Object lifecycle rules → delete objects with prefix `sessions/` after N days.
- Edit `ALLOWED_ORIGINS` in `wrangler.jsonc` to your Pages origin. Localhost is always allowed.
- Model names are vars (`VISION_MODEL`, `TEXT_MODEL`, `EMBED_MODEL`), so you can change them without touching code. If you switch to a model that rejects `temperature`, set `SEND_TEMPERATURE` to `"false"`.

Test without spending credits:

```bash
npm test
```

### 2. Frontend

```bash
cd web
npm install
cp .env.example .env      # set VITE_API_BASE to your Worker URL
npm run dev               # local; pairs with `npx wrangler dev` in worker/
npm run build             # outputs web/dist
```

Deploy `web/dist` to GitHub Pages (e.g. push it to a `gh-pages` branch, or use a Pages workflow). The build uses relative paths, so it works from any sub-path.

## Using it

1. Enter the access code and drop in an image.
2. Read the first-run guide (reopen it any time with **how it works**).
3. Click a lens on any item (**before / after / hidden / whose**), or **all**. Hover a lens for what it means.
4. Press **+ connect** on two or more items, then **connect items** in the toolbar to get threads.
5. On any fragment: **☆ pin**, **grow from here** (re-root), **prune** (undo, or **↶ restore pruned** later), or double-click to rewrite it.
6. Press **✎ rename** on an item to correct it, or pick a "could also be" reading. Use **add an item** for anything the system missed.
7. Table tab: edit any cell (your cells are never overwritten), add a question as a column, regenerate a column with ↻, or press **↗ grow** on a cell to open it in the graph.
8. Scratchpad tab: drag pinned fragments into your draft or click **insert**. Tick two or more pins and press **weave into one idea** to combine them.
9. The session autosaves; the URL (`?s=…`) reopens it. **delete session** removes everything.

## Pilot study materials

- `docs/pilot-protocol.md`: consent text, introduction, task, wrap-up questions and observation sheet.
- `docs/pilot-notes.md`: notes from P1 (artist), P2 (writer) and P3 (neither).
- `CHANGES.md`: each change made because of what the pilots showed, with file locations.

## Known limitations

- Bounding boxes from the vision model are approximate, especially for small items (P1 noticed this). They're used for highlighting, not cropping. Segment Anything (SAM) would fix this and is not included.
- The comparative study against a plain chat interface (our reach goal) was not run; the pilots are three qualitative sessions.
- Sessions are identified only by the unguessable session ID in the URL. Anyone with the link (and the access code) can open it.