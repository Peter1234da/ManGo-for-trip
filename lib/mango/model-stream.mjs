// Bailian sends tool arguments over SSE, with usage in a separate final
// event. Previews can warm read-only lookups. Only a finished tool call
// may go through the ordinary validation and mutation path.
export async function readToolStream(body, onArguments) {
  const decoder = new TextDecoder();
  const message = { role: 'assistant', content: null, tool_calls: [] };
  const choice = { message, finish_reason: null };
  const result = { choices: [choice] };
  let pending = '', done = false;

  function processLine(line) {
    if (!line.startsWith('data:')) return;
    const raw = line.slice(5).trim();
    if (raw === '[DONE]') { done = true; return; }
    if (!raw || done) return;
    const event = JSON.parse(raw);
    if (event.id) result.id = event.id;
    if (event.usage) result.usage = event.usage;
    const part = event.choices?.[0];
    if (!part) return;
    if (part.finish_reason) choice.finish_reason = part.finish_reason;
    const delta = part.delta;
    if (delta?.content) message.content = (message.content || '') + delta.content;
    for (const next of delta?.tool_calls || []) {
      const index = next.index ?? 0;
      if (!Number.isInteger(index) || index < 0 || index > message.tool_calls.length) throw new Error('Invalid tool index');
      const call = message.tool_calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (next.id) call.id = next.id;
      if (next.function?.name) call.function.name += next.function.name;
      if (next.function?.arguments) {
        call.function.arguments += next.function.arguments;
        onArguments(call.function.name, call.function.arguments);
      }
    }
  }

  for await (const chunk of body) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = lines.pop();
    for (const line of lines) processLine(line);
  }
  processLine(pending + decoder.decode());
  result.incomplete = !done || !['stop', 'tool_calls'].includes(choice.finish_reason);
  return result;
}
