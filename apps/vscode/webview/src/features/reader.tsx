import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { ReaderGame, ReaderTurn } from '../../../protocol';
import { dismissNotice, draft, navigate, openSettings, send, submit, useReader } from '../store';
import { PageHeader, Paragraphs, sceneTime } from './common';
import { Icon } from './icons';

export function Reader({game}: {game:ReaderGame}) {
  const {draft:text, pending, retry, notice, settings} = useReader();
  const [history,setHistory] = useState<'list' | number | null>(null);
  const viewport = useRef<HTMLElement>(null);
  const readingPosition = useRef<{saveId:string; revision:number; top:number}>(null);

  const current = game.turns.at(-1)!;
  const request = pending?.request.type === 'act' ? pending.request : undefined;
  const pendingInput = request?.action.input;
  const pendingAction = pendingInput?.kind === 'free' ? pendingInput.text
    : current.options.find(option => option.id === pendingInput?.optionId)?.text;
  const visibleTurn = current.number + (request ? 1 : 0);
  const previousTurn = typeof history === 'number' ? game.turns.find(turn => turn.number === history) : undefined;

  useLayoutEffect(() => {
    const position = readingPosition.current;
    if (viewport.current) {
      viewport.current.scrollTop = history === null && position?.saveId === game.id
        && position.revision === visibleTurn ? position.top : 0;
    }
  },[game.id,visibleTurn,history]);

  useEffect(() => {
    const node = viewport.current;
    if (!request || !pending?.draft || !node) return;
    if (node.scrollHeight - node.scrollTop - node.clientHeight < 120) node.scrollTop = node.scrollHeight;
  }, [request, pending?.draft]);

  function rememberPosition() {
    readingPosition.current = {saveId:game.id,revision:current.number,top:viewport.current?.scrollTop ?? 0};
  }

  function act(optionId?: string) {
    if (settings?.provider === 'unset') { openSettings(); return; }
    if (pending || (!optionId && !text.trim())) return;
    rememberPosition();
    submit({
      type:'act',saveId:game.id,revision:game.revision,
      action:{id:crypto.randomUUID(),input:optionId ? {kind:'option',optionId} : {kind:'free',text:text.trim()}},
    });
  }

  function free(event: FormEvent) {
    event.preventDefault();
    act();
  }

  if (history !== null) {
    const prevNumber = previousTurn && previousTurn.number > 0 ? previousTurn.number - 1 : null;
    const nextNumber = previousTurn && previousTurn.number < current.number - 1 ? previousTurn.number + 1 : null;

    return <>
      <PageHeader title={previousTurn?.number === 0 ? '往事 · 开篇' : previousTurn ? `往事 · 第 ${previousTurn.number} 回` : '往事'}
        back={() => setHistory(previousTurn ? 'list' : null)}
        action={previousTurn && <button type="button" className="quiet" onClick={() => setHistory(null)}>回到当前</button>} />
      <main ref={viewport} className="reading page-scroll">
        <div className="reading-content">
          {previousTurn ? <>
            <TurnText turn={previousTurn} />
            <nav className="history-pager" aria-label="往事翻页">
              <button type="button" className="quiet with-icon" disabled={prevNumber === null}
                onClick={() => prevNumber !== null && setHistory(prevNumber)}><Icon name="back" />上一回</button>
              {nextNumber !== null
                ? <button type="button" className="quiet with-icon" onClick={() => setHistory(nextNumber)}>下一回<Icon name="next" /></button>
                : <button type="button" className="quiet with-icon" onClick={() => setHistory(null)}>回到当前<Icon name="next" /></button>}
            </nav>
          </> : <ul className="history-list" aria-label="先前回合">
            {game.turns.slice(0,-1).reverse().map(turn => <li key={turn.number}>
              <button type="button" onClick={() => setHistory(turn.number)}>
                <span className="history-turn">{turn.number === 0 ? '开篇' : `第 ${turn.number} 回`}</span>
                <span className="history-entry">
                  <strong>{turn.title || turn.action || turn.location}</strong>
                  <small>{turn.location} · {sceneTime(turn.minute)}</small>
                </span>
                <Icon name="next" className="history-arrow" />
              </button>
            </li>)}
          </ul>}
        </div>
      </main>
    </>;
  }

  return <>
    <header className="reader-head">
      <div className="reader-title">
        <button type="button" className="back" disabled={!!pending} onClick={() => navigate('home')} aria-label="返回大厅">
          <Icon name="back" />
        </button>
        <div>
          <strong>问道</strong>
          <small>{current.number === 0 ? '开篇' : `第 ${current.number} 回`}</small>
        </div>
      </div>
      <div className="reader-tools">
        {game.turns.length > 1 && <button type="button" className="quiet" disabled={!!pending} onClick={() => {
          rememberPosition();
          setHistory('list');
        }}>往事</button>}
        <button type="button" className="realm with-icon" disabled={!!pending} onClick={() => navigate('world')} aria-label="打开角色与世界面板">
          {game.realm}<Icon name="next" />
        </button>
      </div>
    </header>
    <main ref={viewport} className="reading page-scroll">
      <div className="reading-content">
        <TurnText
          streaming={!!request}
          turn={request ? {
            action:pendingAction, location:current.location, minute:current.minute, body:pending?.draft ?? '',
          } : current} />
        {!pending && <section className="reader-actions" aria-label="行动">
          {!!current.options.length && <div className="choices" role="group" aria-label="行动建议">
            {current.options.map((option,index) => <button type="button" key={option.id} onClick={() => act(option.id)}>
              <span aria-hidden="true">{String.fromCharCode(65 + index)}</span>
              <span>{option.text}</span>
            </button>)}
          </div>}
          <form className="composer" onSubmit={free}>
            <textarea aria-label="自由行动" placeholder="你想做什么？"
              maxLength={1200} rows={1} value={text}
              onChange={event => draft(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter' && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button type="submit" aria-label="提交自由行动" title="发送" disabled={!text.trim()}><Icon name="send" /></button>
          </form>
        </section>}
      </div>
    </main>
    {pending ? <ReaderStatusBar kind="pending"
        message={pending.repairing ? '正在补录回合记录…' : pending.draft ? '正在续写…' : '正在等待模型输出…'}
        onAction={() => send({type:'cancel',id:pending.id})} />
      : notice && <ReaderStatusBar kind={notice.kind} message={notice.message}
        onDismiss={dismissNotice}
        onAction={retry?.type === 'act' ? () => {
          rememberPosition();
          submit(retry);
        } : undefined} />}
  </>;
}

function ReaderStatusBar({kind, message, onAction, onDismiss}: {
  kind:'pending'|'error'|'cancelled';
  message?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}) {
  return <footer className="reader-status-wrap" aria-label="续写状态">
    <div className={'reader-status reader-status--' + kind + ' reading-content'}>
      <span className={'reader-status-dot' + (kind === 'pending' ? ' pulse' : '')} aria-hidden="true" />
      <p className="reader-status-text" role={kind === 'error' ? 'alert' : 'status'}>
        {message || '续写未能完成，请稍后重试。'}
      </p>
      <div className="reader-status-actions">
        {onAction && <button className={kind === 'pending' ? 'quiet' : 'reader-status-btn'} type="button" onClick={onAction}>
          {kind === 'pending' ? '取消' : '重试'}
        </button>}
        {onDismiss && <button className="quiet reader-status-close" type="button" aria-label="关闭提示" onClick={onDismiss}>
          <Icon name="close" />
        </button>}
      </div>
    </div>
  </footer>;
}

function TurnText({turn, streaming = false}: {
  turn:Pick<ReaderTurn,'action'|'title'|'location'|'minute'|'body'>;
  streaming?: boolean;
}) {
  return <article>
    {turn.action && <p className="action-note">{turn.action}</p>}
    {turn.title && <h1>{turn.title}</h1>}
    <p className="scene">{turn.location} <span aria-hidden="true">·</span> {sceneTime(turn.minute)}</p>
    {turn.body
      ? <div className="prose"><Paragraphs body={turn.body} streaming={streaming} /></div>
      : streaming && <div className="prose" aria-hidden="true"><p><span className="caret" /></p></div>}
  </article>;
}

export function World({game}: {game:ReaderGame}) {
  const chapters = game.turns.filter(turn => turn.title);
  return <>
    <PageHeader title="角色与见闻" back={() => navigate('reader')}
      action={<button type="button" className="quiet with-icon" onClick={() => openSettings()}>
        <Icon name="settings" />AI 设置
      </button>} />
    <main className="page-scroll page-padding">
      <div className="page-container">
        <h1>{game.profile.name}</h1>
        <p className="scene">{game.realm}{game.profile.address && ' · ' + game.profile.address}</p>
        {game.profile.background && <p>{game.profile.background}</p>}
        <dl className="world-list">
          <div><dt>所在</dt><dd>{game.scene.location} · {sceneTime(game.scene.minute)}</dd></div>
          <div><dt>在场人物</dt><dd>{game.scene.present.join('、') || '独自一人'}</dd></div>
          <div><dt>见闻</dt><dd>{game.visited.join('、')}</dd></div>
          <div><dt>往事</dt><dd>{chapters.map(turn => turn.title).join('、') || '初入青岚'}</dd></div>
        </dl>
        {game.people.length > 0 && <section className="known-people" aria-label="人物见闻">
          <h2>人物</h2>
          {game.people.map(person => person.memories.length
            ? <details key={person.name}>
              <summary>{person.name}</summary>
              <ul>{person.memories.map((memory, index) => <li key={index}>{memory}</li>)}</ul>
            </details>
            : <p key={person.name}>{person.name}</p>)}
        </section>}
      </div>
    </main>
  </>;
}
