import { useEffect } from 'react';
import { Create } from './features/create';
import { Home, Saves } from './features/home';
import { Reader, World } from './features/reader';
import { Settings } from './features/settings';
import { send, useReader } from './store';

export function App() {
  const {page,game,settings,ready,notice} = useReader();

  useEffect(() => { send({type:'ready'}); },[]);

  if (!ready || !settings) return <div className="boot" role="status">{notice?.message || '正在打开摸鱼仙途…'}</div>;
  switch (page) {
    case 'create': return <Create />;
    case 'reader': return game ? <Reader game={game} /> : <Home />;
    case 'world': return game ? <World game={game} /> : <Home />;
    case 'saves': return <Saves />;
    case 'settings': return <Settings settings={settings} />;
    default: return <Home />;
  }
}
