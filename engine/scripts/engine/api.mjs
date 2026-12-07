/**
 * @file api.mjs
 * @description Summaries through the Claude API (used in the cloud, where there's no CLI login).
 *
 * The key comes from ANTHROPIC_API_KEY. The prompt is the same one the CLI gets, and
 * the reply goes through the same checks in summarise.mjs. The model has no tools.
 */

/** Models that take the server-side fallback when they decline a request */
const FALLBACK_MODELS = [
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5"
]

async function defaultClient() {
  // installed only where the engine runs in the cloud (engine/package.json there)
  const sdk = "@anthropic-ai/sdk"
  const { default: Anthropic } = await import(/* @vite-ignore */ sdk)
  return new Anthropic()
}

/** The reply's text, joined */
export function replyText(message) {
  if (message.stop_reason === "refusal") {
    throw new Error("the model declined this article")
  }
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
}

/**
 * Same contract as runClaude: resolves with the model's text.
 * `client` can be passed in for tests.
 */
export async function runApi(
  prompt,
  { model = "claude-opus-5-5", client } = {}
) {
  const api = client ?? (await defaultClient())
  const request = {
    model,
    max_tokens: 16000,
    output_config: { effort: "low" },
    messages: [{ role: "user", content: prompt }]
  }
  const message = FALLBACK_MODELS.includes(model)
    ? await api.beta.messages.create({
        ...request,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default"
      })
    : await api.messages.create(request)
  return replyText(message)
}
