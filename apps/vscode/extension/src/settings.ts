import type { ExtensionContext } from 'vscode';
import { OpenAICompatibleProvider, chatCompletionsUrl } from '@devrealm/ai';
import { AI_PRESETS, settingFields, type PublicSettings, type SettingsInput } from '../../protocol';
import { previewProvider } from './preview';

const slot = 'ai.settings.v1';
type Settings = Omit<PublicSettings,'hasKey'>;
const initial: Settings = {provider:'unset', endpoint:'',model:'',usage:false};

export class SettingsStore {
  constructor(private readonly context: ExtensionContext) {}

  private current() {
    const result = settingFields.safeParse(this.context.globalState.get(slot));
    return result.success ? result.data : initial;
  }

  async read(): Promise<PublicSettings> {
    const settings = this.current();
    return {...settings, hasKey: hasRemote(settings) && !!await this.context.secrets.get(keySlot(settings))};
  }

  async provider() {
    const settings = this.current();
    if (settings.provider === 'demo') return previewProvider();
    if (!hasRemote(settings)) throw new Error('请先在 AI 设置中选择服务商。');
    return this.remote(settings, await this.context.secrets.get(keySlot(settings)) ?? '');
  }

  async test(input: SettingsInput) {
    const config = this.normalize(input);
    if (config.provider === 'demo') return '本地预览可用。';
    const key = input.key || await this.context.secrets.get(keySlot(config)) || '';
    await this.remote(config, key).complete({
      messages:[{role:'user',content:'请只回复 OK。'}],
      signal:AbortSignal.timeout(20_000), onText: () => undefined,
    });
    return '连接成功。';
  }

  async save(input: SettingsInput) {
    const config = this.normalize(input);
    if (hasRemote(config)) {
      const key = input.key || await this.context.secrets.get(keySlot(config)) || '';
      this.remote(config, key);
      if (input.key) await this.context.secrets.store(keySlot(config), input.key);
    }
    await this.context.globalState.update(slot, config);
    return '已保存。';
  }

  private normalize({key: _key, ...config}: SettingsInput): Settings {
    if (config.provider === 'demo') return {...initial, provider:'demo'};
    if (config.provider === 'unset') throw new Error('请选择服务商。');
    const preset = AI_PRESETS[config.provider];
    const endpoint = config.provider === 'compatible' ? config.endpoint : preset.endpoint;
    if (!config.model) throw new Error('请输入模型名称。');
    return {...config, endpoint:chatCompletionsUrl(endpoint)};
  }

  private remote(config: Settings, key: string) {
    const endpoint = chatCompletionsUrl(config.endpoint);
    const host = new URL(endpoint).hostname;
    if (!key && !['localhost','127.0.0.1','[::1]'].includes(host)) throw new Error('请输入 API Key。');
    return new OpenAICompatibleProvider({endpoint, key, model:config.model, sendUsage:config.usage});
  }
}

function hasRemote(config: Settings) {
  return config.provider !== 'demo' && config.provider !== 'unset';
}

function keySlot(config: Settings) {
  return slot + '.key.' + config.provider + ':' + config.endpoint;
}
