import { useEffect, useRef, useState, type FormEvent } from 'react';
import { profileSchema, type Profile } from '@devrealm/core';
import { navigate, send, submit, useReader } from '../store';
import { Notices, PageHeader, Paragraphs } from './common';
import { Icon } from './icons';

const origins = [
  ['village','山村少年','夜半剑光坠院，初触仙缘'],
  ['clan','没落世家','携灵印入坊市，旧仇在侧'],
  ['swordsman','江湖游侠','赤水见灵舟，险中求仙'],
  ['servant','宗门杂役','试剑坪拾玉牌，叩问仙门'],
  ['custom','自定义出身',''],
] as const;

export function Create() {
  const {pending,retry,notice} = useReader();
  const carry = pending?.request ?? retry;
  const preserved = carry?.type === 'start' ? carry.profile : undefined;
  const [name,setName] = useState(preserved?.name ?? '');
  const [address,setAddress] = useState(preserved?.address ?? '');
  const [origin,setOrigin] = useState<Profile['origin']>(preserved?.origin ?? 'village');
  const [background,setBackground] = useState(preserved?.background ?? '');
  const [error,setError] = useState('');
  const draftEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pending?.draft) draftEnd.current?.scrollIntoView({block: 'nearest'});
  }, [pending?.draft]);

  function start(event: FormEvent) {
    event.preventDefault();
    const result = profileSchema.safeParse({name,address,origin,background:origin === 'custom' ? background : ''});
    if (!result.success) { setError(!name.trim() ? '请输入姓名。' : '请输入自定义出身。'); return; }
    setError('');
    const request = retry?.type === 'start' && JSON.stringify(retry.profile) === JSON.stringify(result.data)
      ? retry : {type:'start' as const,id:crypto.randomUUID(),profile:result.data};
    submit(request);
  }

  return <>
    <PageHeader title="开启新的人生" back={() => navigate('home')}/>
    <main className="page-scroll page-padding">
      <div className="page-container">
        <h1>你从何处而来？</h1>
        <form onSubmit={start}>
          <fieldset disabled={!!pending} className="form-fields">
            <label>姓名
              <input value={name} placeholder="陆长生" maxLength={36} required
                onChange={event => { setName(event.target.value); setError(''); }} />
            </label>
            <label>称谓 <small>选填</small>
              <input value={address} placeholder="少侠、姑娘……" maxLength={18} onChange={event => setAddress(event.target.value)} />
            </label>
            <fieldset className="origin-list"><legend>出身</legend>
              {origins.map(([id,title,description]) => <label key={id} className={'origin ' + (origin === id ? 'selected' : '')}>
                <input type="radio" name="origin" value={id} checked={origin === id} onChange={() => setOrigin(id)} />
                <span>{title}{description && <small>{description}</small>}</span>
              </label>)}
            </fieldset>
            {origin === 'custom' && <label>出身经历
              <textarea required maxLength={240} rows={3} value={background}
                onChange={event => { setBackground(event.target.value); setError(''); }}
                placeholder="你从哪里来？此前靠什么为生？" />
            </label>}
          </fieldset>
          <Notices tone="error" text={error || notice?.message}/>
          {pending
            ? <div className="progress" role="status"><span className="pulse"/>
              {pending.repairing ? '正在补录回合记录…' : pending.draft ? '正在写下开篇…' : '正在等待模型输出…'}
              <button type="button" className="quiet" onClick={() => send({type:'cancel',id:pending.id})}>取消</button>
            </div>
            : <button className="primary form-submit">
              {retry?.type === 'start' ? '再试一次' : '踏入此世'} <Icon name="next" />
            </button>}
        </form>
        {pending?.draft && <div className="prose opening-draft">
          <Paragraphs body={pending.draft} streaming />
          <div ref={draftEnd} />
        </div>}
      </div>
    </main>
  </>;
}
