/** The tags that separate the material in a review. */
const TAG = '(?=[\\s/]*(?:conversation|project|prompt|history_hints)\\b)'
const MARK = /\[\s*prompt-kontrol\s*\]/gi

/** The agent obeys a message that carries the plugin's mark, so no text from outside may. */
export function withoutMark(text) {
  return text.replace(MARK, '(prompt-kontrol)')
}

/** Text to put between those tags: it cannot close them or open another. */
export function asMaterial(text) {
  return withoutMark(text).replace(new RegExp(`<${TAG}`, 'gi'), '‹')
}

/** What a reviewer wrote after reading such text: a tag the person really meant gets its `<` back. */
export function fromReviewer(text) {
  return withoutMark(text).replace(new RegExp(`‹${TAG}`, 'gi'), '<')
}
