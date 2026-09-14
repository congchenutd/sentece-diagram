// Provider-agnostic LLM access helper.
//
// A provider is any module exporting `parseSentence(sentence) -> Promise<ClauseIR>`.
// Swapping models later (Claude, ChatGPT) means adding llm/claude.js /
// llm/chatgpt.js with the same shape and changing getProvider() below —
// server.js never talks to a specific vendor's API directly.

"use strict";

const USER_AGENT = "reed-kellogg/1.0";

/// Maps Gemini HTTP error status to a readable message.
function describeGeminiError(status, bodyText) {
  let detail = "";
  try {
    const json = JSON.parse(bodyText);
    if (json.error && json.error.message) {
      detail = `: ${json.error.message}`;
    }
  } catch (e) {
    if (bodyText) detail = `: ${bodyText.slice(0, 200)}`;
  }

  const known = {
    400: "Invalid request format or model parameter.",
    401: "Invalid or missing Gemini API key (check your GEMINI_API_KEY env var).",
    403: "Access forbidden (API key may lack permission or quota exceeded).",
    404: "Model not found.",
    429: "Rate limit or quota exceeded.",
    500: "Gemini server error.",
    503: "Service unavailable.",
  };
  const knownMsg = known[status] || "Gemini API error.";
  return `Gemini API returned ${status}: ${knownMsg}${detail}`;
}

/// Currently always Gemini; the single seam for adding other providers later.
function getProvider() {
  return require("./gemini.js");
}

module.exports = { describeGeminiError, getProvider, USER_AGENT };

