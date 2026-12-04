export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decode = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let reachedEnd = false;

  try {
    for (;;) {
      const {done, value} = await reader.read();
      buffer += decode.decode(value, {stream: !done});
      if (done && buffer) buffer += '\n';
      let end: number;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        if (line === '' && data.length) {
          const payload = data.join('\n');
          data = [];
          yield payload;
        }
      }
      if (buffer.length > 1_000_000 || data.join('\n').length > 1_000_000) {
        throw new Error('模型流返回的数据超出预期。');
      }
      if (done) {
        reachedEnd = true;
        if (data.length) yield data.join('\n');
        break;
      }
    }
  } finally {
    if (!reachedEnd) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
