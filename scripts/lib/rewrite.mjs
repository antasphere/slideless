// The three optional keys of `.template-sync.json` that change how a tool's carrier is MADE, in one
// place: the sync (scripts/template-sync.mjs) applies them, the fork check (scripts/check-fork.mjs)
// checks their shape. Every tool made by `pnpm instantiate` has none: its carrier is the same
// commit it always was.
//
// - `rewrite`: a list of `{ "from": "<text>", "to": "<text>" }`, applied in order, as plain text
//   (never a pattern), to every text file of the carrier the instantiate script may write, after
//   the identity. It exists for a tool that spells something the template does not hold as
//   identity: Slideless, the dashboard's origin, kept its own workspace scope where every other tool
//   took the template's, and its record holds that one pair (the template's scope to its own).
//   Without it, every template change to a file that imports a workspace package would arrive as a
//   conflict on its import lines. This file never spells the template's scope with its slash: a
//   carrier rewritten that way would turn the example itself into nonsense.
// - `messages`: `"neutral"`, for a tool whose repository is public while the template is private.
//   The carrier's commits then say only `Template sync: <date of the template commit>` and their
//   trailers, and the sync's merge message and pull request name the template's commits by their
//   ids alone, never by their subjects (which name tasks and internal work). Absent: the
//   template's subjects, as before. The message is still made from the template commit alone, so
//   the carrier stays deterministic.
// - `carrier`: `"neutral"`, for a fork that is a template itself, made from the neutral tree of the
//   template (`pnpm neutral`, the template's own script at each template commit) instead of the
//   template renamed: nothing renamed, nothing the template alone carries removed (the fork makes
//   tools or products in its turn), nothing kept out but its own drop list. Its join is made at the
//   raw template tree of its birth, the tree such a fork was copied from. Absent: the template
//   renamed to the tool, as before.

export const MESSAGE_KINDS = ['neutral'];
export const CARRIER_KINDS = ['neutral'];

/** What is wrong with a `rewrite` value, one sentence per problem (none: an empty list). */
export function rewriteProblems(value, where = 'rewrite') {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`"${where}" is not a list of { "from", "to" } pairs`];
  const problems = [];
  value.forEach((pair, i) => {
    const ok =
      pair !== null &&
      typeof pair === 'object' &&
      !Array.isArray(pair) &&
      Object.keys(pair).sort().join(',') === 'from,to' &&
      typeof pair.from === 'string' &&
      typeof pair.to === 'string' &&
      pair.from !== '' &&
      pair.from !== pair.to;
    if (!ok)
      problems.push(
        `"${where}"[${i}] is not a { "from": "<text>", "to": "<other text>" } pair (both strings, "from" not empty)`
      );
  });
  return problems;
}

/** What is wrong with a `messages` value (none: an empty list). */
export function messagesProblems(value) {
  if (value === undefined || MESSAGE_KINDS.includes(value)) return [];
  return [`"messages" is not one of: ${MESSAGE_KINDS.map((kind) => `"${kind}"`).join(', ')} (or absent)`];
}

/** What is wrong with a `carrier` value (none: an empty list). */
export function carrierProblems(value) {
  if (value === undefined || CARRIER_KINDS.includes(value)) return [];
  return [`"carrier" is not one of: ${CARRIER_KINDS.map((kind) => `"${kind}"`).join(', ')} (or absent)`];
}

/** `text` with each pair of `rewrite` applied in order, as plain text. */
export function applyRewrite(text, rewrite = []) {
  let out = text;
  for (const { from, to } of rewrite) out = out.split(from).join(to);
  return out;
}
