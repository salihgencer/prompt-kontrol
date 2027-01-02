/** The tags that separate the material in a review. */
const TAG = '(?=[\\s/]*(?:conversation|project|prompt)\\b)'

/** Text to put between those tags: it cannot close them or open another. */
export function asMaterial(text: string): string {
  return text.replace(new RegExp(`<${TAG}`, 'gi'), '‹')
}

/** What the reviewer wrote after reading such text: a tag the person really meant gets its `<` back. */
export function fromReviewer(text: string): string {
  return text.replace(new RegExp(`‹${TAG}`, 'gi'), '<')
}
