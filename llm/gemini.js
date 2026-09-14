// Gemini provider: calls official Google Gemini API (gemini-3.6-flash by default).
// Uses unconstrained JSON mode (responseMimeType only) with the Clause IR shape
// described in prompt text (see clauseSchema.js), with llm/normalize.js and
// server.js's render-verify check as the safety net.

"use strict";

const { describeGeminiError, USER_AGENT } = require("./provider.js");
const { PROMPT_INSTRUCTIONS } = require("./clauseSchema.js");

const MODEL_ID = process.env.GEMINI_MODEL || "gemini-3.6-flash";
const ENDPOINT =
  `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`;

/// Calls official Gemini API and returns the parsed Clause IR (either a
/// single Clause, or `{ conj, clauses }` for a compound sentence — see
/// clauseSchema.js). Throws with a readable message on any failure (auth,
/// network, bad shape).
function getApiKey() {
  if (!process.env.GEMINI_API_KEY && !process.env.GEMINI_KEY) {
    const fs = require("fs");
    const path = require("path");
    const envPath = path.join(__dirname, "..", ".env");
    if (fs.existsSync(envPath)) {
      const envText = fs.readFileSync(envPath, "utf8");
      for (const line of envText.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) process.env[key] = val;
        }
      }
    }
  }
  return process.env.GEMINI_API_KEY || process.env.GEMINI_KEY;
}

async function parseSentence(sentence) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY environment variable is not set. " +
      "Please set it with: export GEMINI_API_KEY='your-key-here'");
  }

  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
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
    throw new Error(describeGeminiError(response.status, bodyText));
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

