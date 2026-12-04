import { useState } from 'react';
import { continueSave, deleteSave, enter, navigate, openSettings, purgeDamagedSaves, useReader } from '../store';
import { formatSaveTime, Notices, PageHeader } from './common';
import { Icon } from './icons';

export function Home() {
  const {saves,loading,notice} = useReader();
  const recent = saves[0];

  return <main className="home">
    <div className="hero">
      <div className="hero-shade" />
      <div className="hero-content">
        <div className="hero-mark" aria-hidden="true" />
        <h1>问道</h1>
        <p>天地浩瀚，万般因果，皆由此始。</p>
      </div>
    </div>
    <div className="home-actions">
      {recent && <button type="button" className="primary" disabled={loading} onClick={() => continueSave(recent.id)}>
        <span>{loading ? '正在打开…' : '继续旅程'}</span><Icon name="next" />
      </button>}
      <button type="button" className={recent ? 'secondary' : 'primary'} disabled={loading} onClick={enter}>
        <span>开启新的人生</span><Icon name="next" />
      </button>
      {recent && <p className="recent">{recent.player} <span aria-hidden="true">·</span> {recent.realm} <span aria-hidden="true">·</span> {recent.location}</p>}
      <div className="home-links">
        <button type="button" className="quiet with-icon" disabled={loading} onClick={() => navigate('saves')}>
          <Icon name="archive" />存档管理
        </button>
        <button type="button" className="quiet with-icon" disabled={loading} onClick={() => openSettings()}>
          <Icon name="settings" />AI 设置
        </button>
      </div>
      <Notices tone="error" text={notice?.message} />
    </div>
  </main>;
}

export function Saves() {
  const {saves,damaged,loading,notice} = useReader();
  const [confirming,setConfirming] = useState<string | null>(null);

  return <>
    <PageHeader title="存档管理" back={() => navigate('home')} />
    <main className="page-scroll page-padding">
      <div className="page-container">
        <h1>旧游</h1>
        {!saves.length && <p className="muted">暂无存档。</p>}
        <div className="save-list">
          {saves.map(save => {
            const isConfirming = confirming === save.id;
            return <div key={save.id} className="save-item">
              <button type="button" className="save-row" disabled={loading} onClick={() => continueSave(save.id)}>
                <span>
                  <strong>{save.player}</strong>
                  <small>{save.realm} · {save.location}</small>
                </span>
                <span>
                  <small>{formatSaveTime(save.updatedAt)}</small>
                  <small>{save.turns ? `第 ${save.turns} 回` : '开篇'}</small>
                </span>
              </button>
              <div className="save-del">
                {isConfirming ? <>
                  <button type="button" className="quiet danger" disabled={loading} onClick={() => {
                    setConfirming(null);
                    deleteSave(save.id);
                  }}>删除</button>
                  <button type="button" className="quiet" disabled={loading} onClick={() => setConfirming(null)}>取消</button>
                </> : <button type="button" className="quiet save-delete" aria-label={`删除 ${save.player} 的存档`} disabled={loading}
                  onClick={() => setConfirming(save.id)}><Icon name="trash" /></button>}
              </div>
            </div>;
          })}
        </div>
        <Notices tone="error" text={notice?.message} />
        {damaged > 0 && <Notices tone="error" text={`有 ${damaged} 份存档无法读取。`}>
          <button type="button" className="quiet danger" disabled={loading} onClick={purgeDamagedSaves}>清理</button>
        </Notices>}
      </div>
    </main>
  </>;
}
