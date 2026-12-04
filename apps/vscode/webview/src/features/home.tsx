import { continueSave, enter, navigate, openSettings, useReader } from '../store';
import { Notices, PageHeader } from './common';

export function Home() {
  const {saves,loading,notice} = useReader();
  const recent = saves[0];
  return <main className="home">
    <div className="hero">
      <div className="hero-shade" />
      <div className="hero-content">
        <div className="wordmark">DevRealm</div>
        <h1>问道</h1>
        <p>天地浩瀚，万般因果，皆由此始。</p>
      </div>
    </div>
    <div className="home-actions">
      {recent && <button className="primary" disabled={loading} onClick={() => continueSave(recent.id)}>
        <span>{loading ? '正在打开…' : '继续旅程'}</span><span aria-hidden="true">›</span>
      </button>}
      <button className={recent ? 'secondary' : 'primary'} disabled={loading} onClick={enter}>
        <span>开启新的人生</span><span aria-hidden="true">›</span>
      </button>
      {recent && <p className="recent">{recent.player} <span aria-hidden="true">·</span> {recent.location}</p>}
      <div className="home-links">
        <button className="quiet" disabled={loading} onClick={() => navigate('saves')}>存档管理</button>
        <span aria-hidden="true">·</span>
        <button className="quiet" disabled={loading} onClick={() => openSettings()}>AI 设置</button>
      </div>
      <Notices text={notice?.message} />
    </div>
  </main>;
}

export function Saves() {
  const {saves,damaged,loading,notice} = useReader();
  return <>
    <PageHeader title="存档管理" back={() => navigate('home')} />
    <main className="page-scroll page-padding">
      <h1>旧游</h1>
      {!saves.length && <p className="muted">暂无存档。</p>}
      <div className="save-list">
        {saves.map(save => <button key={save.id} className="save-row" disabled={loading} onClick={() => continueSave(save.id)}>
          <span><strong>{save.player}</strong><small>{save.location}</small></span>
          <span><small>{new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium'}).format(save.updatedAt)}</small><small>{save.turns} 回合</small></span>
        </button>)}
      </div>
      <Notices text={notice?.message ?? (damaged ? '有 ' + damaged + ' 份存档无法读取。' : undefined)} />
    </main>
  </>;
}
