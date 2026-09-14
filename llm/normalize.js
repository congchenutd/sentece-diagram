// Defensive normalizer for LLM-produced Clause IR. The schema in
// clauseSchema.js bounds recursion depth (Gemini's responseSchema can't
// express true recursion), so a deeply truncated leaf can come back as a bare
// `{}` where a full NounPhrase/Clause was expected. This walks the tree,
// fills in every field app.js's rkLayout/graphLayout require, and treats an
// empty/malformed clause as absent rather than crashing the renderer.

"use strict";

function isPlainObject(v) {
  return v && typeof v === "object" && !Array.isArray(v);
}

function normalizeNounPhrase(np) {
  if (!isPlainObject(np) || typeof np.head !== "string" || !np.head) return null;
  const conjuncts = Array.isArray(np.conjuncts)
    ? np.conjuncts.map(normalizeNounPhrase).filter(Boolean)
    : [];
  if (conjuncts.length > 0 && conjuncts[0].head !== np.head) {
    conjuncts.unshift({ head: np.head, modifiers: [], preps: [], conjuncts: [], conj: null });
  }
  return {
    head: np.head,
    modifiers: Array.isArray(np.modifiers) ? np.modifiers.filter((m) => typeof m === "string") : [],
    preps: Array.isArray(np.preps) ? np.preps.map(normalizePrepPhrase).filter(Boolean) : [],
    conjuncts,
    conj: typeof np.conj === "string" ? np.conj : null,
  };
}

function normalizePrepPhrase(p) {
  if (!isPlainObject(p) || typeof p.preposition !== "string" || !p.preposition) return null;
  const object = normalizeNounPhrase(p.object);
  if (!object) return null;
  return { preposition: p.preposition, object };
}

function normalizeVerbal(v) {
  if (!isPlainObject(v) || typeof v.head !== "string" || !v.head) return null;
  return {
    verbalKind: ["infinitive", "gerund", "participle"].includes(v.verbalKind) ? v.verbalKind : "gerund",
    marker: typeof v.marker === "string" ? v.marker : null,
    head: v.head,
    object: normalizeNounPhrase(v.object),
    adverbs: Array.isArray(v.adverbs) ? v.adverbs.filter((a) => typeof a === "string") : [],
    preps: Array.isArray(v.preps) ? v.preps.map(normalizePrepPhrase).filter(Boolean) : [],
  };
}

function normalizeVerbPhrase(vp) {
  if (!isPlainObject(vp) || typeof vp.head !== "string" || !vp.head) return null;
  const conjuncts = Array.isArray(vp.conjuncts)
    ? vp.conjuncts.filter((c) => isPlainObject(c) && typeof c.head === "string" && c.head)
    : [];
  if (conjuncts.length > 0 && conjuncts[0].head !== vp.head) {
    conjuncts.unshift({ head: vp.head });
  }
  return {
    head: vp.head,
    adverbs: Array.isArray(vp.adverbs) ? vp.adverbs.filter((a) => typeof a === "string") : [],
    preps: Array.isArray(vp.preps) ? vp.preps.map(normalizePrepPhrase).filter(Boolean) : [],
    conjuncts,
    conj: typeof vp.conj === "string" ? vp.conj : null,
    indirectObject: normalizeNounPhrase(vp.indirectObject),
    verbals: Array.isArray(vp.verbals) ? vp.verbals.map(normalizeVerbal).filter(Boolean) : [],
  };
}

function normalizeComplement(cm) {
  if (!isPlainObject(cm) || !cm.kind) return null;
  if (cm.kind === "object" || cm.kind === "subjectComplement") {
    const np = normalizeNounPhrase(cm.np);
    const verbal = normalizeVerbal(cm.verbal);
    const word = typeof cm.word === "string" ? cm.word : null;
    if (!np && !verbal && !word) return null;
    return { kind: cm.kind, np: np || undefined, verbal: verbal || undefined, word: word || undefined };
  }
  if (cm.kind === "nounClause") {
    const clause = normalizeClause(cm.clause);
    if (!clause) return null;
    return { kind: "nounClause", clause, connector: typeof cm.connector === "string" ? cm.connector : "that" };
  }
  return null;
}

function normalizeSubClause(sc) {
  if (!isPlainObject(sc) || typeof sc.connector !== "string" || !sc.connector) return null;
  const clause = normalizeClause(sc.clause);
  if (!clause) return null;
  return { connector: sc.connector, clause };
}

/// Normalizes one Clause. Returns null if the clause has no usable
/// subject+verb (e.g. a depth-truncated leaf that came back as `{}`).
function normalizeClause(cl) {
  if (!isPlainObject(cl)) return null;
  const subject = normalizeNounPhrase(cl.subject);
  const verb = normalizeVerbPhrase(cl.verb);
  if (!subject || !verb) return null;
  return {
    subject,
    verb,
    complement: normalizeComplement(cl.complement),
    adverbClauses: Array.isArray(cl.adverbClauses)
      ? cl.adverbClauses.map(normalizeSubClause).filter(Boolean) : [],
    relativeClauses: Array.isArray(cl.relativeClauses)
      ? cl.relativeClauses.map(normalizeSubClause).filter(Boolean) : [],
    unplaced: Array.isArray(cl.unplaced) ? cl.unplaced.filter((w) => typeof w === "string") : [],
  };
}

/// Normalizes the top-level LLM response into whatever app.js expects for a
/// `parses/<slug>.js` entry: a single Clause, or `{ conj, clauses }` for a
/// compound sentence. Accepts either shape the prompt in clauseSchema.js
/// describes (a bare Clause, or `{ conj, clauses: Clause[] }`), plus the
/// `{ conj, clauses, clause }` wrapper shape for backward compatibility.
/// Returns null if nothing usable came back.
function normalizeTopLevel(raw) {
  if (!isPlainObject(raw)) return null;
  if (Array.isArray(raw.clauses) && raw.clauses.length >= 2) {
    const clauses = raw.clauses.map(normalizeClause).filter(Boolean);
    if (clauses.length >= 2) {
      return { conj: typeof raw.conj === "string" ? raw.conj : "and", clauses };
    }
  }
  return normalizeClause(raw.clause) || normalizeClause(raw);
}

module.exports = { normalizeTopLevel, normalizeClause };
