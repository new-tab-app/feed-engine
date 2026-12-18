/**
 * @file gemini.mjs
 * @description Free summaries through Google's Gemini API (its free tier needs only a key).
 *
 * The key comes from GEMINI_API_KEY (made at aistudio.google.com, no card needed).
 * The prompt is the same one the Claude CLI gets, and the reply goes through the
 * same checks in summarise.mjs. The model has no tools.
 *
 * The free tier allows about 15 requests a minute and a few hundred a day, so
 * calls are spaced out, and a "quota used up" reply throws a RateLimitError:
 * the run then publishes the rest of its picks as excerpts.
 */

export const GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest"
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models"
/** Spacing between calls: keeps under the free tier's per-minute limit */
const GAP_MS = 4500

export class RateLimitError extends Error {
  constructor(message) {
    super(message)
    this.name = "RateLimitError"
  }
}

let lastCall = 0

/** The reply's text; throws when the model was blocked or gave nothing */
export function geminiText(reply) {
  if (reply?.promptFeedback?.blockReason) {
    throw new Error(`blocked: ${reply.promptFeedback.blockReason}`)
  }
  const candidate = reply?.candidates?.[0]
  const text = (candidate?.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("")
  if (!text) {
    throw new Error(`no reply (${candidate?.finishReason ?? "empty"})`)
  }
  return text
}

/**
 * Same contract as runClaude: resolves with the model's text.
 * `prompt` is text, or a list of Gemini parts (text and inline pictures, as
 * picture-check.mjs sends). `fetchImpl`, `apiKey` and `gapMs` can be passed in
 * for tests.
 */
export async function runGemini(
  prompt,
  {
    model = GEMINI_DEFAULT_MODEL,
    apiKey = process.env.GEMINI_API_KEY,
    fetchImpl = fetch,
    gapMs = GAP_MS,
    maxOutputTokens = 4000,
    timeoutMs = 120_000
  } = {}
) {
  const wait = lastCall + gapMs - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastCall = Date.now()

  const res = await fetchImpl(
    `${ENDPOINT}/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey ?? ""
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: Array.isArray(prompt) ? prompt : [{ text: prompt }]
          }
        ],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens,
          responseMimeType: "application/json"
        }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    }
  )
  if (res.status === 429) {
    throw new RateLimitError("rate limited: the free daily quota is used up")
  }
  if (!res.ok) {
    // never echo the request: it carries the key in a header only, but keep logs short
    throw new Error(`Gemini API returned ${res.status}`)
  }
  return geminiText(await res.json())
}
