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

  // ===========================================================================
  // Reed-Kellogg layout: turn the Clause IR into positioned primitives (pure
  // geometry) drawn in the classic style — a horizontal baseline, dividers that
  // cross/sit-on/lean-off it, slanted modifiers, and prepositional phrases
  // hanging on stems. Primitives: { kind:"line", x1,y1,x2,y2, dashed } and
  // { kind:"text", x,y, text, size, anchor, angle, pos } (`pos` drives color).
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
      let conjuncts = verb.conjuncts;
      if (conjuncts[0] && conjuncts[0].head !== verb.head) {
        conjuncts = [{ head: verb.head }, ...conjuncts];
      }
      const conjNPs = conjuncts.map((c, i) => {
        const modifiers = [
          ...(c.adverbs || c.modifiers || []),
          ...(i === conjuncts.length - 1 ? (verb.adverbs || []) : []),
        ];
        const preps = [
          ...(c.preps || []),
          ...(i === conjuncts.length - 1 ? (verb.preps || []) : []),
        ];
        return { head: c.head, modifiers, preps };
      });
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
      let verbConj = cl.verb.conjuncts || [];
      if (verbConj.length > 0 && verbConj[0].head !== cl.verb.head) {
        verbConj = [{ head: cl.verb.head }, ...verbConj];
      }
      for (let k = 1; k < verbConj.length; k++) {
        edge(v, node(verbConj[k].head, "verb"), cl.verb.conj || "and");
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
  /// `{ clause, laidOut, notes, source }` or `{ error }`.
  function diagram(sentence, style) {
    const layoutFn = style === "tree" ? graphLayout : rkLayout;
    const bundled = diagramMap()[normalizeSentence(sentence)];
    if (bundled) {
      const notes = [];
      if (bundled.unplaced && bundled.unplaced.length) {
        notes.push("Words not placed: " + bundled.unplaced.join(", ") + ".");
      }
      return { clause: bundled, laidOut: layoutFn(bundled), notes, source: "ai" };
    }
    return { error: "not-cached" };
  }

  // ===========================================================================
  // Public surface
  // ===========================================================================

  const api = {
    rkLayout, graphLayout, render, renderRK, diagram, makeMeasurer,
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
        if (result.error === "not-cached") {
          requestAccurateParse(sentence);
          return;
        }
        notesEl.className = "notes error";
        notesEl.textContent = ERRORS[result.error] || "Could not diagram that sentence.";
        return;
      }
      out.appendChild(currentStyle === "tree" ? render(result.laidOut) : renderRK(result.laidOut));
      const parts = [];
      if (result.notes && result.notes.length) parts.push(result.notes.join(" "));
      notesEl.textContent = parts.join(" ");
    }

    /// Loads parses/<slug>.js into the page if it isn't already loaded.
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

    /// Asks the running server (server.js) for a live LLM parse of the
    /// current sentence via POST /api/parse, loads the resulting parse file
    /// into the page, and re-renders.
    async function requestAccurateParse(sentence) {
      const button = document.getElementById("processButton");
      const notesEl = document.getElementById("notes");
      button.disabled = true;
      const previousLabel = button.textContent;
      button.textContent = "Parsing…";
      notesEl.className = "notes";
      notesEl.textContent = "Asking Gemini for an accurate parse…";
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
        notesEl.textContent = "AI parse failed: " + (e && e.message || e);
      } finally {
        button.disabled = false;
        button.textContent = previousLabel;
      }
    }

    /// Runs the sentence through the AI parser endpoint or uses a cached parse.
    function processSentence(sentence) {
      const notesEl = document.getElementById("notes");
      if (!sentence.trim()) {
        notesEl.className = "notes error";
        notesEl.textContent = ERRORS.empty;
        return;
      }
      const bundled = diagramMap()[normalizeSentence(sentence)];
      if (bundled) {
        renderCurrent(sentence);
      } else {
        requestAccurateParse(sentence);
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
      name: "transitive clause layout: The dog chased the cat.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "dog", modifiers: ["The"], preps: [], conjuncts: [], conj: null },
          verb: { head: "chased", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: { kind: "object", np: { head: "cat", modifiers: ["the"], preps: [], conjuncts: [], conj: null } },
          adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("dog") && words.includes("chased") && words.includes("cat");
      },
    },
    {
      name: "predicate adjective layout: The sky is blue.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "sky", modifiers: ["The"], preps: [], conjuncts: [], conj: null },
          verb: { head: "is", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: { kind: "subjectComplement", word: "blue" },
          adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("sky") && words.includes("is") && words.includes("blue");
      },
    },
    {
      name: "predicate noun layout: She is a doctor.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "She", modifiers: [], preps: [], conjuncts: [], conj: null },
          verb: { head: "is", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: { kind: "subjectComplement", np: { head: "doctor", modifiers: ["a"], preps: [], conjuncts: [], conj: null } },
          adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("She") && words.includes("is") && words.includes("doctor");
      },
    },
    {
      name: "prepositional phrase layout: The quick brown fox jumps over the lazy dog.",
      raw: true,
      check() {
        const rkOut = api.rkLayout(diagramMap()[normalizeSentence("The quick brown fox jumps over the lazy dog.")]);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("fox") && words.includes("jumps") && words.includes("over") && words.includes("dog");
      },
    },
    {
      name: "compound subject layout: Dogs and cats play.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "Dogs", modifiers: [], preps: [], conjuncts: [{ head: "Dogs" }, { head: "cats" }], conj: "and" },
          verb: { head: "play", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: null, adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("Dogs") && words.includes("cats") && words.includes("play");
      },
    },
    {
      name: "compound verb layout with adverbs: The dog jumped and barked happily.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "dog", modifiers: ["The"], preps: [], conjuncts: [], conj: null },
          verb: {
            head: "jumped", adverbs: ["happily"], preps: [],
            conjuncts: [{ head: "jumped" }, { head: "barked" }], conj: "and",
            indirectObject: null, verbals: []
          },
          complement: null, adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("jumped") && words.includes("barked") && words.includes("happily");
      },
    },
    {
      name: "indirect object layout: She gave him a book.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "She", modifiers: [], preps: [], conjuncts: [], conj: null },
          verb: { head: "gave", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: { head: "him", modifiers: [], preps: [], conjuncts: [], conj: null }, verbals: [] },
          complement: { kind: "object", np: { head: "book", modifiers: ["a"], preps: [], conjuncts: [], conj: null } },
          adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("gave") && words.includes("him") && words.includes("book");
      },
    },
    {
      name: "infinitive object layout: I want to leave.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "I", modifiers: [], preps: [], conjuncts: [], conj: null },
          verb: { head: "want", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: { kind: "object", verbal: { verbalKind: "infinitive", marker: "to", head: "leave", object: null, adverbs: [], preps: [] } },
          adverbClauses: [], relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("want") && words.some(w => w.includes("leave"));
      },
    },
    {
      name: "adverb clause layout: I left because it rained.",
      raw: true,
      check() {
        const cl = {
          subject: { head: "I", modifiers: [], preps: [], conjuncts: [], conj: null },
          verb: { head: "left", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] },
          complement: null,
          adverbClauses: [{ connector: "because", clause: { subject: { head: "it", modifiers: [], preps: [], conjuncts: [], conj: null }, verb: { head: "rained", adverbs: [], preps: [], conjuncts: [], conj: null, indirectObject: null, verbals: [] }, complement: null, adverbClauses: [], relativeClauses: [], unplaced: [] } }],
          relativeClauses: [], unplaced: []
        };
        const rkOut = api.rkLayout(cl);
        const words = rkOut.prims.filter(p => p.kind === "text").map(p => p.text);
        return words.includes("left") && words.includes("because") && words.includes("rained");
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

  function runTests() {
    return TEST_CASES.map((tc) => {
      try {
        const pass = !!tc.check();
        return { name: tc.name, pass, detail: pass ? "" : "failed check" };
      } catch (e) {
        return { name: tc.name, pass: false, detail: String(e && e.message || e) };
      }
    });
  }

  api.runTests = runTests;
})(typeof globalThis !== "undefined" ? globalThis : this);
