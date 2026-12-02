import { useState } from 'react';

import { Chat } from './Chat';
import { Dashboard } from './Dashboard';
import './ProjectInsights.css';

type Tab = 'overview' | 'ask';

export function ProjectInsights() {
  const [tab, setTab] = useState<Tab>('overview');

  return (
    <div className="pi-shell">
      <header className="pi-header">
        <div className="pi-logo">P</div>
        <div className="pi-titles">
          <h1>Project Insights</h1>
          <p>Portfolio analytics · Fabric semantic model + ProjectKnowledgeMine data agent</p>
        </div>
        <nav className="pi-tabs">
          <button
            className={tab === 'overview' ? 'pi-tab pi-active' : 'pi-tab'}
            onClick={() => setTab('overview')}
            type="button"
          >
            Overview
          </button>
          <button
            className={tab === 'ask' ? 'pi-tab pi-active' : 'pi-tab'}
            onClick={() => setTab('ask')}
            type="button"
          >
            Ask
          </button>
        </nav>
      </header>

      <main className="pi-main">
        {tab === 'overview' ? <Dashboard onAsk={() => setTab('ask')} /> : <Chat />}
      </main>
    </div>
  );
}
