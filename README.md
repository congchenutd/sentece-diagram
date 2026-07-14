# Sentence Grammar Diagrammer

A tiny web tool that parses an English sentence and draws its grammar as a
**color-coded tree** — the verb at the root, with subject, objects, modifiers,
prepositional phrases, and subordinate clauses as branches, each word colored by
its part of speech.

## How to use it

Open **`index.html`** in any modern browser. No server, no build step, no
network. Type a sentence and press **Diagram** (or Enter), or click an example
chip. Open **`index.html?test`** to run the built-in tests in the page.

## Two parsers

1. **Offline heuristic** (default) — instant, built on
   [compromise](https://github.com/spencermountain/compromise). Good on everyday
   declarative sentences; struggles with questions, unusual prepositions, and
   deeply nested clauses.
2. **Claude (accurate)** — sentences parsed ahead of time by Claude via the
   `reed-kellogg-parse` Claude Code skill. These render exactly and are labeled
   "✓ Accurate parse by Claude". No API key or network at runtime.

When you diagram a sentence, the app uses a Claude parse if one exists (matched
on normalized text), otherwise the heuristic.

### Adding an accurate parse

There's no API key here, so the LLM parsing happens through Claude Code, not the
browser. In Claude Code, invoke the **`reed-kellogg-parse`** skill (or ask:
*"parse this sentence for the reed-kellogg app: …"*). It writes one
self-registering file to `parses/<slug>.js` and adds its slug to the list in
`parses/_list.js`. Reload the page — no build step, and `index.html` is untouched.

## How it works

```
sentence ──▶ parser ──▶ Clause IR ──▶ grammar graph ──▶ dagre layout ──▶ SVG
             (heuristic                (verb-rooted,     (deterministic    (colored
              or Claude)                labeled edges)    positions)        boxes)
```

- **Heuristic parser** (`app.js`): compromise tags parts of speech; our own code
  corrects its weak spots (prepositions, `-s` verbs mis-tagged as nouns) and
  builds the **Clause IR** — a small grammar model.
- **Claude parser**: the `reed-kellogg-parse` skill produces the same Clause IR
  directly (one file per sentence in `parses/`), so it handles questions,
  passives, and constructs the heuristic can't.
- **Layout**: the IR becomes a labeled graph (words as nodes, roles like
  `subj`/`obj` as edges) and **[dagre](https://github.com/dagrejs/dagre)** — a
  mature graph-layout engine — computes positions. Because dagre guarantees rank
  separation, nodes don't overlap. This runs in Node too, so layouts are verified
  outside the browser.
- **Render**: nodes are drawn as rounded SVG boxes colored by part of speech
  (verb, noun, pronoun, adjective, adverb, determiner, preposition, conjunction),
  with a legend under the diagram.

The Clause IR contract is documented in
`.claude/skills/reed-kellogg-parse/SKILL.md` and shared by both parsers.

## Tests

```bash
# heuristic analyzer tests
node -e 'require("./app.js").runTests().forEach(t=>console.log(t.pass?"PASS":"FAIL",t.name))'

# verify every Claude parse renders cleanly (loads parses/ as the browser does)
node -e 'const fs=require("fs");
for(const f of fs.readdirSync("parses").filter(f=>f.endsWith(".js")&&!f.startsWith("_")))require("./parses/"+f);
const rk=require("./app.js");
for(const e of globalThis.RK_DIAGRAMS)console.log(rk.diagram(e.sentence).source, e.sentence)'
```

## Files

| File | Role |
|---|---|
| `index.html` | The page you open — HTML/CSS + `<script>` tags for the assets below. |
| `app.js` | Parser, Clause IR, graph builder, dagre layout, SVG renderer, tests. |
| `compromise.min.js` | Vendored NLP library (offline). |
| `dagre.min.js` | Vendored graph-layout engine (offline, pure JS). |
| `parses/<slug>.js` | Claude-authored parses — one self-registering file per sentence. |
| `parses/_list.js` | The list of parse files to load (the skill maintains it); loaded by `index.html`. |

No build step: `index.html` loads `parses/_list.js`, which loads each parse file.
To add an accurate parse, use the `reed-kellogg-parse` skill (it writes a
`parses/` file and adds its slug to `parses/_list.js`); `index.html` never
changes. The skill lives at `.claude/skills/reed-kellogg-parse/`.
