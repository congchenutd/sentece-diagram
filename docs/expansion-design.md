# Reed-Kellogg Diagrammer — Expansion Design (Verbals + Clauses + Indirect Objects)

## Context

The tool currently diagrams core constructs (subject/verb/object, modifiers,
prepositional phrases, subject complements, compounds). Users hit its limits on
ordinary complex sentences (infinitives, gerunds, participles, subordinate and
relative and noun clauses), where many words land in the "not placed" list.

Decision: expand to **verbals + all three clause types + indirect objects**,
staying **fully offline** (compromise POS tags + hand-written heuristics, no
network/LLM). Drawing the constructs is reliable; parsing arbitrary prose is not
— unplaceable parts remain reported in the notes, never silently dropped.

## Architecture changes

### Recursive IR

Slots (subject / object / complement) may be filled by a `NounPhrase`, a
`Verbal`, or a `NounClause`. Nouns may be modified by participial phrases and
relative clauses. Verbs may take an indirect object, infinitive phrases, and
adverb clauses. New/extended nodes:

```
Verbal   { kind: 'infinitive'|'gerund'|'participle', marker, head,
           object: Slot|null, complement, adverbs[], preps[] }
Clause   { subject: Slot, verb: VerbPhrase, complement, indirectObject: NounPhrase|null,
           adverbClauses: SubClause[], unplaced[] }
SubClause{ connector, role: 'adverb'|'relative'|'noun', clause: Clause, attach }
NounPhrase adds: participles: Verbal[], relClauses: SubClause[]
Slot = NounPhrase | Verbal | NounClause(SubClause)
```

### Parser (offline)

- `analyze` is refactored into reusable **`analyzeClause(tokens, span)`** (today's
  SVO logic).
- New front end: **clause segmentation** at subordinating conjunctions (adverb
  clause), relative pronouns after a noun (relative clause), and complementizers
  in a noun slot (noun clause); each sub-span recurses through `analyzeClause`.
- **Verbal detection** inside a clause: infinitive (`to` + base verb, vs prep
  `to` + noun), gerund (`-ing` in a noun position / object of preposition),
  participle (`-ing`/`-ed` modifying a noun).
- **Indirect object**: `verb + NP + NP` with no preposition → first NP is IO.

### Layout (new primitives)

- **Indirect object** — horizontal line on a slanted leg under the verb (reuse
  the prep-phrase drawer with an empty preposition).
- **Infinitive / prep-verb phrase** — slant carries the marker; a mini baseline
  carries the verb and its own object/modifiers.
- **Verbal as noun** — sits on a **stand/pedestal** rising from the slot; gerund
  on the classic **stepped line**.
- **Relative & adverb clauses** — each on its **own baseline below** the main
  line, joined by a **dashed connector** (labeled with the subordinator, or from
  the relative pronoun to its antecedent).
- **Noun clause** — sits on a **pedestal** in its slot; the clause is diagrammed
  on a raised baseline above the stand.

Sub-diagrams are laid out in a vertical band below the main line; each reserves
vertical space so they do not overlap. The existing bounds-based canvas sizing
handles the growing height/width automatically.

### Source split

`app.js` (already ~1k lines, will roughly double) splits into `parse.js`,
`layout.js`, `ui.js`, sharing a `globalThis.RK` namespace; `build.sh`
concatenates `compromise.min.js` + the three into the single `index.html`.
Node tests `require` them in order. Deliverable stays one self-contained file.

## Phases (each tested, delivered together)

1. **Foundation + indirect objects** — split source; refactor to
   `analyzeClause`; make IR recursive-ready; IO parse + pedestal layout.
2. **Verbals** — infinitive, gerund, participle: detection + stand / stepped /
   curved layout primitives.
3. **Clauses** — relative, adverb, noun: segmentation + sub-diagram layout +
   dashed connectors.

## Testing

Extend the built-in suite (`?test` in-page, and the Node runner) with a
representative sentence per construct, plus the text-overlap detector run across
all samples:

- IO: "She gave him a book."
- Infinitive: "I want to leave." / "To win is hard."
- Gerund: "Swimming is fun." / "He enjoys reading books."
- Participle: "The running dog barked."
- Relative clause: "The man who left is here."
- Adverb clause: "I left because it rained."
- Noun clause: "I know that she left."

## Verification

`node` runs the suite headlessly (analyzer + layout invariants + overlap check);
the user opens `index.html` (and `index.html?test`) in a browser for the visual
pass. Headless browser screenshots are blocked in this environment.
