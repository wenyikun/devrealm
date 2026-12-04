import { describe, expect, it, vi } from 'vitest';
import { chatCompletionsUrl, OpenAICompatibleProvider, piProvider } from '@devrealm/ai';

function event(data: unknown) {return 'data: ' + JSON.stringify(data) + '\r\n\r\n';}
function streamed(contents: string) {
  const bytes = new TextEncoder().encode(contents);
  const response = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i=0;i<bytes.length;i+=3) controller.enqueue(bytes.slice(i,i+3));
      controller.close();
    },
  });
  return new Response(response,{headers:{'Content-Type':'text/event-stream'}});
}
const config = {endpoint:'https://api.example.com/v1/',key:'a-test-key',model:'model',sendUsage:true};

describe('OpenAI 兼容流', () => {
  it('支持拆分的中文和 SSE 帧，输出正文与实际 Token 用量', async () => {
    const transport = vi.fn(async () => streamed(
      ': keep-alive\r\n\r\n'
      + event({choices:[{index:0,delta:{reasoning_content:'不可显示',content:'雨落青石'}}]})
      + event({model:'actual-model',choices:[{index:0,delta:{content:'。'},finish_reason:'stop'}]})
      + event({usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30},choices:[]})
      + 'data: [DONE]\r\n\r\n'));
    const onText = vi.fn();
    const result = await new OpenAICompatibleProvider(config,transport).complete({messages:[],onText});
    expect(onText.mock.calls.flat().join('')).toBe('雨落青石。');
    expect(transport).toHaveBeenCalledWith('https://api.example.com/v1/chat/completions',expect.objectContaining({redirect:'error'}));
    expect(result).toEqual({model:'actual-model',usage:{inputTokens:20,outputTokens:10,totalTokens:30}});
  });

  it('没有完成事件或被截断的流都失败', async () => {
    for (const reason of [undefined,'length']) {
      const transport = vi.fn(async () => streamed(event({choices:[{delta:{content:'半段文字'},finish_reason:reason}]})));
      await expect(new OpenAICompatibleProvider(config,transport).complete({messages:[],onText:()=>{}})).rejects.toThrow();
    }
  });

  it('拼接端点并禁止凭据经未加密的远程地址传输', () => {
    expect(chatCompletionsUrl('http://localhost:1234/v1')).toBe('http://localhost:1234/v1/chat/completions');
    expect(chatCompletionsUrl('https://example.com/chat/completions')).toBe('https://example.com/chat/completions');
    expect(() => chatCompletionsUrl('http://example.com')).toThrow();
  });
});

it('pi-ai 使用目录中的模型续写，转发正文与实际 Token 用量', async () => {
  const transport = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => streamed(
    event({model:'deepseek-v4-pro',choices:[{index:0,delta:{reasoning_content:'推理',content:'雨落青石'}}]})
    + event({choices:[{index:0,delta:{content:'。'},finish_reason:'stop'}]})
    + event({usage:{prompt_tokens:20,completion_tokens:10,prompt_cache_hit_tokens:8},choices:[]})
    + 'data: [DONE]\r\n\r\n'));
  try {
    const provider = piProvider('deepseek', 'deepseek-v4-pro', 'test-key', true);
    expect(provider).toBeDefined();
    const onText = vi.fn();
    const result = await provider!.complete({messages:[{role:'user',content:'继续故事'}],onText});
    const [input, options] = transport.mock.calls[0];
    const request = new Request(input, options);
    expect(request.url).toBe('https://api.deepseek.com/chat/completions');
    expect(request.headers.get('authorization')).toBe('Bearer test-key');
    expect(await request.json()).toMatchObject({model:'deepseek-v4-pro',stream:true});
    expect(onText.mock.calls.flat().join('')).toBe('雨落青石。');
    expect(result).toEqual({model:'deepseek-v4-pro',usage:{inputTokens:20,outputTokens:10,totalTokens:30}});
  } finally {
    transport.mockRestore();
  }
});
