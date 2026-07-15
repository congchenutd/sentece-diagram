// Gemini provider: calls Gemini 2.5 Flash through Floodgate. Uses
// unconstrained JSON mode (responseMimeType only) rather than a
// responseSchema — Floodgate rejects the Clause IR's schema even at its
// smallest flattened form with "too many states for serving" (see
// clauseSchema.js for the full story) — so the shape is described in the
// prompt instead, with llm/normalize.js and server.js's render-verify check
// as the safety net.

"use strict";

const { getFloodgateToken, describeFloodgateError, USER_AGENT } = require("./provider.js");
const { PROMPT_INSTRUCTIONS } = require("./clauseSchema.js");

const MODEL_ID = "gemini-2.5-flash";
const ENDPOINT =
  `https://floodgate.g.apple.com/api/gemini/v1/publishers/google/models/${MODEL_ID}:generateContent`;

/// Calls Gemini via Floodgate and returns the parsed Clause IR (either a
/// single Clause, or `{ conj, clauses }` for a compound sentence — see
/// clauseSchema.js). Throws with a readable message on any failure (auth,
/// network, bad shape).
async function parseSentence(sentence) {
  const token = await getFloodgateToken();

  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [{ text: PROMPT_INSTRUCTIONS + JSON.stringify(sentence) }],
      }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(describeFloodgateError(response.status, bodyText));
  }

  const result = await response.json();
  const text = result &&
    result.candidates && result.candidates[0] &&
    result.candidates[0].content && result.candidates[0].content.parts &&
    result.candidates[0].content.parts[0] && result.candidates[0].content.parts[0].text;
  if (!text) {
    throw new Error("Gemini response had no text content: " + JSON.stringify(result).slice(0, 500));
  }

  // JSON mode should return bare JSON, but strip markdown fences defensively
  // in case the model wraps it anyway.
  const cleaned = text.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");

  let topLevel;
  try {
    topLevel = JSON.parse(cleaned);
  } catch (e) {
    throw new Error("Gemini did not return valid JSON: " + text.slice(0, 500));
  }
  return topLevel;
}

module.exports = { parseSentence, MODEL_ID };
