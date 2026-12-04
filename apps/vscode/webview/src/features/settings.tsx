import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AI_PROVIDERS, type ModelOption, type ProviderId, type PublicSettings } from '../../../protocol';
import { navigate, send, useReader } from '../store';
import { Notices, PageHeader } from './common';
import { Icon } from './icons';

function normalizeEndpointKey(url: string) {
  return url.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
}

export function Settings({settings}: {settings:PublicSettings}) {
  const {settingsBack,settingStatus,modelLists} = useReader();
  const initialProvider: ProviderId = settings.provider === 'unset' ? 'copilot' : settings.provider;
  const [provider,setProvider] = useState<ProviderId>(initialProvider);
  const [endpoint,setEndpoint] = useState(settings.endpoint);
  const [model,setModel] = useState(settings.model);
  const [key,setKey] = useState('');
  const [usage,setUsage] = useState(settings.usage);
  const [waiting,setWaiting] = useState<'save'|'test'>();
  const [refreshing,setRefreshing] = useState(false);

  const copilot = provider === 'copilot';
  const compatible = provider === 'compatible';
  const allowManual = provider === 'deepseek' || provider === 'openai';
  const list = compatible ? undefined : modelLists[provider];
  const loadingModels = !compatible && !list;
  const models = list?.models ?? [];
  const selectedModel = model || (!compatible ? models[0]?.id ?? '' : '');
  const selectedModelListed = models.some(option => option.id === selectedModel);

  const savedProfile = provider === settings.provider
    ? {endpoint: settings.endpoint, model: settings.model, usage: settings.usage, hasKey: settings.hasKey}
    : settings.profiles?.[provider];
  const useSavedKey = !!savedProfile?.hasKey
    && (!compatible || normalizeEndpointKey(savedProfile.endpoint) === normalizeEndpointKey(endpoint));

  const canApply = !loadingModels && !!selectedModel.trim()
    && (!compatible || !!endpoint.trim())
    && (!copilot || selectedModelListed);

  const isDirty = provider !== settings.provider
    || selectedModel.trim() !== settings.model
    || (compatible && normalizeEndpointKey(endpoint) !== normalizeEndpointKey(settings.endpoint))
    || (!copilot && usage !== settings.usage)
    || !!key.trim();

  useEffect(() => {
    if (!settingStatus) return;
    setWaiting(undefined);
    if (settingStatus.operation === 'save' && !settingStatus.error) setKey('');
  },[settingStatus]);

  useEffect(() => {
    if (!compatible && !list) send({type:'models', provider, refresh: copilot});
  },[provider, compatible, copilot, list]);

  useEffect(() => setRefreshing(false),[list]);

  function change(next: ProviderId) {
    setProvider(next);
    setKey('');
    setRefreshing(false);
    useReader.setState({settingStatus:undefined});
    const saved = next === settings.provider
      ? {endpoint: settings.endpoint, model: settings.model, usage: settings.usage}
      : settings.profiles?.[next];
    setModel(saved?.model ?? '');
    setEndpoint(saved?.endpoint ?? '');
    setUsage(saved?.usage ?? false);
  }

  function apply(operation: 'save'|'test') {
    if (!canApply || waiting) return;
    setWaiting(operation);
    send({type:'settings', operation, settings:{
      provider, endpoint:endpoint.trim(), model:selectedModel.trim(), key:key.trim(), usage,
    }});
  }

  const noticeText = waiting || refreshing ? undefined
    : settingStatus
      ? (settingStatus.operation === 'test' && !settingStatus.error && isDirty
        ? '连接成功，点击保存以生效。' : settingStatus.message)
      : list?.error;
  const noticeTone = settingStatus ? (settingStatus.error ? 'error' : 'success')
    : list?.error ? 'error' : 'info';

  return <>
    <PageHeader title="AI 设置" back={() => navigate(useReader.getState().settings?.provider === 'unset' && settingsBack === 'create' ? 'home' : settingsBack)} />
    <main className="page-scroll page-padding">
      <div className="page-container">
        <h1>AI 设置</h1>
        <form onSubmit={event => { event.preventDefault(); if (isDirty) apply('save'); }}>
          <fieldset disabled={!!waiting} className="form-fields">
            <label>服务商
              <select value={provider} onChange={event => change(event.target.value as ProviderId)} required>
                {Object.entries(AI_PROVIDERS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>

            {compatible && <label>接口地址
              <input type="url" required maxLength={350} value={endpoint} placeholder="https://example.com/v1"
                onChange={event => setEndpoint(event.target.value)} />
            </label>}

            {!copilot && <label>API Key
              <input type="password" autoComplete="off" maxLength={5000} value={key}
                placeholder={useSavedKey ? '已保存（留空沿用）' : '输入 API Key'}
                onChange={event => setKey(event.target.value)} />
            </label>}

            {compatible ? <label>模型
              <input value={model} maxLength={256} required placeholder="输入模型 ID"
                onChange={event => setModel(event.target.value)} />
            </label> : <ModelField
              value={selectedModel}
              models={models}
              loading={loadingModels}
              refreshing={refreshing}
              allowManual={allowManual}
              unavailable={copilot && !!selectedModel && !selectedModelListed}
              onChange={setModel}
              onRefresh={() => {
                setRefreshing(true);
                useReader.setState({settingStatus:undefined});
                send({type:'models', provider, refresh: true});
              }}
            />}

            {!copilot && <details>
              <summary>高级设置</summary>
              <label className="check">
                <input type="checkbox" checked={usage} onChange={event => setUsage(event.target.checked)} />
                记录模型 Token 用量
              </label>
            </details>}

            <div className="settings-actions">
              <button type="button" className="secondary" disabled={!canApply} onClick={() => apply('test')}>
                {waiting === 'test' ? '正在测试…' : '测试连接'}
              </button>
              <button className="primary" disabled={!canApply || !isDirty}>
                {waiting === 'save' ? '保存中…' : isDirty ? '保存' : '已保存'}
              </button>
            </div>
          </fieldset>
          <Notices tone={noticeTone} text={noticeText} />
        </form>
      </div>
    </main>
  </>;
}

function ModelField({value, models, loading, refreshing, allowManual, unavailable, onChange, onRefresh}: {
  value: string;
  models: ModelOption[];
  loading: boolean;
  refreshing: boolean;
  allowManual: boolean;
  unavailable: boolean;
  onChange: (next: string) => void;
  onRefresh: () => void;
}) {
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [activeIndex,setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = models.find(item => item.id === value);
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? models.filter(item => item.id.toLowerCase().includes(normalizedQuery) || item.name.toLowerCase().includes(normalizedQuery))
    : models;

  useEffect(() => {
    if (!open) { setQuery(''); return; }
    setActiveIndex(0);
    if (!allowManual && models.length > 8) searchRef.current?.focus();
    const closeOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  },[open, allowManual, models.length]);

  function selectOption(id: string) {
    onChange(id);
    setOpen(false);
    setQuery('');
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') { setOpen(false); return; }
    if (!open) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(index => filtered.length ? (index + 1) % filtered.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(index => filtered.length ? (index - 1 + filtered.length) % filtered.length : 0);
    } else if (event.key === 'Enter' && filtered[activeIndex]) {
      event.preventDefault();
      selectOption(filtered[activeIndex].id);
    }
  }

  const displayLabel = loading ? '加载中…'
    : selected ? selected.name
    : value ? (unavailable ? `${value}（不可用）` : value)
    : '选择模型';

  return <div className="field-block" ref={rootRef} onKeyDown={onKeyDown}>
    <div className="model-label-row">
      <span>模型</span>
      <button type="button" className="quiet with-icon" disabled={loading || refreshing} onClick={onRefresh}>
        <Icon name="refresh" />{refreshing ? '刷新中…' : '刷新'}
      </button>
    </div>
    <div className="combo">
      {allowManual ? <div className="combo-input-wrap">
        <input value={value} maxLength={256} required disabled={loading}
          placeholder={loading ? '加载中…' : '选择或输入模型 ID'}
          onFocus={() => setOpen(true)}
          onChange={event => {
            onChange(event.target.value);
            setQuery(event.target.value);
            setOpen(true);
          }} />
        <button type="button" className="combo-toggle" aria-label="展开模型列表" aria-expanded={open} disabled={loading}
          onClick={() => { setQuery(''); setOpen(prev => !prev); }}><Icon name="down" /></button>
      </div> : <button type="button" className={'combo-trigger' + (!value ? ' combo-placeholder' : '')}
        aria-expanded={open} disabled={loading} onClick={() => setOpen(prev => !prev)}>
        <span className="combo-value">{displayLabel}</span>
        <Icon name="down" className="combo-chevron" />
      </button>}

      {open && !loading && <div className="combo-menu" role="listbox" aria-label="模型列表">
        {!allowManual && models.length > 8 && <div className="combo-search">
          <input ref={searchRef} type="search" value={query} placeholder="筛选模型…"
            onChange={event => { setQuery(event.target.value); setActiveIndex(0); }} />
        </div>}
        <div className="combo-list">
          {filtered.length ? filtered.map((item, index) => {
            const isSelected = item.id === value;
            return <button type="button" key={item.id} role="option" aria-selected={isSelected}
              className={'combo-option' + (isSelected ? ' selected' : '') + (index === activeIndex ? ' active' : '')}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => selectOption(item.id)}>
              <span className="combo-option-main">
                <strong>{item.name}</strong>
                {item.id !== item.name && <small>{item.id}</small>}
              </span>
              {isSelected && <Icon name="check" className="combo-check" />}
            </button>;
          }) : <div className="combo-empty">
            {allowManual ? '无匹配目录项，可直接输入模型 ID 保存' : '没有匹配的模型'}
          </div>}
        </div>
      </div>}
    </div>
  </div>;
}
