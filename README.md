# Sentence Grammar Diagrammer

A small Node app that parses an English sentence and draws its grammar two
ways — a classic **Reed-Kellogg diagram** (baseline, dividers, slanted
modifiers and phrases) or a **color-coded tree** (verb at the root, with
subject, objects, modifiers, prepositional phrases, and subordinate clauses as
branches) — each word colored by its part of speech. A toggle above the
diagram switches between the two; Reed-Kellogg is the default.

## How to use it

```
node server.js
```

Then open **http://localhost:5173** (or `$PORT` if set). Type a sentence and press **Process** (or Enter). Use the **Reed-Kellogg / Tree** toggle to switch diagram styles.
Open **`http://localhost:5173/?test`** to run the built-in tests in the page.

## AI Parser

The app uses the official **Google Gemini API** to parse English sentences into the Clause IR model:
1. Reads `GEMINI_API_KEY` from the environment or `.env` file.
2. Calls Gemini (default `gemini-3.6-flash`) in JSON mode with a prompt describing the exact Clause IR shape and a worked example (see `llm/clauseSchema.js`).
3. Normalizes and validates the result (`llm/normalize.js`), then renders it through both diagram styles as a sanity check before trusting it.
4. Writes `parses/<slug>.js` and adds the slug to `parses/_list.js` so later visits to the same sentence load instantly from cache.

**Fallback:** if a Gemini API key isn't set or available, the `reed-kellogg-parse` Claude Code skill (`.claude/skills/reed-kellogg-parse/`) still works as a manual path — ask Claude Code to parse a sentence and it writes the same `parses/<slug>.js` format by hand.

## How it works

```
sentence ──▶ AI Parser (Gemini) ──▶ Clause IR ──▶ layout (rkLayout / graphLayout) ──▶ SVG
                                                  (Reed-Kellogg geometry, or a       (renderRK
                                                   dagre grammar tree)               or render)
```

- **LLM parser** (`llm/`): `server.js`'s `/api/parse` endpoint calls a provider-agnostic LLM interface (`llm/provider.js`) — currently official Gemini API (`llm/gemini.js`) — prompted (`llm/clauseSchema.js`) to emit the Clause IR. Swapping to another provider (Claude, ChatGPT) means adding a new `llm/<provider>.js` with the same `parseSentence(sentence)` shape.
- **Reed-Kellogg layout** (`rkLayout`): a hand-rolled, bottom-up layout engine. Every grammatical unit measures its own width from its dependents before anything is drawn, so a parent can center its children without collisions — then draws the classic baseline, dividers, slanted modifiers, and prepositional-phrase stems.
- **Tree layout** (`graphLayout`): the IR becomes a labeled graph (words as nodes, roles like `subj`/`obj` as edges) and **[dagre](https://github.com/dagrejs/dagre)** — a mature graph-layout engine — computes positions. This runs in Node too, so both layouts are verified outside the browser.
- **Render**: `renderRK` draws the Reed-Kellogg primitives (lines, rotated labels) as SVG; `render` draws the tree's rounded node boxes. Both color words/nodes by part of speech (verb, noun, pronoun, adjective, adverb, determiner, preposition, conjunction), with a shared legend under the diagram.

The Clause IR contract is documented in `.claude/skills/reed-kellogg-parse/SKILL.md` and `llm/clauseSchema.js`, shared by every parser and both layouts.

## Tests

```bash
# layout & structure unit tests
node -e 'require("./app.js").runTests().forEach(t=>console.log(t.pass?"PASS":"FAIL",t.name))'

# verify every cached accurate parse renders cleanly in both styles
node -e 'const fs=require("fs");
for(const f of fs.readdirSync("parses").filter(f=>f.endsWith(".js")&&!f.startsWith("_")))require("./parses/"+f);
const rk=require("./app.js");
for(const e of globalThis.RK_DIAGRAMS){
  console.log(rk.diagram(e.sentence, "rk").source, "rk", e.sentence);
  console.log(rk.diagram(e.sentence, "tree").source, "tree", e.sentence);
}'
```

## Files

| File | Role |
|---|---|
| `server.js` | Node HTTP server: serves the static UI and `POST /api/parse`. |
| `index.html` | The page served at `/` — HTML/CSS + `<script>` tags for the assets below. |
| `app.js` | Clause IR layout engines (`rkLayout`, `graphLayout`), both renderers, UI wiring, tests. Runs in the browser and in Node (required by `server.js`). |
| `llm/provider.js` | Provider-agnostic `getProvider()` seam and Gemini API error mapping. |
| `llm/gemini.js` | Official Google Gemini API client implementation. |
| `llm/clauseSchema.js` | Clause IR contract as prompt text, plus a worked example. |
| `llm/normalize.js` | Validates/repairs LLM output into the exact shape `app.js` expects. |
| `dagre.min.js` | Vendored graph-layout engine (offline, pure JS), used by the tree view. |
| `parses/<slug>.js` | Cached accurate parses (LLM- or hand-authored) — one self-registering file per sentence. |
| `parses/_list.js` | The list of parse files to load; kept in sync by `server.js` (or the `reed-kellogg-parse` skill as a fallback). |

No build step: the server serves files as-is. Selecting **AI** and pressing
**Process** writes a `parses/` file and updates `parses/_list.js`;
`index.html` never changes. The fallback skill lives at
`.claude/skills/reed-kellogg-parse/`.
