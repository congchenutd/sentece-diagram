// Provider-agnostic Clause IR contract, expressed as prompt text rather than
// a JSON Schema. This mirrors the contract documented for humans (and Claude
// Code) in .claude/skills/reed-kellogg-parse/SKILL.md — keep the two in sync.
//
// An earlier version of this file built a strict `responseSchema` for
// Gemini's structured-output mode, but Floodgate rejected it even at the
// smallest, fully-flattened depth (0 levels of recursion, 365 schema nodes)
// with: "The specified schema produces a constraint that has too many states
// for serving." The Clause IR's shape (many optional/nullable branches,
// several enums, self-referential noun phrases) apparently exceeds Gemini's
// constrained-decoding budget regardless of how shallow we make it. So
// instead we ask for `responseMimeType: "application/json"` (unconstrained
// JSON mode, which works fine) and describe the exact shape and a worked
// example in the prompt — the same information a schema would encode, just
// as text — and lean on `llm/normalize.js` plus the render-verify check in
// server.js as the safety net for anything the model gets wrong.

"use strict";

const PROMPT_INSTRUCTIONS = `You parse one English sentence into a "Clause IR" grammar model for a
Reed-Kellogg sentence diagrammer, and reply with ONLY that JSON object — no
markdown fences, no commentary before or after it.

## Output shape

The top level is exactly ONE of:
- A single Clause object (see below), when the sentence is one independent
  clause.
- \`{ "conj": "and"|"or"|"but"|"nor", "clauses": [Clause, Clause, ...] }\` when
  the sentence is a compound sentence: two or more independent clauses joined
  by a coordinating conjunction, each with its own subject. A compound
  *predicate* with a shared subject ("she sings and dances") is NOT this —
  that is \`verb.conjuncts\` on a single Clause, not this top-level shape.

## Clause

\`\`\`
Clause {
  subject: Slot,
  verb: VerbPhrase,
  complement: Complement | null,
  adverbClauses: SubClause[],    // [] if none
  relativeClauses: SubClause[],  // [] if none
  unplaced: string[]             // words you could not place; [] ideally
}
\`\`\`

A Slot is ONE of:
- \`NounPhrase { head, modifiers: string[], preps: PrepPhrase[], conjuncts: NounPhrase[], conj: "and"|"or"|null }\`
  (conjuncts is [] unless the phrase is a compound, e.g. "Dogs and cats")
- \`Verbal { verbalKind: "infinitive"|"gerund"|"participle", marker: "to"|null, head, object: NounPhrase|null, adverbs: string[], preps: PrepPhrase[] }\`
- \`{ nounClause: Clause, connector: string }\` — a subject that is itself a clause

\`\`\`
VerbPhrase {
  head,                    // include auxiliaries: "did reject", "was going", "has eaten"
  adverbs: string[],       // includes fronted question words: "Why", "How"
  preps: PrepPhrase[],
  conjuncts: {head}[],     // [] unless compound verb ("sings and dances")
  conj: "and"|"or"|null,
  indirectObject: NounPhrase|null,
  verbals: Verbal[]        // adverbial infinitives ("came to help")
}
\`\`\`

Complement is ONE of:
- \`{ kind: "object", np: NounPhrase }\`
- \`{ kind: "object", verbal: Verbal }\` — gerund/infinitive object
- \`{ kind: "subjectComplement", np: NounPhrase }\` — predicate noun
- \`{ kind: "subjectComplement", word: string }\` — predicate adjective
- \`{ kind: "nounClause", clause: Clause, connector: string }\`
- \`null\` — no complement

\`\`\`
PrepPhrase { preposition: string, object: NounPhrase }
SubClause  { connector: string, clause: Clause }   // adverb & relative clauses
\`\`\`

## Rules

- Include every field listed above on every object, even when empty — use
  \`[]\` and \`null\`, never omit a field.
- \`head\` words sit on the diagram's baseline; \`modifiers\`/\`adverbs\` are
  single words drawn on slanted lines. Put article + adjectives in
  \`modifiers\`, left-to-right order.
- A relative clause's pronoun ("who"/"that") is the sub-clause's own subject
  or object — put it as the \`head\` in that sub-clause, not in \`connector\`.
- Adverb and noun clauses drop the connector word from the sub-clause itself
  (it goes in \`connector\` only); relative clauses keep the pronoun inside
  the clause.
- **Questions → declarative order.** "Why did the committee reject the
  proposal?" becomes subject "committee", verb "did reject", object
  "proposal", and "Why" as a verb adverb. Yes/no questions ("Did she leave?")
  become subject "she", verb "did leave".
- **Passive voice:** keep the grammatical subject and the "be" + participle
  as the verb; put the agent in a "by" prepositional phrase.
- **Prepositions** the sentence uses (despite, regarding, versus, per, etc.)
  are ordinary PrepPhrase entries — attach each to the word it modifies.
- **Only the constructs above exist.** If some part of the sentence needs a
  construct outside this vocabulary, simplify to the nearest supported
  structure or put the leftover words in \`unplaced\` — never invent new
  fields.

## Worked example

"Why did the committee reject the proposal despite the strong evidence?"

\`\`\`json
{
  "subject": { "head": "committee", "modifiers": ["The"], "preps": [], "conjuncts": [], "conj": null },
  "verb": {
    "head": "did reject", "adverbs": ["Why"],
    "preps": [{ "preposition": "despite",
      "object": { "head": "evidence", "modifiers": ["the", "strong"], "preps": [], "conjuncts": [], "conj": null } }],
    "conjuncts": [], "conj": null, "indirectObject": null, "verbals": []
  },
  "complement": { "kind": "object",
    "np": { "head": "proposal", "modifiers": ["the"], "preps": [], "conjuncts": [], "conj": null } },
  "adverbClauses": [], "relativeClauses": [], "unplaced": []
}
\`\`\`

## Sentence to parse

`;

module.exports = { PROMPT_INSTRUCTIONS };
