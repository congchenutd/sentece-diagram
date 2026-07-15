// Provider-agnostic LLM access, plus the Floodgate OIDC auth helper shared by
// any provider that goes through Floodgate (https://floodgate.g.apple.com).
//
// A provider is any module exporting `parseSentence(sentence) -> Promise<ClauseIR>`.
// Swapping models later (Claude, ChatGPT) means adding llm/claude.js /
// llm/chatgpt.js with the same shape and changing FLOODGATE_PROVIDER below —
// server.js never talks to a specific vendor's API directly.

"use strict";

const { execFile } = require("child_process");

const FLOODGATE_CLIENT_ID = "hvys3fcwcteqrvw3qzkvtk86viuoqv";
const USER_AGENT = "reed-kellogg/1.0";

/// Fetches a short-lived Floodgate OIDC token via the AppleConnect CLI
/// (interactive OIDC token flow — the documented method for local, user-
/// driven use). Tokens are fetched fresh per call rather than cached, since
/// they are short-lived and this is a low-traffic local tool.
///
/// The raw token is returned to the caller for immediate use in a request
/// header; it is never logged or otherwise printed.
function getFloodgateToken() {
  return new Promise((resolve, reject) => {
    execFile(
      "appleconnect",
      [
        "getToken", "-t", "oauth", "-G", "pkce",
        "-C", FLOODGATE_CLIENT_ID,
        "-o", "openid,dsid,accountname,email,groups",
        "--interactivity-type", "none",
      ],
      { timeout: 30_000 },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === "ENOENT") {
            reject(new Error(
              "The `appleconnect` CLI was not found. Install AppleConnect to " +
              "use live LLM parsing (see the Floodgate auth guide), or use the " +
              "offline heuristic / reed-kellogg-parse Claude Code skill instead."));
            return;
          }
          reject(new Error(
            "appleconnect getToken failed: " + (stderr || err.message).trim()));
          return;
        }
        // The CLI prints labeled lines like "oauth-id-token: <value>" (colon-
        // separated, "oauth-" prefixed) — not the bare "id-token <value>"
        // shorthand shown in the docs' `grep id-token | cut -d ' ' -f 2` example.
        const line = stdout.split("\n").find((l) => /^oauth-id-token:/.test(l.trim()));
        if (!line) {
          reject(new Error(
            "appleconnect did not return an oauth-id-token. You may need to complete " +
            "GenAI onboarding at genai.apple.com/profile/onboarding."));
          return;
        }
        const token = line.trim().slice(line.indexOf(":") + 1).trim();
        if (!token) {
          reject(new Error("appleconnect returned an empty oauth-id-token."));
          return;
        }
        resolve(token);
      });
  });
}

/// Maps a Floodgate HTTP error to a readable message, per the documented
/// error table (auth guide + Google interface reference).
function describeFloodgateError(status, bodyText) {
  const known = {
    400: "Problem with the request (check the model name and payload).",
    401: "Not authorized — complete GenAI onboarding at genai.apple.com/profile/onboarding.",
    403: "Access denied — check your onboarding status; may be an org/legal restriction.",
    404: "Resource not found — check the model name and project quota.",
    429: "Rate limit or budget exceeded — wait and retry, or check your GenAI dashboard.",
    451: "Policy violation — review the input for protected content.",
    500: "Unspecified upstream error — try again.",
    503: "Gateway timeout — try a shorter prompt.",
    529: "Provider rate limit — retry with backoff.",
  };
  const known_msg = known[status] || "Unexpected error.";
  return `Floodgate returned ${status}: ${known_msg} ${bodyText || ""}`.trim();
}

/// Currently always Gemini; the single seam for adding other providers later.
function getProvider() {
  return require("./gemini.js");
}

module.exports = { getFloodgateToken, describeFloodgateError, getProvider, USER_AGENT };
