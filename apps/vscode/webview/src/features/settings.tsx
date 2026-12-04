import { useEffect, useState } from 'react';
import { AI_PRESETS, type PublicSettings, type SettingsInput } from '../../../protocol';
import { navigate, send, useReader } from '../store';
import { Notices, PageHeader } from './common';

export function Settings({settings}: {settings:PublicSettings}) {
  const {settingsBack,settingStatus} = useReader();
  const [provider,setProvider] = useState(settings.provider);
  const [endpoint,setEndpoint] = useState(settings.endpoint);
  const [model,setModel] = useState(settings.model);
  const [key,setKey] = useState('');
  const [usage,setUsage] = useState(settings.usage);
  const [waiting,setWaiting] = useState<'save'|'test'>();
  const remote = provider !== 'unset' && provider !== 'demo';

  useEffect(() => {
    if (!settingStatus) return;
    setWaiting(undefined);
    if (settingStatus.operation === 'save' && !settingStatus.error) setKey('');
  },[settingStatus]);

  function change(next: SettingsInput['provider']) {
    setProvider(next);
    setKey('');
    if (next === settings.provider) {
      setModel(settings.model); setEndpoint(settings.endpoint); return;
    }
    const preset = next === 'demo' || next === 'unset' ? {endpoint:'',model:''} : AI_PRESETS[next];
    setEndpoint(preset.endpoint);
    setModel(preset.model);
  }

  function apply(operation: 'save'|'test') {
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
          <label>服务商<select value={provider} onChange={event => change(event.target.value as SettingsInput['provider'])} required>
            <option value="unset" disabled>选择服务商</option>
            {Object.entries(AI_PRESETS).map(([id,item]) => <option key={id} value={id}>{item.label}</option>)}
            <option value="demo">本地预览</option>
          </select></label>
          {remote && <>
            {provider === 'compatible' && <label>接口地址<input type="url" required maxLength={350} value={endpoint} placeholder="https://example.com/v1" onChange={event => setEndpoint(event.target.value)} /></label>}
            <label>API Key<input type="password" autoComplete="off" maxLength={5000} value={key}
              placeholder={useSavedKey ? '已保存' : '输入 API Key'} onChange={event => setKey(event.target.value)} /></label>
            <label>模型<input value={model} maxLength={120} required onChange={event => setModel(event.target.value)} /></label>
            <details>
              <summary>高级设置</summary>
              <label className="check"><input type="checkbox" checked={usage} onChange={event => setUsage(event.target.checked)} /> 记录模型 Token 用量</label>
            </details>
          </>}
          {provider === 'demo' && <p className="muted">可离线试用开局和操作。自由叙事需要连接模型。</p>}
          <div className="settings-actions">
            <button type="button" className="secondary" disabled={provider === 'unset'} onClick={() => apply('test')}>
              {waiting === 'test' ? '正在测试…' : '测试连接'}
            </button>
            <button className="primary" disabled={provider === 'unset'}>{waiting === 'save' ? '保存中…' : '保存'}</button>
          </div>
        </fieldset>
        <Notices text={waiting ? undefined : settingStatus?.message}/>
      </form>
    </main>
  </>;
}
