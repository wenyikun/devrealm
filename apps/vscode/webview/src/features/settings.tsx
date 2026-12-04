import { useEffect, useState } from 'react';
import { AI_PRESETS, type PublicSettings, type SettingsInput } from '../../../protocol';
import { navigate, send, useReader } from '../store';
import { Notices, PageHeader } from './common';

export function Settings({settings}: {settings:PublicSettings}) {
  const {settingsBack,settingStatus,copilotModels} = useReader();
  const [provider,setProvider] = useState(settings.provider === 'unset' ? 'copilot' : settings.provider);
  const [endpoint,setEndpoint] = useState(settings.endpoint);
  const [model,setModel] = useState(settings.model);
  const [key,setKey] = useState('');
  const [usage,setUsage] = useState(settings.usage);
  const [waiting,setWaiting] = useState<'save'|'test'|'models'>();
  const copilot = provider === 'copilot';
  const selectedModelListed = copilotModels.some(option => option.id === model);
  const canApply = !copilot || !!model;

  useEffect(() => {
    if (!settingStatus) return;
    setWaiting(undefined);
    if (settingStatus.operation === 'save' && !settingStatus.error) setKey('');
  },[settingStatus]);

  function change(next: Exclude<SettingsInput['provider'],'unset'>) {
    setProvider(next);
    setKey('');
    if (next === settings.provider) {
      setModel(settings.model); setEndpoint(settings.endpoint); return;
    }
    const preset = AI_PRESETS[next];
    setEndpoint(preset.endpoint);
    setModel(preset.model);
  }

  function apply(operation: 'save'|'test') {
    if (!canApply || waiting) return;
    setWaiting(operation);
    send({type:'settings',operation,settings:{provider,endpoint,model,key,usage}});
  }

  const useSavedKey = settings.hasKey && provider === settings.provider && settings.endpoint === endpoint;
  return <>
    <PageHeader title="AI 设置" back={() => navigate(useReader.getState().settings?.provider === 'unset' && settingsBack === 'create' ? 'home' : settingsBack)} />
    <main className="page-scroll page-padding">
      <h1>AI 设置</h1>
      <form onSubmit={event => { event.preventDefault(); apply('save'); }}>
        <fieldset disabled={!!waiting} className="form-fields">
          <label>服务商<select value={provider} onChange={event => change(event.target.value as typeof provider)} required>
            {Object.entries(AI_PRESETS).map(([id,item]) => <option key={id} value={id}>{item.label}</option>)}
          </select></label>
          {copilot && <>
            <div className="copilot-model-picker">
              <label>Copilot 模型<select value={model} onChange={event => setModel(event.target.value)} required>
                <option value="" disabled>选择模型</option>
                {model && !selectedModelListed && <option value={model}>{model}</option>}
                {copilotModels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
              <button type="button" className="secondary" onClick={() => {
                setWaiting('models');
                send({type:'copilotModels'});
              }}>{waiting === 'models' ? '加载中…' : copilotModels.length ? '刷新模型' : '加载模型'}</button>
            </div>
            <p className="muted">使用 VS Code 的 GitHub Copilot 登录与授权。</p>
          </>}
          {!copilot && <>
            {provider === 'compatible' && <label>接口地址<input type="url" required maxLength={350} value={endpoint} placeholder="https://example.com/v1" onChange={event => setEndpoint(event.target.value)} /></label>}
            <label>API Key<input type="password" autoComplete="off" maxLength={5000} value={key}
              placeholder={useSavedKey ? '已保存' : '输入 API Key'} onChange={event => setKey(event.target.value)} /></label>
            <label>模型<input value={model} maxLength={120} required onChange={event => setModel(event.target.value)} /></label>
            <details>
              <summary>高级设置</summary>
              <label className="check"><input type="checkbox" checked={usage} onChange={event => setUsage(event.target.checked)} /> 记录模型 Token 用量</label>
            </details>
          </>}
          <div className="settings-actions">
            <button type="button" className="secondary" disabled={!canApply} onClick={() => apply('test')}>
              {waiting === 'test' ? '正在测试…' : '测试连接'}
            </button>
            <button className="primary" disabled={!canApply}>{waiting === 'save' ? '保存中…' : '保存'}</button>
          </div>
        </fieldset>
        <Notices text={waiting ? undefined : settingStatus?.message}/>
      </form>
    </main>
  </>;
}
