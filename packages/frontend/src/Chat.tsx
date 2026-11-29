import { useEffect, useRef, useState } from 'react';

import { getRayfinClient } from './lib/rayfin-client';

type Message = { role: 'user' | 'bot'; html: string };

const SAMPLES = [
  'What are some case studies in shipbuilding?',
  'Which projects had the longest schedule delays?',
  'Summarize safety performance across projects',
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderMd(src: string): string {
  const lines = esc(src).split('\n');
  let html = '';
  let list: 'ul' | 'ol' | null = null;
  const inline = (t: string) =>
    t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const closeList = () => {
    if (list) {
      html += `</${list}>`;
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeList();
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^#{1,6}\s+(.*)/))) {
      closeList();
      html += `<h3>${inline(m[1])}</h3>`;
    } else if ((m = line.match(/^[-*]\s+(.*)/))) {
      if (list !== 'ul') {
        closeList();
        list = 'ul';
        html += '<ul>';
      }
      html += `<li>${inline(m[1])}</li>`;
    } else if ((m = line.match(/^\d+[.)]\s+(.*)/))) {
      if (list !== 'ol') {
        closeList();
        list = 'ol';
        html += '<ol>';
      }
      html += `<li>${inline(m[1])}</li>`;
    } else {
      closeList();
      html += `<p>${inline(line)}</p>`;
    }
  }
  closeList();
  return html;
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return 'Something went wrong reaching the data agent.';
}

export function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput('');
    setMessages((m) => [...m, { role: 'user', html: esc(q) }]);
    setBusy(true);
    try {
      const client = await getRayfinClient();
      const result = await client.functions.askProjectAgent.invoke(
        { question: q },
        { timeoutMs: 240_000 },
      );
      setMessages((m) => [...m, { role: 'bot', html: renderMd(result.answer) }]);
    } catch (e) {
      setMessages((m) => [
        ...m,
        { role: 'bot', html: `<span class="pi-err">${esc(errorMessage(e))}</span>` },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pi-chatview">
      <div className="pi-chat">
        {messages.length === 0 && (
          <div className="pi-empty">
            <h2>Ask anything about past projects</h2>
            <p>Free-form questions answered live by the data agent — read-only.</p>
            <div className="pi-chips">
              {SAMPLES.map((s) => (
                <button key={s} className="pi-chip" onClick={() => ask(s)} type="button">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`pi-msg pi-${msg.role}`}>
            <div className="pi-avatar">{msg.role === 'user' ? 'You' : 'P'}</div>
            <div className="pi-bubble" dangerouslySetInnerHTML={{ __html: msg.html }} />
          </div>
        ))}
        {busy && (
          <div className="pi-msg pi-bot">
            <div className="pi-avatar">P</div>
            <div className="pi-bubble">
              <span className="pi-typing">
                <span></span>
                <span></span>
                <span></span>
              </span>
              <span className="pi-wait"> the agent may take up to a minute…</span>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="pi-composer"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a question about past projects…"
          aria-label="Ask a question"
        />
        <button type="submit" disabled={busy || !input.trim()}>
          Ask
        </button>
      </form>
    </div>
  );
}
