import type { ReactNode } from 'react';
import { Icon } from './icons';

export function formatSaveTime(timestamp: number) {
  const date = new Date(timestamp);
  const now = new Date();
  const time = date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit', hour12: false});
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (diffDays === 0) return `今天 ${time}`;
  if (diffDays === 1) return `昨天 ${time}`;
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function PageHeader({title, back, action}: {title:string; back:()=>void; action?: ReactNode}) {
  return <header className="subhead">
    <button type="button" className="back" onClick={back} aria-label="返回"><Icon name="back" /></button>
    <span className="subhead-title">{title}</span>
    {action && <div className="subhead-action">{action}</div>}
  </header>;
}

export function Notices({text, tone = 'info', children}: {
  text?: string;
  tone?: 'info' | 'success' | 'error';
  children?: ReactNode;
}) {
  if (!text) return null;
  return <div className={'notice notice--' + tone} role={tone === 'error' ? 'alert' : 'status'}>
    <span className="notice-text">{text}</span>
    {children}
  </div>;
}

export function Paragraphs({body, streaming = false}: {body: string; streaming?: boolean}) {
  const paragraphs = body.split(/\n+/).map(line => line.trim()).filter(Boolean);
  return <>{paragraphs.map((line,index) => <p key={index}>
    {line}
    {streaming && index === paragraphs.length - 1 && <span className="caret" aria-hidden="true" />}
  </p>)}</>;
}

export function sceneTime(minute: number) {
  const day = Math.floor(minute / 1440) + 1;
  const hours = Math.floor((minute % 1440) / 60);
  const period = hours < 5 || hours >= 22 ? '深夜'
    : hours < 8 ? '清晨'
    : hours < 11 ? '上午'
    : hours < 14 ? '午间'
    : hours < 17 ? '午后'
    : hours < 19 ? '黄昏'
    : '入夜';
  return day > 1 ? `第 ${day} 日 · ${period}` : period;
}
