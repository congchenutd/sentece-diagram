// Reed-Kellogg sentence diagram generator.
//
// Pipeline: sentence -> tag() -> analyze() -> layout() -> render().
// Each stage has a clean boundary so it can be understood and tested alone.
// The file runs in the browser (drives the UI) and in Node (exports the pure
// functions for the headless test runner).

(function (root) {
  "use strict";

  // ---------------------------------------------------------------------------
  // Constants (no magic numbers scattered through the code)
  // ---------------------------------------------------------------------------

  const FONT_FAMILY = "Georgia, 'Times New Roman', serif";
  const FONT_SIZE = 22; // baseline word size, in px
  const MOD_FONT_SIZE = 17; // modifier / preposition word size

  const WORD_PAD_X = 16; // horizontal padding on each side of a baseline word
  const WORD_LIFT = 9; // gap between a word's baseline and the diagram line
  const LEFT_MARGIN = 30; // x where the baseline starts
  const CANVAS_PAD = 26; // padding added around the content bounds

  const DIVIDER_CROSS = 22; // subject|verb line extends this far above/below baseline
  const DIVIDER_ON = 26; // object line height (sits on top of the baseline)
  const DIVIDER_GAP = 6; // horizontal breathing room around a divider
  const COMPLEMENT_LEAN = 20; // horizontal lean of the subject-complement line

  const MOD_ANGLE_DEG = 60; // slant of a modifier line, measured below horizontal
  const MOD_LEN = 52; // length of a modifier slant line

  const BRANCH_OFFSET = 40; // vertical distance of each compound branch from apex line
  const APEX_RUN = 26; // horizontal run of the diagonal that meets the apex

  const STAND_H = 42; // height of the stand a verbal-as-noun sits on
  const STEP = 9; // size of the notch that marks a gerund's line
  const CLAUSE_GAP = 48; // vertical gap before a subordinate clause's baseline

  const RAD = Math.PI / 180;
  const MOD_COS = Math.cos(MOD_ANGLE_DEG * RAD);
  const MOD_SIN = Math.sin(MOD_ANGLE_DEG * RAD);

  // ---------------------------------------------------------------------------
  // Word lists — used where compromise's part-of-speech tag is unreliable.
  // ---------------------------------------------------------------------------

  const PREPOSITIONS = new Set([
    "about", "above", "across", "after", "against", "along", "among", "around",
    "at", "before", "behind", "below", "beneath", "beside", "between", "beyond",
    "by", "down", "during", "except", "for", "from", "in", "inside", "into",
    "near", "of", "off", "on", "onto", "out", "outside", "over", "past",
    "since", "through", "throughout", "to", "toward", "towards", "under",
    "underneath", "until", "up", "upon", "with", "within", "without",
  ]);

  // Only these join like parts into a compound (compromise tags "to" as a
  // conjunction, so we do NOT trust its tag for this).
  const COORDINATORS = new Set(["and", "or", "nor"]);

  // Verbs that link a subject to a complement rather than take an object.
  const LINKING_VERBS = new Set([
    "am", "is", "are", "was", "were", "be", "been", "being", "become",
    "becomes", "became", "seem", "seems", "seemed", "appear", "appears",
    "appeared", "remain", "remains", "remained", "stay", "stays", "stayed",
    "feel", "feels", "felt", "look", "looks", "looked", "smell", "smells",
    "smelled", "taste", "tastes", "tasted", "sound", "sounds", "sounded",
    "grow", "grows", "grew", "turn", "turns", "turned",
  ]);

  // Helping verbs that precede a main verb; used to pick the real main verb.
  const AUXILIARIES = new Set([
    "am", "is", "are", "was", "were", "be", "been", "being", "do", "does",
    "did", "have", "has", "had", "will", "would", "shall", "should", "can",
    "could", "may", "might", "must",
  ]);

  // Intransitive (mostly motion) verbs: a following infinitive is adverbial
  // (purpose), e.g. "came to help", not a direct object.
  const ADVERBIAL_INF_VERBS = new Set([
    "come", "comes", "came", "go", "goes", "went", "gone", "arrive", "arrives",
    "arrived", "run", "runs", "ran", "wait", "waits", "waited", "stop", "stops",
    "stopped", "pause", "paused", "hurry", "hurried", "travel", "traveled",
    "move", "moves", "moved", "return", "returns", "returned", "leave", "left",
  ]);

  // Common "-ing" words that are ordinary nouns, not participles/gerunds, so
  // they are not mistaken for verb forms (e.g. "tomorrow morning").
  const NON_PARTICIPLE_ING = new Set([
    "morning", "evening", "spring", "ceiling", "king", "ring", "thing",
    "string", "wing", "sibling", "offspring", "meaning", "building", "being",
    "during", "something", "nothing", "everything", "anything", "opening",
    "warning", "meeting", "wedding", "painting",
  ]);

  // Nouns of time that act as adverbs modifying the verb ("left yesterday").
  const TIME_ADVERBS = new Set([
    "today", "tomorrow", "yesterday", "tonight", "tonite",
  ]);

  // Words that introduce clauses. Compromise mis-tags these (e.g. "who" as a
  // preposition, "that" as a determiner), so we rely on these lists instead.
  const SUBORDINATORS = new Set([
    "because", "although", "though", "unless", "whereas", "while", "when",
    "whenever", "wherever", "if", "before", "after", "until", "since", "as",
    "once",
  ]);
  const RELATIVE_PRONOUNS = new Set(["who", "whom", "whose", "which", "that"]);
  const NOUN_CLAUSE_INTRO = new Set([
    "that", "whether", "what", "why", "how", "who", "whom", "whatever",
    "whoever", "where",
  ]);
  // Relative / interrogative pronouns that always act as a noun in their clause.
  const PRONOUN_WORDS = new Set(["who", "whom", "whoever", "whomever"]);

  // ===========================================================================
  // Stage 1 — Tagger: the only code that touches compromise.
  // ===========================================================================

  /// Returns compromise (browser global or Node require). Throws if missing.
  function getNlp() {
    if (typeof root.nlp === "function") return root.nlp;
    if (typeof require === "function") return require("./compromise.min.js");
    throw new Error("compromise (nlp) is not loaded");
  }

  /// Tags a sentence into flat tokens `{ text, normal, tags }`.
  ///
  /// - Parameter sentence: raw user text.
  /// - Returns: `{ tokens, extraSentences }` where `extraSentences` is the count
  ///   of sentences past the first (only the first is diagrammed).
  function tag(sentence) {
    const nlp = getNlp();
    const doc = nlp(String(sentence || ""));
    const sentences = doc.json({ terms: { tags: true, normal: true } });
    if (!sentences.length) return { tokens: [], extraSentences: 0 };

    const terms = sentences[0].terms || [];
    const tokens = terms
      .map((t) => ({
        text: t.text,
        normal: (t.normal || t.text || "").toLowerCase(),
        tags: Array.isArray(t.tags) ? t.tags : Object.keys(t.tags || {}),
      }))
      .filter((t) => t.text && /[a-z0-9]/i.test(t.text));

    return { tokens, extraSentences: Math.max(0, sentences.length - 1) };
  }

  // ===========================================================================
  // Stage 2 — Analyzer: build the grammar model (IR). This is the correctness-
  // critical layer and the main target of the test suite.
  // ===========================================================================

  /// Resolves a token to a single grammatical role, preferring our word lists
  /// over compromise where its tag is known to be weak (prepositions, "to").
  function roleOf(tok) {
    const w = tok.normal;
    const tags = tok.tags;
    const has = (t) => tags.indexOf(t) !== -1;

    if (COORDINATORS.has(w)) return "CONJ";
    if (PRONOUN_WORDS.has(w)) return "NOUN"; // who/whom act as nouns, not preps
    if (TIME_ADVERBS.has(w)) return "ADV";
    if (PREPOSITIONS.has(w)) return "PREP";
    if (has("Preposition")) return "PREP";
    if (has("Verb") || has("Copula")) return "VERB";
    if (has("Determiner") || has("Article")) return "DET";
    if (has("Adverb")) return "ADV";
    if (has("Adjective")) return "ADJ";
    if (has("Noun") || has("Pronoun") || has("ProperNoun")) return "NOUN";
    return "UNKNOWN";
  }

  /// A noun phrase: a head noun plus its single-word modifiers, attached
  /// prepositional phrases, and (for compounds) sibling conjuncts.
  function makeNounPhrase(head) {
    return { head, modifiers: [], preps: [], conjuncts: [], conj: null };
  }

  /// A verbal (infinitive / gerund / participle): a verb form acting as another
  /// part of speech, with its own optional object, adverbs, and prep phrases.
  function makeVerbal(kind, head, marker) {
    return {
      verbalKind: kind, marker: marker || null, head,
      object: null, adverbs: [], preps: [],
    };
  }

  /// Reclassifies "to + verb" as an infinitive so the main SVO parser skips it;
  /// the spans are assembled into verbals afterward. Returns the found spans.
  /// Note: relies on compromise tagging the second word a Verb — when it mis-tags
  /// it (e.g. "to win"), the infinitive is not recognized.
  function markInfinitives(tokens, roles, start, end) {
    const infs = [];
    for (let i = start; i < end - 1; i++) {
      if (roles[i] === "PREP" && tokens[i].normal === "to" && roles[i + 1] === "VERB") {
        roles[i] = "INF_TO";
        roles[i + 1] = "INF_VERB";
        infs.push({ to: i, verb: i + 1 });
      }
    }
    return infs;
  }

  /// Reclassifies an "-ing"/"-ed" word sitting before a real noun as a modifier
  /// (a participle acting as an adjective). This fixes compromise mis-tagging
  /// such words as nouns (e.g. "running" in "the running dog"), which would
  /// otherwise steal the head-noun slot.
  function markParticiples(tokens, roles, start, end) {
    for (let i = start; i < end; i++) {
      if (roles[i] !== "NOUN") continue;
      const w = tokens[i].normal;
      if (!/(?:ing|ed)$/.test(w) || NON_PARTICIPLE_ING.has(w)) continue;
      let j = i + 1;
      while (j < end && (roles[j] === "DET" || roles[j] === "ADJ")) j++;
      if (j < end && roles[j] === "NOUN") roles[i] = "ADJ";
    }
  }

  /// Parses a noun phrase inside tokens[start..end) scanning left-to-right,
  /// marking the tokens it uses in `used`. Handles a single "X and Y" compound.
  /// Stops at a preposition, a verb, or a second bare noun (which begins a new
  /// phrase, e.g. the direct object after an indirect object).
  ///
  /// - Returns: the NounPhrase, or null if no noun head is present.
  function parseNounPhrase(tokens, roles, start, end, used) {
    const pending = []; // {idx, word} determiners/adjectives awaiting a head
    let phrase = null;

    for (let i = start; i < end; i++) {
      if (used[i]) continue;
      const role = roles[i];
      const word = tokens[i].text;

      // A noun phrase ends at a preposition or verb: nouns after those belong to
      // a prepositional phrase or the predicate, not to this phrase.
      if (role === "PREP" || role === "VERB") break;

      if (role === "DET" || role === "ADJ") {
        pending.push({ idx: i, word }); // not consumed until a head claims it
      } else if (role === "NOUN") {
        if (!phrase) {
          phrase = makeNounPhrase(word);
          phrase.modifiers = pending.map((p) => p.word);
          pending.forEach((p) => (used[p.idx] = true));
          pending.length = 0;
          used[i] = true;
        } else {
          // A second bare noun (no coordinator) starts a new phrase; stop and
          // leave it — and any determiners gathered for it — for the next parse.
          break;
        }
      } else if (role === "CONJ" && phrase) {
        // Look ahead for another noun to form a compound subject/object.
        const nextNoun = findNext(tokens, roles, i + 1, end, used, "NOUN");
        if (nextNoun !== -1) {
          const conjMods = [];
          for (let j = i + 1; j < nextNoun; j++) {
            if (!used[j] && (roles[j] === "DET" || roles[j] === "ADJ")) {
              conjMods.push(tokens[j].text);
              used[j] = true;
            }
          }
          const sibling = makeNounPhrase(tokens[nextNoun].text);
          sibling.modifiers = conjMods;
          used[nextNoun] = true;
          used[i] = true;
          if (!phrase.conjuncts.length) phrase.conjuncts.push(clonePhrase(phrase));
          phrase.conjuncts.push(sibling);
          phrase.conj = tokens[i].normal;
        } else {
          break; // coordinator with no following noun ends this phrase
        }
      }
    }
    return phrase;
  }

  function clonePhrase(np) {
    return {
      head: np.head,
      modifiers: np.modifiers.slice(),
      preps: np.preps.slice(),
      conjuncts: [],
      conj: null,
    };
  }

  /// Index of the next token in [from,end) with the given role and not yet used.
  function findNext(tokens, roles, from, end, used, role) {
    for (let i = from; i < end; i++) {
      if (!used[i] && roles[i] === role) return i;
    }
    return -1;
  }

  /// Finds a verb that compromise mis-tagged as a noun. Present-tense verbs that
  /// end in "-s" (barks, runs, sleeps) are often tagged Noun|Plural, so a common
  /// sentence ends up with no verb at all. Heuristic: the first content token
  /// after the (possibly compound) subject noun phrase is the verb.
  ///
  /// - Returns: the token index to treat as the verb, or -1 if none fits.
  function findFallbackVerb(roles, start, end) {
    let i = start;
    while (i < end && (roles[i] === "DET" || roles[i] === "ADJ")) i++;
    if (i >= end || roles[i] !== "NOUN") return -1;
    i++; // past the subject head noun
    while (i < end && roles[i] === "CONJ") {
      let j = i + 1;
      while (j < end && (roles[j] === "DET" || roles[j] === "ADJ")) j++;
      if (j < end && roles[j] === "NOUN") i = j + 1;
      else break;
    }
    if (i < end && (roles[i] === "NOUN" || roles[i] === "UNKNOWN")) return i;
    return -1;
  }

  /// Builds prepositional phrases from any unused PREP tokens, each consuming the
  /// noun phrase that follows it. Returns an array of `{ preposition, object }`.
  function parsePrepPhrases(tokens, roles, start, end, used) {
    const preps = [];
    for (let i = start; i < end; i++) {
      if (used[i] || roles[i] !== "PREP") continue;
      const object = parseNounPhrase(tokens, roles, i + 1, end, used);
      if (object) {
        used[i] = true;
        preps.push({ preposition: tokens[i].text, object });
      }
    }
    return preps;
  }

  /// Parses one clause within tokens[start..end), marking tokens it uses. This
  /// is the reusable core: the top-level sentence and every sub-clause run
  /// through it. Returns a clause object, or null if the span has no main verb.
  function analyzeClause(tokens, roles, start, end, used) {
    const infinitives = markInfinitives(tokens, roles, start, end);
    markParticiples(tokens, roles, start, end);

    // Gerund subject: a leading "-ing" verb with a real verb later heads the
    // subject (e.g. "Reading books is fun"). Consume it and its object now so
    // the main-verb and subject parses below skip it.
    let gerundSubject = null;
    {
      const first = findNext(tokens, roles, start, end, used, "VERB");
      if (first !== -1 && /ing$/.test(tokens[first].normal)) {
        const later = findNext(tokens, roles, first + 1, end, used, "VERB");
        let onlyModsBefore = true;
        for (let i = start; i < first; i++) {
          if (roles[i] !== "DET" && roles[i] !== "ADJ") onlyModsBefore = false;
        }
        if (later !== -1 && onlyModsBefore) {
          for (let i = start; i <= first; i++) used[i] = true;
          gerundSubject = makeVerbal("gerund", tokens[first].text, null);
          const obj = parseNounPhrase(tokens, roles, first + 1, later, used);
          if (obj) gerundSubject.object = obj;
        }
      }
    }

    // --- Main verb: first VERB. The auxiliary starts the verb group and the
    //     group loop below absorbs the main verb ("is running", "has eaten").
    let verbStart = findNext(tokens, roles, start, end, used, "VERB");
    if (verbStart === -1) {
      const fb = findFallbackVerb(roles, start, end);
      if (fb !== -1) {
        roles[fb] = "VERB";
        verbStart = fb;
      }
    }
    if (verbStart === -1) return null;

    // The verb group is the run of adjacent verbs around verbStart. An "-ing"
    // verb is only part of the group after an auxiliary ("is running"); after a
    // full verb it is a gerund/participle ("enjoys reading"), so stop there.
    let verbEnd = verbStart;
    const verbWords = [tokens[verbStart].text];
    used[verbStart] = true;
    while (verbEnd + 1 < end && roles[verbEnd + 1] === "VERB") {
      const nextIng = /ing$/.test(tokens[verbEnd + 1].normal);
      const curAux = AUXILIARIES.has(tokens[verbEnd].normal);
      if (nextIng && !curAux) break;
      verbEnd++;
      verbWords.push(tokens[verbEnd].text);
      used[verbEnd] = true;
    }
    const mainVerbNormal = tokens[verbEnd].normal;

    // --- Subject: the noun phrase before the verb group.
    let subject =
      parseNounPhrase(tokens, roles, start, verbStart, used) || makeNounPhrase("(subject)");

    // --- Verb phrase, with adverbs, a possible compound verb, and later an
    //     indirect object / prepositional phrases.
    const verb = {
      head: verbWords.join(" "),
      adverbs: [],
      preps: [],
      conjuncts: [],
      conj: null,
      indirectObject: null,
    };
    for (let i = verbStart; i < end; i++) {
      if (!used[i] && roles[i] === "ADV") {
        verb.adverbs.push(tokens[i].text);
        used[i] = true;
      }
    }
    const conjAfterVerb = findNext(tokens, roles, verbEnd + 1, end, used, "CONJ");
    if (conjAfterVerb !== -1) {
      const secondVerb = findNext(tokens, roles, conjAfterVerb + 1, end, used, "VERB");
      if (secondVerb !== -1 && secondVerb - conjAfterVerb <= 2) {
        used[conjAfterVerb] = true;
        used[secondVerb] = true;
        verb.conjuncts = [{ head: verb.head }, { head: tokens[secondVerb].text }];
        verb.conj = tokens[conjAfterVerb].normal;
      }
    }

    // --- Infinitive verbals: consume "to + verb (+ object)" now, so the main
    //     complement parse below does not steal an infinitive's object. Their
    //     grammatical role (subject / object / adverbial) is assigned later.
    const infVerbals = [];
    for (const inf of infinitives) {
      used[inf.to] = true;
      used[inf.verb] = true;
      const v = makeVerbal("infinitive", tokens[inf.verb].text, tokens[inf.to].text);
      const obj = parseNounPhrase(tokens, roles, inf.verb + 1, end, used);
      if (obj) v.object = obj;
      infVerbals.push({ v, before: inf.to < verbStart });
    }

    // Gerund object: an "-ing" verb after the main verb acts as a noun object
    // (e.g. "enjoys reading books"). Consume it before the complement parse.
    let gerundObject = null;
    for (let i = verbEnd + 1; i < end; i++) {
      if (!used[i] && roles[i] === "VERB" && /ing$/.test(tokens[i].normal)) {
        used[i] = true;
        gerundObject = makeVerbal("gerund", tokens[i].text, null);
        const obj = parseNounPhrase(tokens, roles, i + 1, end, used);
        if (obj) gerundObject.object = obj;
        break;
      }
    }

    // --- Complement: subject complement (linking verb), or object(s).
    const linking = LINKING_VERBS.has(mainVerbNormal);
    let complement = null;
    if (linking) {
      const adj = findNext(tokens, roles, verbEnd + 1, end, used, "ADJ");
      const noun = findNext(tokens, roles, verbEnd + 1, end, used, "NOUN");
      if (adj !== -1 && (noun === -1 || adj < noun)) {
        used[adj] = true;
        complement = { kind: "subjectComplement", word: tokens[adj].text };
      } else if (noun !== -1) {
        const np = parseNounPhrase(tokens, roles, verbEnd + 1, end, used);
        complement = { kind: "subjectComplement", np };
      }
    } else {
      const np1 = parseNounPhrase(tokens, roles, verbEnd + 1, end, used);
      if (np1) {
        // Indirect object: a second bare noun phrase (no preposition between)
        // means the first is the indirect object and the second the direct one.
        const np2 = parseNounPhrase(tokens, roles, verbEnd + 1, end, used);
        if (np2) {
          verb.indirectObject = np1;
          complement = { kind: "object", np: np2 };
        } else {
          complement = { kind: "object", np: np1 };
        }
      }
    }

    // --- Prepositional phrases: attach to the object if one exists, else verb.
    const preps = parsePrepPhrases(tokens, roles, verbEnd + 1, end, used);
    if (preps.length) {
      if (complement && complement.np) complement.np.preps.push(...preps);
      else verb.preps.push(...preps);
    }
    // A prep phrase can also modify the subject ("the man in the hat left").
    const subjPreps = parsePrepPhrases(tokens, roles, start, verbStart, used);
    if (subjPreps.length) subject.preps.push(...subjPreps);

    // --- Attach infinitives: subject slot (if empty), else the object slot (if
    //     empty), else adverbial under the verb.
    // --- Attach verbals: gerund/infinitive subject (if the slot is empty),
    //     then object (if empty), else adverbial under the verb.
    verb.verbals = [];
    if (gerundSubject && subject.head === "(subject)") subject = gerundSubject;
    if (gerundObject && !complement) complement = { kind: "object", verbal: gerundObject };
    for (const iv of infVerbals) {
      if (iv.before && subject.head === "(subject)") subject = iv.v;
      else if (!complement && !ADVERBIAL_INF_VERBS.has(mainVerbNormal)) {
        complement = { kind: "object", verbal: iv.v };
      } else verb.verbals.push(iv.v);
    }

    return { subject, verb, complement };
  }

  /// Turns tagged tokens into a Clause. Assumes a single declarative sentence.
  ///
  /// - Returns: `{ clause }` on success, or `{ error }` when no main verb exists.
  function analyze(tokens) {
    if (!tokens.length) return { error: "empty" };
    const roles = tokens.map(roleOf);
    const used = tokens.map(() => false);

    const clause = analyzeWithClauses(tokens, roles, 0, tokens.length, used, 0);
    if (!clause) return { error: "no-verb" };

    // Anything left over is reported, not silently dropped.
    const unplaced = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!used[i]) unplaced.push(tokens[i].text);
    }
    clause.unplaced = unplaced;

    return { clause };
  }

  /// True if the nearest earlier token in [start,i) is a noun.
  function beforeIsRole(tokens, roles, start, i, role) {
    for (let j = i - 1; j >= start; j--) {
      if (roles[j] === "DET" || roles[j] === "ADJ") continue;
      return roles[j] === role;
    }
    return false;
  }

  /// Index of the nearest noun before i (the antecedent of a relative clause).
  function nounBefore(roles, start, i) {
    for (let j = i - 1; j >= start; j--) if (roles[j] === "NOUN") return j;
    return -1;
  }

  /// Finds the first (outermost) subordinate clause in [start,end): a relative
  /// clause after a noun, a noun clause after a verb, or an adverb clause after
  /// a subordinator. Returns `{ type, connector, s, e, antecedent }` or null.
  function detectSubClause(tokens, roles, start, end, used) {
    for (let i = start; i < end; i++) {
      if (used[i]) continue;
      const w = tokens[i].normal;
      const hasVerbAfter = findNext(tokens, roles, i + 1, end, used, "VERB") !== -1;

      if (RELATIVE_PRONOUNS.has(w) && beforeIsRole(tokens, roles, start, i, "NOUN") &&
          hasVerbAfter) {
        const relVerb = findNext(tokens, roles, i + 1, end, used, "VERB");
        const after = findNext(tokens, roles, relVerb + 1, end, used, "VERB");
        return {
          type: "relative", connector: i, s: i,
          e: after !== -1 ? after : end, antecedent: nounBefore(roles, start, i),
        };
      }
      if (NOUN_CLAUSE_INTRO.has(w) && beforeIsRole(tokens, roles, start, i, "VERB") &&
          hasVerbAfter) {
        return { type: "noun", connector: i, s: i, e: end };
      }
      if (SUBORDINATORS.has(w) && i > start && hasVerbAfter) {
        return { type: "adverb", connector: i, s: i, e: end };
      }
    }
    return null;
  }

  /// Parses a span, peeling off one subordinate clause at a time and recursing.
  /// Attaches each sub-clause to the main clause it modifies.
  function analyzeWithClauses(tokens, roles, start, end, used, depth) {
    const sub = depth < 4 ? detectSubClause(tokens, roles, start, end, used) : null;
    if (!sub) return analyzeClause(tokens, roles, start, end, used);

    // Hide the sub-clause span from the main parse, then parse the main clause
    // (which may itself contain further sub-clauses).
    for (let i = sub.s; i < sub.e; i++) used[i] = true;
    const main = analyzeWithClauses(tokens, roles, start, end, used, depth + 1);
    if (!main) return null;

    // Parse the sub-clause on its own. The relative pronoun stays (it is the
    // clause's subject/object); a subordinator or "that" is only a connector.
    const subStart = sub.type === "relative" ? sub.s : sub.s + 1;
    if (sub.type === "relative") roles[sub.connector] = "NOUN";
    const subUsed = tokens.map(() => true);
    for (let i = subStart; i < sub.e; i++) subUsed[i] = false;
    const subClause = analyzeWithClauses(tokens, roles, subStart, sub.e, subUsed, depth + 1);

    // Reflect what the sub-clause actually placed back into the shared `used`,
    // so leftover words are still reported. The connector itself is shown.
    for (let i = subStart; i < sub.e; i++) used[i] = subUsed[i];
    used[sub.connector] = true;

    const node = { relation: sub.type, connector: tokens[sub.connector].text, clause: subClause };
    if (sub.type === "adverb") {
      (main.adverbClauses = main.adverbClauses || []).push(node);
    } else if (sub.type === "relative") {
      node.antecedent = sub.antecedent;
      (main.relativeClauses = main.relativeClauses || []).push(node);
    } else {
      // Noun clause: fill the object slot if empty, else the subject slot.
      if (!main.complement) main.complement = { kind: "nounClause", clause: subClause, connector: node.connector };
      else if (main.subject.head === "(subject)") main.subject = { nounClause: subClause, connector: node.connector };
      else (main.adverbClauses = main.adverbClauses || []).push(node);
    }
    return main;
  }

  // ===========================================================================
  // Stage 3 — Reed-Kellogg layout: turn the IR into positioned primitives (pure
  // geometry) drawn in the classic style — a horizontal baseline, dividers that
  // cross/sit-on/lean-off it, slanted modifiers, and prepositional phrases
  // hanging on stems. Primitives: { kind:"line", x1,y1,x2,y2, dashed } and
  // { kind:"text", x,y, text, size, anchor, angle, pos } (`pos` drives color).
  //
  // Every grammatical unit (a noun phrase, a verb, a verbal, a compound) is
  // built bottom-up into a `{ width, draw(cv, centerX, baseY) }` block: its
  // width is computed from its own dependents before anything is drawn, so a
  // parent can center its children without them ever overlapping — this
  // measure-then-place approach is the fix for the earlier hand-rolled version,
  // where dependents were placed at fixed offsets and could collide or spread
  // out unnecessarily.
  // ===========================================================================

  const BASE_Y = 0; // local baseline y; the canvas bounds grow to fit whatever is drawn
  const DEP_GAP = 16; // horizontal gap between sibling dependents in a row
  const PHRASE_DX = 26; // horizontal run of a prepositional/indirect-object stem
  const PHRASE_DY = 38; // vertical drop of that stem
  const PHRASE_TAIL = 14; // flat lead-in before the object's own slot
  const PHRASE_MARGIN = 10; // breathing room after a phrase leg's content

  /// Builds a text measurer. In the browser it uses a canvas; in Node it falls
  /// back to a per-character estimate (enough for the structural tests).
  function makeMeasurer() {
    if (typeof document !== "undefined" && document.createElement) {
      const ctx = document.createElement("canvas").getContext("2d");
      return (text, size) => {
        ctx.font = (size || FONT_SIZE) + "px " + FONT_FAMILY;
        return ctx.measureText(text).width;
      };
    }
    return (text, size) => String(text).length * (size || FONT_SIZE) * 0.5;
  }

  /// Accumulates primitives and tracks the drawn bounds for canvas sizing. Bound
  /// growth for text accounts for rotation, so slanted modifier/preposition
  /// labels never get clipped or silently overlap a neighbor.
  function makeCanvas() {
    const prims = [];
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const grow = (x, y) => {
      if (x < b.minX) b.minX = x;
      if (y < b.minY) b.minY = y;
      if (x > b.maxX) b.maxX = x;
      if (y > b.maxY) b.maxY = y;
    };
    return {
      prims,
      bounds: b,
      line(x1, y1, x2, y2, dashed) {
        prims.push({ kind: "line", x1, y1, x2, y2, dashed: !!dashed });
        grow(x1, y1);
        grow(x2, y2);
      },
      text(x, y, text, size, anchor, angle, pos) {
        size = size || FONT_SIZE;
        angle = angle || 0;
        anchor = anchor || "middle";
        prims.push({ kind: "text", x, y, text, size, anchor, angle, pos: pos || null });
        const w = String(text).length * size * 0.58;
        const h = size;
        const x0 = anchor === "start" ? 0 : anchor === "end" ? -w : -w / 2;
        const x1b = x0 + w;
        const y0 = -h;
        const y1b = 0.25 * h;
        const rad = angle * RAD;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        for (const cx of [x0, x1b]) {
          for (const cy of [y0, y1b]) grow(x + cx * cos - cy * sin, y + cx * sin + cy * cos);
        }
      },
    };
  }

  /// A dependent leg that hangs as a short slanted tick directly under its head
  /// (an article, adjective, or adverb). Symmetric: its anchor is centered in
  /// its own slot.
  function buildModifierLeg(measure, word, pos) {
    const run = MOD_LEN * MOD_COS;
    const labelFoot = measure(word, MOD_FONT_SIZE) * MOD_COS;
    const width = Math.max(run, labelFoot) + DEP_GAP;
    return {
      width,
      draw(cv, x, baseY) {
        const anchorX = x + (width - DEP_GAP - run) / 2;
        const ex = anchorX + run;
        const ey = baseY + MOD_LEN * MOD_SIN;
        cv.line(anchorX, baseY, ex, ey);
        // The word rests on top of the line: baseline on the line, nudged to the
        // upper side so the line does not strike through the glyphs.
        const along = 5;
        const lift = 3;
        cv.text(
          anchorX + along * MOD_COS + lift * MOD_SIN, baseY + along * MOD_SIN - lift * MOD_COS,
          word, MOD_FONT_SIZE, "start", MOD_ANGLE_DEG, pos);
      },
    };
  }

  /// A row of sibling dependent legs (modifiers and/or phrases), laid out left
  /// to right and centered under the head they belong to. Each leg already
  /// knows its own width (including whatever it recursively contains), so
  /// siblings never overlap.
  function buildDependentsRow(legs) {
    if (!legs.length) return { width: 0, draw() {} };
    const width = legs.reduce((a, l) => a + l.width, 0) + DEP_GAP * (legs.length - 1);
    return {
      width,
      draw(cv, centerX, baseY) {
        let x = centerX - width / 2;
        for (const leg of legs) {
          leg.draw(cv, x, baseY);
          x += leg.width + DEP_GAP;
        }
      },
    };
  }

  /// A stem leg: a slanted line down from (x, baseY), then a horizontal line
  /// carrying an object noun phrase (recursively laid out). Used for both
  /// prepositional phrases (with a preposition label) and indirect objects
  /// (without one). Asymmetric — it grows rightward from its own left edge.
  function buildStemLeg(measure, object, subs, prepositionLabel) {
    const objUnit = buildNoun(measure, object, subs);
    const width = PHRASE_DX + PHRASE_TAIL + objUnit.width + PHRASE_MARGIN;
    return {
      width,
      draw(cv, x, baseY) {
        const jointX = x + PHRASE_DX;
        const jointY = baseY + PHRASE_DY;
        cv.line(x, baseY, jointX, jointY);
        if (prepositionLabel) {
          const angleDeg = Math.atan2(PHRASE_DY, PHRASE_DX) / RAD;
          const rad = angleDeg * RAD;
          const along = 6;
          const lift = 3;
          cv.text(
            x + along * Math.cos(rad) + lift * Math.sin(rad),
            baseY + along * Math.sin(rad) - lift * Math.cos(rad),
            prepositionLabel, MOD_FONT_SIZE, "start", angleDeg, "preposition");
        }
        const lineEnd = jointX + PHRASE_TAIL + objUnit.width;
        cv.line(jointX, jointY, lineEnd, jointY);
        objUnit.draw(cv, jointX + PHRASE_TAIL + objUnit.width / 2, jointY);
      },
    };
  }

  function buildPrepLeg(measure, prep, subs) {
    return buildStemLeg(measure, prep.object, subs, prep.preposition);
  }

  /// A verbal drawn on its own horizontal line: its label (with a gerund notch
  /// if applicable), its own adverbs/preps below, and — past a small divider —
  /// its object. Shared by adverbial-verbal legs and verbal-as-noun pedestals.
  function buildVerbalUnit(measure, v, subs) {
    const label = (v.marker ? v.marker + " " : "") + v.head;
    const headW = measure(label, FONT_SIZE) + 2 * WORD_PAD_X;
    const legs = [];
    for (const a of v.adverbs || []) legs.push(buildModifierLeg(measure, a, "adverb"));
    for (const p of v.preps || []) legs.push(buildPrepLeg(measure, p, subs));
    const deps = buildDependentsRow(legs);
    const selfW = Math.max(headW, deps.width);
    const objUnit = v.object ? buildNoun(measure, v.object, subs) : null;
    const width = selfW + (objUnit ? 2 * DIVIDER_GAP + objUnit.width : 0);
    return {
      width,
      selfW,
      draw(cv, leftX, lineY) {
        const labelCenter = leftX + selfW / 2;
        if (v.verbalKind === "gerund") {
          cv.line(leftX, lineY, leftX + STEP, lineY - STEP);
          cv.line(leftX + STEP, lineY - STEP, leftX + 2 * STEP, lineY - STEP);
          cv.line(leftX + 2 * STEP, lineY - STEP, leftX + 2 * STEP, lineY);
        }
        cv.line(leftX, lineY, leftX + selfW, lineY);
        cv.text(labelCenter, lineY - WORD_LIFT, label, FONT_SIZE, "middle", 0, "verb");
        deps.draw(cv, labelCenter, lineY);
        if (objUnit) {
          const dividerX = leftX + selfW + DIVIDER_GAP;
          cv.line(dividerX, lineY - DIVIDER_ON, dividerX, lineY);
          objUnit.draw(cv, dividerX + DIVIDER_GAP + objUnit.width / 2, lineY);
        }
      },
    };
  }

  /// An adverbial verbal ("came to help"): hangs below its head on a plain
  /// vertical stem, its own line drawn at the bottom of the stem.
  function buildVerbalLeg(measure, v, subs) {
    const vUnit = buildVerbalUnit(measure, v, subs);
    return {
      width: vUnit.width,
      draw(cv, x, baseY) {
        const centerX = x + vUnit.width / 2;
        const lineY = baseY + STAND_H;
        cv.line(centerX, baseY, centerX, lineY);
        vUnit.draw(cv, x, lineY);
      },
    };
  }

  /// A verbal acting as a noun (gerund/infinitive subject or object): its line
  /// rises on a pedestal from the slot it occupies.
  function buildVerbalNounUnit(measure, v, subs) {
    const vUnit = buildVerbalUnit(measure, v, subs);
    const width = vUnit.width + 2 * WORD_PAD_X;
    return {
      width,
      draw(cv, centerX, baseY) {
        const platY = baseY - STAND_H;
        cv.line(centerX, baseY, centerX, platY);
        vUnit.draw(cv, centerX - vUnit.width / 2, platY);
      },
    };
  }

  /// A short baseline segment standing in a slot for a clause that is drawn
  /// separately, below, and joined by a connector. Records its own drawn
  /// center into `entry.anchorX` so the caller can connect to it afterward.
  function buildClauseStandUnit(entry) {
    const width = 54;
    return {
      width,
      draw(cv, centerX, baseY) {
        cv.line(centerX - width / 2, baseY, centerX + width / 2, baseY);
        entry.anchorX = centerX;
      },
    };
  }

  /// A plain noun/adjective slot: a baseline segment carrying the head word,
  /// with its modifiers and prepositional phrases hanging below it in one row.
  function buildNounUnit(measure, np, subs, posOverride) {
    const headLabel = (np && np.head) || "?";
    const headW = measure(headLabel, FONT_SIZE) + 2 * WORD_PAD_X;
    const legs = [];
    for (const m of (np && np.modifiers) || []) legs.push(buildModifierLeg(measure, m, posOfMod(m)));
    for (const p of (np && np.preps) || []) legs.push(buildPrepLeg(measure, p, subs));
    const deps = buildDependentsRow(legs);
    const width = Math.max(headW, deps.width);
    return {
      width,
      draw(cv, centerX, baseY) {
        cv.line(centerX - width / 2, baseY, centerX + width / 2, baseY);
        cv.text(centerX, baseY - WORD_LIFT, headLabel, FONT_SIZE, "middle", 0, posOverride || posOfNoun(headLabel));
        deps.draw(cv, centerX, baseY);
      },
    };
  }

  /// A compound slot (two or more conjuncts) as stacked branches meeting at an
  /// apex, joined by a dashed line bearing the coordinator. `apexSide` is
  /// "right" for a compound subject, "left" otherwise.
  function buildCompoundUnit(measure, conjuncts, conj, apexSide, subs, posOverride) {
    const branches = conjuncts.map((c) => buildNounUnit(measure, c, subs, posOverride));
    const branchW = Math.max(...branches.map((b) => b.width));
    const width = branchW + APEX_RUN;
    const n = branches.length;
    const first = -((n - 1) / 2);
    return {
      width,
      draw(cv, centerX, baseY) {
        const apexX = apexSide === "right" ? centerX + width / 2 : centerX - width / 2;
        const branchLeft = apexSide === "right" ? centerX - width / 2 : centerX - width / 2 + APEX_RUN;
        const branchRight = branchLeft + branchW;
        branches.forEach((b, i) => {
          const by = baseY + (first + i) * BRANCH_OFFSET;
          cv.line(branchLeft, by, branchRight, by);
          const near = apexSide === "right" ? branchRight : branchLeft;
          cv.line(near, by, apexX, baseY);
          b.draw(cv, (branchLeft + branchRight) / 2, by);
        });
        const topY = baseY + first * BRANCH_OFFSET;
        const botY = baseY + (first + n - 1) * BRANCH_OFFSET;
        const openX = apexSide === "right" ? branchLeft : branchRight;
        cv.line(openX, topY, openX, botY, true);
        if (conj) {
          cv.text(
            apexSide === "right" ? openX - 6 : openX + 6, baseY + MOD_FONT_SIZE * 0.35,
            conj, MOD_FONT_SIZE, apexSide === "right" ? "end" : "start", 0, "conjunction");
        }
      },
    };
  }

  /// Dispatches a noun slot to the right unit builder: a subordinate noun
  /// clause (on a stand, drawn separately below), a verbal acting as a noun, a
  /// compound (conjuncts), or a plain noun phrase. `subs` collects subordinate
  /// clauses discovered anywhere in the tree so the caller can draw them below.
  /// `apexSide` only matters for a compound: "right" opens the fork toward a
  /// following verb (used for the subject slot), "left" otherwise.
  function buildNoun(measure, np, subs, apexSide) {
    if (!np) return buildNounUnit(measure, null, subs);
    if (np.nounClause) {
      const entry = { clause: np.nounClause, connector: np.connector, relation: "noun", anchorX: null };
      subs.push(entry);
      return buildClauseStandUnit(entry);
    }
    if (np.verbalKind) return buildVerbalNounUnit(measure, np, subs);
    if (np.conjuncts && np.conjuncts.length) {
      return buildCompoundUnit(measure, np.conjuncts, np.conj, apexSide || "left", subs);
    }
    return buildNounUnit(measure, np, subs);
  }

  /// Builds the verb's own slot: its head word plus indirect object, adverbs,
  /// prepositional phrases, and adverbial verbals hanging below it in one row —
  /// or, for a compound verb, a stacked-branch unit.
  function buildVerbUnit(measure, verb, subs) {
    if (verb.conjuncts && verb.conjuncts.length) {
      const conjNPs = verb.conjuncts.map((c) => ({ head: c.head, modifiers: [], preps: [] }));
      return buildCompoundUnit(measure, conjNPs, verb.conj, "left", subs, "verb");
    }
    const label = verb.head || "(verb)";
    const headW = measure(label, FONT_SIZE) + 2 * WORD_PAD_X;
    const legs = [];
    if (verb.indirectObject) legs.push(buildStemLeg(measure, verb.indirectObject, subs, null));
    for (const a of verb.adverbs || []) legs.push(buildModifierLeg(measure, a, "adverb"));
    for (const p of verb.preps || []) legs.push(buildPrepLeg(measure, p, subs));
    for (const v of verb.verbals || []) legs.push(buildVerbalLeg(measure, v, subs));
    const deps = buildDependentsRow(legs);
    const width = Math.max(headW, deps.width);
    return {
      width,
      draw(cv, centerX, baseY) {
        cv.line(centerX - width / 2, baseY, centerX + width / 2, baseY);
        cv.text(centerX, baseY - WORD_LIFT, label, FONT_SIZE, "middle", 0, "verb");
        deps.draw(cv, centerX, baseY);
      },
    };
  }

  /// Builds one clause's subject | verb (| complement) baseline. Subordinate
  /// clauses discovered anywhere inside (noun/adverb/relative) are collected in
  /// the returned `subs`, to be laid out and connected by the caller.
  function buildClause(measure, cl) {
    const subs = [];

    let subjectUnit;
    if (cl.subject && cl.subject.nounClause) {
      const entry = { clause: cl.subject.nounClause, connector: cl.subject.connector, relation: "noun", anchorX: null };
      subs.push(entry);
      subjectUnit = buildClauseStandUnit(entry);
    } else {
      subjectUnit = buildNoun(measure, cl.subject, subs, "right");
    }

    const verbUnit = buildVerbUnit(measure, cl.verb, subs);

    let complementUnit = null;
    let complementKind = null;
    const cm = cl.complement;
    if (cm && (cm.kind === "object" || cm.kind === "nounClause")) {
      complementKind = "object";
      if (cm.kind === "nounClause") {
        const entry = { clause: cm.clause, connector: cm.connector, relation: "noun", anchorX: null };
        subs.push(entry);
        complementUnit = buildClauseStandUnit(entry);
      } else if (cm.verbal) {
        complementUnit = buildVerbalNounUnit(measure, cm.verbal, subs);
      } else {
        complementUnit = buildNoun(measure, cm.np, subs);
      }
    } else if (cm && cm.kind === "subjectComplement") {
      complementKind = "subjectComplement";
      complementUnit = cm.np
        ? buildNoun(measure, cm.np, subs)
        : buildNounUnit(measure, { head: cm.word || "?", modifiers: [], preps: [] }, subs, "adjective");
    }

    for (const rc of cl.relativeClauses || []) {
      subs.push({ clause: rc.clause, connector: null, relation: "relative", anchorAfterSubject: true });
    }
    for (const ac of cl.adverbClauses || []) {
      subs.push({ clause: ac.clause, connector: ac.connector, relation: "adverb" });
    }

    const complementGap = complementKind === "object" ? 2 * DIVIDER_GAP : DIVIDER_GAP;
    const width = subjectUnit.width + 2 * DIVIDER_GAP + verbUnit.width
      + (complementUnit ? complementGap + complementUnit.width : 0);

    return {
      width,
      subs,
      draw(cv, leftX, baseY) {
        let x = leftX;
        const subjCenter = x + subjectUnit.width / 2;
        subjectUnit.draw(cv, subjCenter, baseY);
        x += subjectUnit.width + DIVIDER_GAP;
        const verbDividerX = x;
        cv.line(x, baseY - DIVIDER_CROSS, x, baseY + DIVIDER_CROSS);
        x += DIVIDER_GAP;
        const verbCenter = x + verbUnit.width / 2;
        verbUnit.draw(cv, verbCenter, baseY);
        x += verbUnit.width;

        if (complementUnit) {
          if (complementKind === "object") {
            x += DIVIDER_GAP;
            cv.line(x, baseY - DIVIDER_ON, x, baseY);
            x += DIVIDER_GAP;
          } else {
            x += DIVIDER_GAP;
            cv.line(x, baseY, x - COMPLEMENT_LEAN, baseY - DIVIDER_ON);
          }
          complementUnit.draw(cv, x + complementUnit.width / 2, baseY);
        }

        for (const s of subs) if (s.anchorAfterSubject) s.anchorX = subjCenter;
        return { verbDividerX, subjCenter };
      },
    };
  }

  /// Copies another laid-out diagram's primitives into `cv`, shifted by (dx,dy).
  function mergeTranslated(cv, laidOut, dx, dy) {
    for (const p of laidOut.prims) {
      if (p.kind === "line") cv.line(p.x1 + dx, p.y1 + dy, p.x2 + dx, p.y2 + dy, p.dashed);
      else cv.text(p.x + dx, p.y + dy, p.text, p.size, p.anchor, p.angle, p.pos);
    }
  }

  /// Lays out one clause and every subordinate clause reachable from it, each
  /// on its own baseline below and joined by a dashed connector: an adverb
  /// clause aligns verb-under-verb with the subordinator written on the dash;
  /// a relative/noun clause hangs under its anchor with the connector alongside.
  /// Returns `{ prims, viewBox, verbDividerX }`.
  function rkLayoutClause(clause, measure) {
    const cv = makeCanvas();
    const built = buildClause(measure, clause);
    const drawn = built.draw(cv, LEFT_MARGIN, BASE_Y);

    for (const s of built.subs) {
      if (!s.clause) continue;
      const laid = rkLayoutClause(s.clause, measure);
      const belowY = cv.bounds.maxY + CLAUSE_GAP;
      let connX, dx, topY;
      if (s.relation === "adverb") {
        dx = drawn.verbDividerX - laid.verbDividerX;
        connX = drawn.verbDividerX;
        topY = BASE_Y + DIVIDER_CROSS;
      } else {
        const anchorX = s.anchorX != null ? s.anchorX : drawn.subjCenter;
        dx = anchorX - (laid.viewBox.x + laid.viewBox.w / 2);
        connX = anchorX;
        topY = BASE_Y;
      }
      mergeTranslated(cv, laid, dx, belowY - BASE_Y);
      const botY = belowY - (s.relation === "adverb" ? DIVIDER_CROSS : 0);
      cv.line(connX, topY, connX, botY, true);
      if (s.connector) {
        if (s.relation === "adverb") {
          cv.text(connX - 2, (topY + botY) / 2, s.connector, MOD_FONT_SIZE, "middle", -90, "conjunction");
        } else {
          cv.text(connX + 8, (topY + botY) / 2, s.connector, MOD_FONT_SIZE, "start", 0, "conjunction");
        }
      }
    }

    const b = cv.bounds;
    const vb = {
      x: b.minX - CANVAS_PAD, y: b.minY - CANVAS_PAD,
      w: b.maxX - b.minX + 2 * CANVAS_PAD, h: b.maxY - b.minY + 2 * CANVAS_PAD,
    };
    return { prims: cv.prims, viewBox: vb, verbDividerX: drawn.verbDividerX };
  }

  /// Lays out a compound sentence: each independent clause on its own stacked
  /// baseline, connected verb-to-verb by a stepped dashed line bearing the
  /// coordinator.
  function rkLayoutCompound(sentence, measure) {
    const cv = makeCanvas();
    let dy = 0;
    let prevPoint = null;
    for (const cl of sentence.clauses) {
      const laid = rkLayoutClause(cl, measure);
      const shiftX = LEFT_MARGIN - laid.viewBox.x;
      const shiftY = dy - laid.viewBox.y;
      mergeTranslated(cv, laid, shiftX, shiftY);
      const point = { x: laid.verbDividerX + shiftX, y: BASE_Y + shiftY };
      if (prevPoint) {
        const midY = (prevPoint.y + point.y) / 2;
        cv.line(prevPoint.x, prevPoint.y, prevPoint.x, midY, true);
        cv.line(prevPoint.x, midY, point.x, midY, true);
        cv.line(point.x, midY, point.x, point.y, true);
        cv.text((prevPoint.x + point.x) / 2, midY - 6, sentence.conj || "and", MOD_FONT_SIZE, "middle", 0, "conjunction");
      }
      prevPoint = point;
      dy += laid.viewBox.h + CLAUSE_GAP;
    }
    const b = cv.bounds;
    const vb = {
      x: b.minX - CANVAS_PAD, y: b.minY - CANVAS_PAD,
      w: b.maxX - b.minX + 2 * CANVAS_PAD, h: b.maxY - b.minY + 2 * CANVAS_PAD,
    };
    return { prims: cv.prims, viewBox: vb };
  }

  /// Entry point: lays out a Clause or a CompoundSentence `{conj, clauses}` in
  /// the classic Reed-Kellogg style.
  function rkLayout(topClause, measure) {
    measure = measure || makeMeasurer();
    if (topClause && topClause.clauses && topClause.clauses.length) {
      return rkLayoutCompound(topClause, measure);
    }
    return rkLayoutClause(topClause, measure);
  }

  // ===========================================================================
  // Stage 3b — Graph layout via dagre. The IR becomes a labeled grammar tree
  // (verb at the root; subject / objects / modifiers / phrases / clauses as
  // branches) and dagre — a mature, deterministic layout engine — computes the
  // node and edge positions. This replaces the hand-rolled geometry.
  // ===========================================================================

  const NODE_FONT = 20; // word size inside a node box
  const NODE_PAD_X = 14; // horizontal padding inside a node box
  const NODE_H = 34; // node box height
  const EDGE_FONT = 13; // relation-label size on edges

  /// Returns dagre (browser global or Node require). Throws if missing.
  function getDagre() {
    if (root && root.dagre) return root.dagre;
    if (typeof require === "function") return require("./dagre.min.js");
    throw new Error("dagre is not loaded");
  }

  // Word lists for part-of-speech coloring. A word's grammatical role tells us
  // most of its POS; these disambiguate the two context-sensitive cases —
  // determiner vs adjective (both appear as noun modifiers) and pronoun vs noun
  // (both appear as heads).
  const DETERMINERS = new Set([
    "a", "an", "the", "this", "that", "these", "those", "my", "your", "his",
    "her", "its", "our", "their", "some", "any", "no", "each", "every", "both",
    "either", "neither", "another", "much", "many", "few", "several", "all",
  ]);
  const PRONOUNS = new Set([
    "i", "me", "you", "he", "him", "she", "we", "us", "they", "them", "it",
    "myself", "yourself", "himself", "herself", "itself", "ourselves",
    "themselves", "who", "whom", "whoever", "which", "what", "nothing",
    "something", "someone", "anyone", "anything", "everyone", "everything",
    "nobody", "somebody", "everybody",
  ]);
  const posOfNoun = (w) => (PRONOUNS.has(String(w).toLowerCase()) ? "pronoun" : "noun");
  const posOfMod = (w) => (DETERMINERS.has(String(w).toLowerCase()) ? "determiner" : "adjective");

  /// Builds a dagre graph from a clause: a grammar tree whose nodes are the
  /// sentence's words, each tagged with a part of speech (for color coding).
  /// Prepositions and subordinating/coordinating conjunctions become their own
  /// nodes so they are colored too; edges carry only grammatical-role labels
  /// (subj, obj, is). Returns the graph, ready for `dagre.layout`.
  function clauseToGraph(clause, measure) {
    const dagre = getDagre();
    const g = new dagre.graphlib.Graph({ multigraph: true });
    g.setGraph({ rankdir: "TB", nodesep: 24, ranksep: 48, marginx: 16, marginy: 16 });
    g.setDefaultEdgeLabel(() => ({}));

    let seq = 0;
    const node = (label, pos) => {
      const id = "n" + seq++;
      g.setNode(id, {
        label: label, kind: pos || "noun",
        width: Math.max(measure(label, NODE_FONT) + 2 * NODE_PAD_X, 34), height: NODE_H,
      });
      return id;
    };
    const edge = (a, b, label) => {
      const lab = label || "";
      g.setEdge(a, b, {
        label: lab, width: lab ? measure(lab, EDGE_FONT) + 8 : 0, height: lab ? 16 : 0,
      }, "e" + seq++);
    };

    function addMods(np, id) {
      for (const m of np.modifiers || []) edge(id, node(m, posOfMod(m)), "");
      for (const p of np.participles || []) addVerbal(p, id, "");
      for (const p of np.preps || []) addPrep(p, id);
    }
    function addPrep(p, parent) {
      const pid = node(p.preposition || "prep", "preposition");
      edge(parent, pid, "");
      addNoun(p.object, pid, "");
      return pid;
    }
    function addNoun(np, parent, rel) {
      if (!np) return null;
      if (np.nounClause) return edge(parent, addClause(np.nounClause), np.connector || rel);
      if (np.verbalKind) return addVerbal(np, parent, rel);
      if (np.conjuncts && np.conjuncts.length) {
        const conjId = node(np.conj || "and", "conjunction");
        edge(parent, conjId, rel);
        for (const cj of np.conjuncts) {
          const ci = node(cj.head, posOfNoun(cj.head));
          edge(conjId, ci, "");
          addMods(cj, ci);
        }
        return conjId;
      }
      const id = node(np.head, posOfNoun(np.head));
      edge(parent, id, rel);
      addMods(np, id);
      return id;
    }
    function addVerbal(v, parent, rel) {
      const id = node((v.marker ? v.marker + " " : "") + v.head, "verb");
      edge(parent, id, rel);
      for (const a of v.adverbs || []) edge(id, node(a, "adverb"), "");
      for (const p of v.preps || []) addPrep(p, id);
      if (v.object) addNoun(v.object, id, "obj");
      return id;
    }
    function addClause(cl) {
      const v = node(cl.verb.head || "(verb)", "verb");
      let subjId = null;
      if (cl.subject) {
        if (cl.subject.nounClause) {
          edge(v, addClause(cl.subject.nounClause), cl.subject.connector || "subj");
        } else {
          subjId = addNoun(cl.subject, v, "subj");
        }
      }
      // Children are added in reading order (subject · indirect object · object ·
      // prepositional phrases · adverbs · …) because dagre keeps siblings in
      // roughly their insertion order — so "presented the findings to the client"
      // reads object-then-phrase, not phrase-then-object.
      if (cl.verb.indirectObject) addNoun(cl.verb.indirectObject, v, "to");
      const cm = cl.complement;
      if (cm && cm.kind === "object" && cm.np) addNoun(cm.np, v, "obj");
      else if (cm && cm.kind === "object" && cm.verbal) addVerbal(cm.verbal, v, "obj");
      else if (cm && cm.kind === "subjectComplement" && cm.np) addNoun(cm.np, v, "is");
      else if (cm && cm.kind === "subjectComplement" && cm.word) {
        edge(v, node(cm.word, "adjective"), "is");
      } else if (cm && cm.kind === "nounClause" && cm.clause) {
        edge(v, addClause(cm.clause), cm.connector || "obj");
      }
      for (const p of cl.verb.preps || []) addPrep(p, v);
      for (const a of cl.verb.adverbs || []) edge(v, node(a, "adverb"), "");
      for (const vb of cl.verb.verbals || []) addVerbal(vb, v, "");
      for (let k = 1; k < (cl.verb.conjuncts || []).length; k++) {
        edge(v, node(cl.verb.conjuncts[k].head, "verb"), cl.verb.conj || "and");
      }
      for (const ac of cl.adverbClauses || []) {
        const subId = node(ac.connector || "because", "conjunction");
        edge(v, subId, "");
        edge(subId, addClause(ac.clause), "");
      }
      for (const rc of cl.relativeClauses || []) {
        edge(subjId || v, addClause(rc.clause), "");
      }
      return v;
    }

    // A compound sentence ({ conj, clauses }) joins independent clauses under a
    // shared coordinating-conjunction node; a plain clause is drawn on its own.
    if (clause.clauses && clause.clauses.length) {
      const conjId = node(clause.conj || "and", "conjunction");
      for (const cl of clause.clauses) edge(conjId, addClause(cl), "");
    } else {
      addClause(clause);
    }
    return g;
  }

  /// Lays a clause out as a grammar tree with dagre.
  /// Returns `{ viewBox, nodes, edges }`.
  function graphLayout(clause, measure) {
    measure = measure || makeMeasurer();
    const dagre = getDagre();
    const g = clauseToGraph(clause, measure);
    dagre.layout(g);
    const nodes = g.nodes().map((id) => {
      const n = g.node(id);
      return { label: n.label, kind: n.kind, x: n.x, y: n.y, width: n.width, height: n.height };
    });
    const edges = g.edges().map((e) => {
      const ed = g.edge(e);
      return { points: ed.points || [], label: ed.label, x: ed.x, y: ed.y };
    });
    const gg = g.graph();
    return { viewBox: { x: 0, y: 0, w: gg.width || 1, h: gg.height || 1 }, nodes, edges };
  }

  // ===========================================================================
  // Stage 4 — Renderer: graph layout -> SVG DOM (browser only).
  // ===========================================================================

  const SVG_NS = "http://www.w3.org/2000/svg";

  function svgEl(name, attrs) {
    const el = document.createElementNS(SVG_NS, name);
    for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
    return el;
  }

  function render(laidOut) {
    const vb = laidOut.viewBox;
    const svg = svgEl("svg", {
      viewBox: `0 0 ${vb.w} ${vb.h}`,
      width: Math.max(1, Math.round(vb.w)), height: Math.max(1, Math.round(vb.h)),
      class: "diagram",
    });

    // Edges first, so nodes draw on top of the lines.
    for (const e of laidOut.edges || []) {
      const pts = e.points.map((p) => `${p.x},${p.y}`).join(" ");
      svg.appendChild(svgEl("polyline", { points: pts, class: "rk-edge" }));
      if (e.label) {
        const w = e.label.length * EDGE_FONT * 0.62 + 8;
        svg.appendChild(svgEl("rect", {
          x: e.x - w / 2, y: e.y - 9, width: w, height: 18, rx: 3, class: "rk-edge-label-bg",
        }));
        const t = svgEl("text", {
          x: e.x, y: e.y, class: "rk-edge-label",
          "text-anchor": "middle", "dominant-baseline": "central",
        });
        t.textContent = e.label;
        svg.appendChild(t);
      }
    }

    for (const n of laidOut.nodes || []) {
      svg.appendChild(svgEl("rect", {
        x: n.x - n.width / 2, y: n.y - n.height / 2, width: n.width, height: n.height, rx: 7,
        class: "rk-node rk-node-" + (n.kind || "word"),
      }));
      const t = svgEl("text", {
        x: n.x, y: n.y, class: "rk-node-text rk-node-text-" + (n.kind || "word"),
        "text-anchor": "middle", "dominant-baseline": "central",
      });
      t.textContent = n.label;
      svg.appendChild(t);
    }
    return svg;
  }

  /// Draws a Reed-Kellogg layout's primitives (lines + rotated, POS-colored
  /// text) as SVG.
  function renderRK(laidOut) {
    const vb = laidOut.viewBox;
    const svg = svgEl("svg", {
      viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`,
      width: Math.max(1, Math.round(vb.w)), height: Math.max(1, Math.round(vb.h)),
      class: "diagram",
    });
    for (const p of laidOut.prims) {
      if (p.kind === "line") {
        const attrs = { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, class: "rk-line" };
        if (p.dashed) attrs["stroke-dasharray"] = "4 3";
        svg.appendChild(svgEl("line", attrs));
      } else {
        const t = svgEl("text", {
          x: p.x, y: p.y, class: "rk-word" + (p.pos ? " rk-word-" + p.pos : ""),
          "text-anchor": p.anchor, "font-size": p.size,
        });
        if (p.angle) t.setAttribute("transform", `rotate(${p.angle} ${p.x} ${p.y})`);
        t.textContent = p.text;
        svg.appendChild(t);
      }
    }
    return svg;
  }

  /// Normalizes a sentence for bundled-parse lookup (trim, collapse spaces,
  /// lowercase) so small typing differences still match.
  function normalizeSentence(s) {
    return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  let bundledMap = null;

  /// Builds the lookup of Claude-authored parses from `root.RK_DIAGRAMS`,
  /// which each file in `parses/` pushes into. Accepts either an array of
  /// `{ sentence, clause }` entries or an object keyed by sentence.
  function diagramMap() {
    if (bundledMap) return bundledMap;
    bundledMap = {};
    const data = (root && root.RK_DIAGRAMS) || null;
    if (Array.isArray(data)) {
      for (const e of data) {
        if (e && e.sentence && e.clause) bundledMap[normalizeSentence(e.sentence)] = e.clause;
      }
    } else if (data && typeof data === "object") {
      for (const k of Object.keys(data)) bundledMap[normalizeSentence(k)] = data[k];
    }
    return bundledMap;
  }

  /// Clears the bundled-parse cache so a newly `require()`d `parses/<slug>.js`
  /// (pushed onto `root.RK_DIAGRAMS` after this module already ran) is picked
  /// up on the next `diagram()` call. Used by server.js after writing a fresh
  /// LLM-generated parse to disk within the same process.
  function invalidateDiagramCache() {
    bundledMap = null;
  }

  /// Full pipeline for one sentence. `style` is `"rk"` (classic Reed-Kellogg,
  /// the default) or `"tree"` (color-coded dagre grammar tree). Returns
  /// `{ clause, laidOut, notes, source }` or `{ error }`. A Claude-authored
  /// parse (bundled from parses/) is preferred when present; otherwise the
  /// offline heuristic runs.
  function diagram(sentence, style) {
    const layoutFn = style === "tree" ? graphLayout : rkLayout;
    const bundled = diagramMap()[normalizeSentence(sentence)];
    if (bundled) {
      const notes = [];
      if (bundled.unplaced && bundled.unplaced.length) {
        notes.push("Words not placed: " + bundled.unplaced.join(", ") + ".");
      }
      return { clause: bundled, laidOut: layoutFn(bundled), notes, source: "claude" };
    }

    const tagged = tag(sentence);
    if (!tagged.tokens.length) return { error: "empty" };
    const result = analyze(tagged.tokens);
    if (result.error) return { error: result.error };

    const notes = [];
    if (tagged.extraSentences > 0) {
      notes.push(
        `Only the first sentence was diagrammed (${tagged.extraSentences} more ignored).`);
    }
    if (result.clause.unplaced.length) {
      // Many unplaced words usually means the sentence leans on constructs the
      // heuristic does not handle, so say that rather than just listing them.
      if (result.clause.unplaced.length >= 3) {
        notes.push(
          "The offline parser couldn't place several words (it struggles with "
          + "questions, clauses, and unusual phrasing). Parse it with the "
          + "reed-kellogg-parse skill for an accurate diagram. Unplaced:");
      } else {
        notes.push("Words not placed:");
      }
      notes.push(result.clause.unplaced.join(", ") + ".");
    }
    return { clause: result.clause, laidOut: layoutFn(result.clause), notes, source: "heuristic" };
  }

  // ===========================================================================
  // Public surface
  // ===========================================================================

  const api = {
    tag, analyze, rkLayout, graphLayout, render, renderRK, diagram, roleOf, makeMeasurer,
    invalidateDiagramCache,
  };
  root.ReedKellogg = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // ===========================================================================
  // UI wiring (browser only)
  // ===========================================================================

  if (typeof document !== "undefined") {
    const ERRORS = {
      empty: "Type a sentence first.",
      "no-verb": "Couldn't find a main verb. Try a simple declarative sentence, "
        + "like “The dog chased the cat.”",
    };

    let currentStyle = "rk";

    function renderCurrent(sentence) {
      const out = document.getElementById("diagram");
      const notesEl = document.getElementById("notes");
      out.innerHTML = "";
      notesEl.textContent = "";
      notesEl.className = "notes";

      const result = diagram(sentence, currentStyle);
      if (result.error) {
        notesEl.className = "notes error";
        notesEl.textContent = ERRORS[result.error] || "Could not diagram that sentence.";
        return;
      }
      out.appendChild(currentStyle === "tree" ? render(result.laidOut) : renderRK(result.laidOut));
      const parts = [];
      if (result.source === "claude") parts.push("✓ Accurate parse.");
      if (result.notes.length) parts.push(result.notes.join(" "));
      notesEl.textContent = parts.join(" ");
    }

    /// Loads parses/<slug>.js into the page if it isn't already loaded (each
    /// parse file self-registers into RK_DIAGRAMS on execution, so loading it
    /// twice would duplicate entries — track what's been loaded this session).
    const loadedParseSlugs = new Set();
    function loadParseScript(slug) {
      if (loadedParseSlugs.has(slug)) return Promise.resolve();
      loadedParseSlugs.add(slug);
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "parses/" + slug + ".js";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Could not load parses/" + slug + ".js"));
        document.body.appendChild(script);
      });
    }

    function selectedParser() {
      const checked = document.querySelector('input[name="parser"]:checked');
      return checked ? checked.value : "heuristic";
    }

    /// Asks the running server (server.js) for a live LLM parse of the
    /// current sentence via POST /api/parse, loads the resulting parse file
    /// into the page, and re-renders — no page reload needed. The server
    /// caches the result to parses/<slug>.js so later visits pick it up via
    /// the normal parses/_list.js loader.
    async function requestAccurateParse(sentence) {
      const button = document.getElementById("processButton");
      const notesEl = document.getElementById("notes");
      button.disabled = true;
      const previousLabel = button.textContent;
      button.textContent = "Parsing…";
      notesEl.className = "notes";
      notesEl.textContent = "Asking the LLM for an accurate parse…";
      try {
        const response = await fetch("/api/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sentence }),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          throw new Error(result.error || ("Request failed with status " + response.status));
        }
        await loadParseScript(result.slug);
        invalidateDiagramCache();
        renderCurrent(sentence);
      } catch (e) {
        notesEl.className = "notes error";
        notesEl.textContent = "Accurate parse failed: " + (e && e.message || e);
      } finally {
        button.disabled = false;
        button.textContent = previousLabel;
      }
    }

    /// Runs the sentence through whichever parser the radio group selects:
    /// the instant offline heuristic, or a live LLM parse via the server.
    function processSentence(sentence) {
      const notesEl = document.getElementById("notes");
      if (!sentence.trim()) {
        notesEl.className = "notes error";
        notesEl.textContent = ERRORS.empty;
        return;
      }
      if (selectedParser() === "ai") {
        requestAccurateParse(sentence);
      } else {
        renderCurrent(sentence);
      }
    }

    function init() {
      const input = document.getElementById("sentence");
      const button = document.getElementById("processButton");
      button.addEventListener("click", () => processSentence(input.value));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") processSentence(input.value);
      });
      document.querySelectorAll("[data-example]").forEach((el) => {
        el.addEventListener("click", () => {
          input.value = el.getAttribute("data-example");
          processSentence(input.value);
        });
      });
      document.querySelectorAll("[data-style]").forEach((el) => {
        el.addEventListener("click", () => {
          if (el.getAttribute("data-style") === currentStyle) return;
          currentStyle = el.getAttribute("data-style");
          document.querySelectorAll("[data-style]").forEach((b) => {
            b.classList.toggle("active", b === el);
          });
          document.getElementById("legend").classList.toggle("style-rk", currentStyle === "rk");
          if (input.value.trim()) renderCurrent(input.value);
        });
      });
      if (location.search.indexOf("test") !== -1) {
        showTests();
      } else {
        input.value = "The quick brown fox jumps over the lazy dog.";
        renderCurrent(input.value);
      }
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }

    // Test mode renders results into the page instead of the diagram.
    function showTests() {
      const results = runTests();
      const out = document.getElementById("diagram");
      const notesEl = document.getElementById("notes");
      notesEl.textContent = "";
      const passed = results.filter((r) => r.pass).length;
      const wrap = document.createElement("div");
      wrap.className = "tests";
      const h = document.createElement("p");
      h.className = passed === results.length ? "ok" : "bad";
      h.textContent = `${passed}/${results.length} tests passed`;
      wrap.appendChild(h);
      for (const r of results) {
        const line = document.createElement("p");
        line.className = r.pass ? "ok" : "bad";
        line.textContent = (r.pass ? "✓ " : "✗ ") + r.name +
          (r.pass ? "" : " — " + r.detail);
        wrap.appendChild(line);
      }
      out.innerHTML = "";
      out.appendChild(wrap);
    }
  }

  // ===========================================================================
  // Built-in tests (run in the browser via ?test, or in Node)
  // ===========================================================================

  const TEST_CASES = [
    {
      name: "simple transitive: The dog chased the cat.",
      check(c) {
        return c.subject.head === "dog" && has(c.subject.modifiers, "the") &&
          c.verb.head === "chased" && c.complement &&
          c.complement.kind === "object" && c.complement.np.head === "cat" &&
          has(c.complement.np.modifiers, "the");
      },
    },
    {
      name: "predicate adjective: The sky is blue.",
      check(c) {
        return c.subject.head === "sky" && c.verb.head === "is" &&
          c.complement && c.complement.kind === "subjectComplement" &&
          c.complement.word === "blue";
      },
    },
    {
      name: "predicate noun: She is a doctor.",
      check(c) {
        return c.verb.head === "is" && c.complement &&
          c.complement.kind === "subjectComplement" && c.complement.np &&
          c.complement.np.head === "doctor";
      },
    },
    {
      name: "adjectives + prep phrase: The quick brown fox jumps over the lazy dog.",
      check(c) {
        return c.subject.head === "fox" && c.subject.modifiers.length === 3 &&
          c.verb.head === "jumps" && c.verb.preps.length === 1 &&
          c.verb.preps[0].preposition === "over" &&
          c.verb.preps[0].object.head === "dog";
      },
    },
    {
      name: "compound subject: Dogs and cats play.",
      check(c) {
        return c.subject.conjuncts.length === 2 &&
          c.subject.conjuncts[0].head === "Dogs" &&
          c.subject.conjuncts[1].head === "cats" && c.verb.head === "play";
      },
    },
    {
      name: "compound verb: She sings and dances.",
      check(c) {
        return c.verb.conjuncts.length === 2 &&
          c.verb.conjuncts[0].head === "sings" &&
          c.verb.conjuncts[1].head === "dances";
      },
    },
    {
      name: "mis-tagged intransitive verb: The dog runs.",
      check(c) {
        return c.subject.head === "dog" && has(c.subject.modifiers, "the") &&
          c.verb.head === "runs" && !c.complement;
      },
    },
    {
      name: "indirect object: She gave him a book.",
      check(c) {
        return c.verb.head === "gave" && c.verb.indirectObject &&
          c.verb.indirectObject.head === "him" &&
          c.complement && c.complement.kind === "object" &&
          c.complement.np.head === "book";
      },
    },
    {
      name: "infinitive object: I want to leave.",
      check(c) {
        return c.verb.head === "want" && c.complement &&
          c.complement.verbal && c.complement.verbal.verbalKind === "infinitive" &&
          c.complement.verbal.head === "leave";
      },
    },
    {
      name: "infinitive object with object: I like to read books.",
      check(c) {
        return c.complement && c.complement.verbal &&
          c.complement.verbal.head === "read" &&
          c.complement.verbal.object && c.complement.verbal.object.head === "books";
      },
    },
    {
      name: "adverbial infinitive: She came to help.",
      check(c) {
        return c.verb.head === "came" && c.verb.verbals.length === 1 &&
          c.verb.verbals[0].head === "help";
      },
    },
    {
      name: "gerund object: He enjoys reading books.",
      check(c) {
        return c.verb.head === "enjoys" && c.complement && c.complement.verbal &&
          c.complement.verbal.verbalKind === "gerund" &&
          c.complement.verbal.head === "reading" &&
          c.complement.verbal.object && c.complement.verbal.object.head === "books";
      },
    },
    {
      name: "gerund subject: Reading books is fun.",
      check(c) {
        return c.subject.verbalKind === "gerund" && c.subject.head === "Reading" &&
          c.subject.object && c.subject.object.head === "books" &&
          c.complement && c.complement.word === "fun";
      },
    },
    {
      name: "participle modifier: The running dog barked.",
      check(c) {
        return c.subject.head === "dog" && has(c.subject.modifiers, "running") &&
          has(c.subject.modifiers, "the") && c.verb.head === "barked";
      },
    },
    {
      name: "adverb clause: I left because it rained.",
      check(c) {
        return c.verb.head === "left" && c.adverbClauses && c.adverbClauses.length === 1 &&
          c.adverbClauses[0].connector === "because" &&
          c.adverbClauses[0].clause.subject.head === "it" &&
          c.adverbClauses[0].clause.verb.head === "rained";
      },
    },
    {
      name: "relative clause: The man who left is here.",
      check(c) {
        return c.subject.head === "man" && c.relativeClauses &&
          c.relativeClauses.length === 1 &&
          c.relativeClauses[0].clause.subject.head === "who" &&
          c.relativeClauses[0].clause.verb.head === "left";
      },
    },
    {
      name: "noun clause object: I know that she left.",
      check(c) {
        return c.verb.head === "know" && c.complement &&
          c.complement.kind === "nounClause" && c.complement.connector === "that" &&
          c.complement.clause.subject.head === "she" &&
          c.complement.clause.verb.head === "left";
      },
    },
    {
      name: "layout produces finite bounds",
      raw: true,
      check() {
        const r = diagram("The quick brown fox jumps over the lazy dog.");
        const vb = r.laidOut.viewBox;
        return [vb.x, vb.y, vb.w, vb.h].every((n) => Number.isFinite(n)) &&
          vb.w > 0 && vb.h > 0;
      },
    },
  ];

  function has(arr, word) {
    return arr.map((w) => w.toLowerCase()).indexOf(word.toLowerCase()) !== -1;
  }

  function runTests() {
    return TEST_CASES.map((tc) => {
      try {
        if (tc.raw) return { name: tc.name, pass: !!tc.check(), detail: "" };
        const sentence = tc.name.split(": ")[1];
        const res = analyze(tag(sentence).tokens);
        if (res.error) return { name: tc.name, pass: false, detail: "error: " + res.error };
        const pass = !!tc.check(res.clause);
        return {
          name: tc.name, pass,
          detail: pass ? "" : "got " + JSON.stringify(res.clause),
        };
      } catch (e) {
        return { name: tc.name, pass: false, detail: String(e && e.message || e) };
      }
    });
  }

  api.runTests = runTests;
})(typeof globalThis !== "undefined" ? globalThis : this);
