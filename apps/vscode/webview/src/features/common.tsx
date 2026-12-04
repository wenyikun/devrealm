import type { ReactNode } from 'react';

export function PageHeader({title, back, action}: {title:string; back:()=>void; action?: ReactNode}) {
  return <header className="subhead">
    <button type="button" className="back" onClick={back} aria-label="返回"><span aria-hidden="true">‹</span></button>
    <span>{title}</span>
    {action && <div className="ml-auto">{action}</div>}
  </header>;
}

export function Notices({text, children}: {text?: string; children?: ReactNode}) {
  if (!text) return null;
  return <div className="notice" role="status"><span>{text}</span>{children}</div>;
}

export function Paragraphs({body}: {body: string}) {
  return <>{body.split(/\n+/).filter(line => line.trim()).map((line,index) => <p key={index}>{line.trim()}</p>)}</>;
}

export function sceneTime(minute: number) {
  const hours = Math.floor((minute % 1440) / 60);
  if (hours < 5 || hours >= 22) return '深夜';
  if (hours < 8) return '清晨';
  if (hours < 11) return '上午';
  if (hours < 14) return '午间';
  if (hours < 17) return '午后';
  if (hours < 19) return '黄昏';
  return '入夜';
}
