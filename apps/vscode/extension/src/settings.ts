import { z } from 'zod';
import type { ExtensionContext } from 'vscode';
import { OpenAICompatibleProvider, chatCompletionsUrl, fetchPiCatalog, listPiModels, piCatalogModel, piProvider, type PiProviderId } from '@devrealm/ai';
import { settingFields, type ModelProvider, type ProviderId, type PublicSettings, type SavedProviderProfile, type SettingsInput } from '../../protocol';
import type { Copilot } from './copilot';

const slot = 'ai.settings.v1';
const profilesSlot = 'ai.profiles.v1';
type Settings = Omit<PublicSettings,'hasKey'|'profiles'>;
const initial: Settings = {provider:'unset', endpoint:'',model:'',usage:false};
const storedProfileSchema = z.object({
  endpoint: z.string().trim().max(350),
  model: z.string().trim().max(256),
  usage: z.boolean(),
}).strict();
type StoredProfile = z.infer<typeof storedProfileSchema>;

export class SettingsStore {
  constructor(private readonly context: ExtensionContext, private readonly copilot: Copilot) {}

  private current() {
    const result = settingFields.safeParse(this.context.globalState.get(slot));
    return result.success ? result.data : initial;
  }

  private storedProfiles(): Partial<Record<ProviderId, StoredProfile>> {
    const raw = this.context.globalState.get(profilesSlot);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result: Partial<Record<ProviderId, StoredProfile>> = {};
    for (const [provider, value] of Object.entries(raw)) {
      if (provider === 'unset') continue;
      const parsed = storedProfileSchema.safeParse(value);
      if (parsed.success) result[provider as ProviderId] = parsed.data;
    }
    return result;
  }

  async read(): Promise<PublicSettings> {
    const settings = this.current();
    const stored = this.storedProfiles();
    if (settings.provider !== 'unset' && !stored[settings.provider]) {
      stored[settings.provider] = {endpoint: settings.endpoint, model: settings.model, usage: settings.usage};
    }
    const profiles: Partial<Record<ProviderId, SavedProviderProfile>> = {};
    for (const [provider, item] of Object.entries(stored) as [ProviderId, StoredProfile][]) {
      const hasKey = provider !== 'copilot'
        && !!await this.context.secrets.get(keySlot({provider, endpoint: item.endpoint, model: item.model, usage: item.usage}));
      profiles[provider] = {...item, hasKey};
    }
    const hasKey = hasRemote(settings) && !!await this.context.secrets.get(keySlot(settings));
    return {...settings, hasKey, profiles};
  }

  async provider() {
    const settings = this.current();
    return this.configuredProvider(settings);
  }

  async listModels(provider: ModelProvider, refresh = true) {
    if (provider === 'copilot') return {models:await this.copilot.list()};
    if (!refresh) return {models:listPiModels(provider, this.cachedCatalog(provider))};
    try {
      const catalog = await fetchPiCatalog(provider);
      const models = listPiModels(provider, catalog);
      if (!models.length) throw new Error('Pi 模型目录未返回可用的文字模型。');
      await this.context.globalState.update(catalogSlot(provider), catalog);
      return {models};
    } catch {
      const cached = this.cachedCatalog(provider);
      return {
        models:listPiModels(provider, cached),
        error:cached ? '目录刷新失败，显示上次同步的模型。' : '目录刷新失败，显示内置模型。',
      };
    }
  }

  private cachedCatalog(provider: PiProviderId) {
    const result = piCatalogModel.array().safeParse(this.context.globalState.get(catalogSlot(provider)));
    return result.success ? result.data : undefined;
  }

  async test(input: SettingsInput) {
    const config = this.normalize(input);
    const provider = await this.configuredProvider(config, input.key);
    await provider.complete({
      messages:[{role:'user',content:'请只回复 OK。'}],
      signal:AbortSignal.timeout(20_000), onText: () => undefined,
    });
    return '连接成功。';
  }

  async save(input: SettingsInput) {
    const config = this.normalize(input);
    if (config.provider === 'copilot') {
      await this.copilot.requireModel(config.model);
    } else {
      const key = input.key || await this.context.secrets.get(keySlot(config)) || '';
      this.apiProvider(config, key);
      if (input.key) await this.context.secrets.store(keySlot(config), input.key);
    }
    await this.context.globalState.update(slot, config);
    if (config.provider !== 'unset') {
      const profiles = this.storedProfiles();
      profiles[config.provider] = {endpoint: config.endpoint, model: config.model, usage: config.usage};
      await this.context.globalState.update(profilesSlot, profiles);
    }
    return '已保存。';
  }

  private normalize({key: _key, ...config}: SettingsInput): Settings {
    if (config.provider === 'unset') throw new Error('请选择服务商。');
    if (config.provider === 'copilot') {
      if (!config.model) throw new Error('请先加载并选择 GitHub Copilot 模型。');
      return {...initial, provider:'copilot', model:config.model};
    }
    if (!config.model) throw new Error('请输入模型名称。');
    const legacy = legacyEndpoint(config.provider);
    const endpoint = config.provider === 'compatible' || legacy
      ? chatCompletionsUrl(config.endpoint || legacy)
      : '';
    return {...config, endpoint};
  }

  private async configuredProvider(config: Settings, inputKey = '') {
    if (config.provider === 'copilot') return this.copilot.provider(config.model);
    if (!hasRemote(config)) throw new Error('请先在 AI 设置中选择服务商。');
    const key = inputKey || await this.context.secrets.get(keySlot(config)) || '';
    return this.apiProvider(config, key);
  }

  private apiProvider(config: Settings, key: string) {
    const {provider, model, usage} = config;
    if (provider === 'copilot' || provider === 'unset') throw new Error('请选择 API 服务商。');
    const legacy = legacyEndpoint(provider);
    const endpoint = config.endpoint ? chatCompletionsUrl(config.endpoint) : legacy;
    if (provider !== 'compatible' && endpoint === legacy) {
      if (!key) throw new Error('请输入 API Key。');
      const entry = this.cachedCatalog(provider)?.find(item => item.id === model);
      const client = piProvider(provider, model, key, usage, entry);
      if (client) return client;
      if (!legacy) throw new Error('模型不在目录中，请从列表选择。');
    }
    const url = new URL(chatCompletionsUrl(endpoint));
    if (!key && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('请输入 API Key。');
    return new OpenAICompatibleProvider({endpoint:url.href, key, model, sendUsage:usage});
  }
}

function catalogSlot(provider: PiProviderId) {
  return `ai.catalog.v1.${provider}`;
}

function legacyEndpoint(provider: Settings['provider']) {
  if (provider === 'deepseek') return 'https://api.deepseek.com/chat/completions';
  if (provider === 'openai') return 'https://api.openai.com/v1/chat/completions';
  return '';
}

function hasRemote(config: Settings) {
  return config.provider !== 'copilot' && config.provider !== 'unset';
}

function keySlot(config: Settings) {
  return slot + '.key.' + config.provider + ':' + config.endpoint;
}
