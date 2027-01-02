/**
 * The body of a fake `agy` that talks as the real one does (seen with 1.6.7):
 * one JSON message on stdin, a line per event on stdout, the reply escaped
 * inside the last one. `before` runs first and may read `prompt`.
 */
export function agySays(verdict, before = '') {
  const reply = typeof verdict === 'string' ? verdict : JSON.stringify(verdict)
  const id = '6ef57a90-a6e2-4d7a-aecb-c6ada9180064'
  const events = [
    { event: 'init', conversation_id: id, init: { tools: ['search_web'], permission_mode: 'request-review' } },
    { event: 'step_update', step_update: { conversation_id: id, step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: reply.slice(0, 9) } },
    { event: 'result', result: { conversation_id: id, status: 'SUCCESS', response: `${reply}\n`, num_turns: 1 } },
  ]
  return `
    let input = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => (input += chunk))
    process.stdin.on('end', () => {
      const { event, message } = JSON.parse(input)
      if (event !== 'user') process.exit(1)
      const prompt = message.content
      ${before}
      process.stdout.write(${JSON.stringify(events.map(one => `${JSON.stringify(one)}\n`).join(''))})
    })`
}
