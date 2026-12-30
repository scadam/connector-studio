import { useSearchParams } from 'react-router';
import { Tabs } from '../components/ui.tsx';
import { Find } from './guide-find.tsx';
import { Network } from './guide-network.tsx';
import { Options } from './guide-options.tsx';
import { Privacy } from './guide-privacy.tsx';
import { Questions } from './guide-questions.tsx';
import { SignIns } from './guide-signin.tsx';

const TOPICS = ['find', 'options', 'signin', 'network', 'privacy', 'questions'] as const;
type Topic = (typeof TOPICS)[number];
const ABOUT: Record<Topic, { label: string; purpose: string }> = {
  find: {
    label: 'Find the best way',
    purpose: 'Say what matters to you, or to the people in the room. The way that fits best comes first.',
  },
  options: {
    label: 'Options',
    purpose: 'Twelve ways to connect a system: what each one takes, what you can see and decide, and where that ends.',
  },
  signin: {
    label: 'Sign-in',
    purpose: 'How a system finds out who asks. That decides what people see, and what you can switch off.',
  },
  network: { label: 'Network', purpose: 'Where the calls of Copilot come from, and how to let in nobody else.' },
  privacy: {
    label: 'Privacy',
    purpose: 'Where data goes when somebody asks a question, what stays there, and who decides that.',
  },
  questions: {
    label: 'Questions',
    purpose: 'What people in the room mostly ask, what to answer, and how to prove it.',
  },
};

/** Everything to read up on before a decision. It needs no connection, and changes nothing. */
export function Guide() {
  const [params, setParams] = useSearchParams();
  const topic = TOPICS.find((t) => t === params.get('topic')) ?? 'find';
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Guide</h1>
        <Tabs
          label="Topic"
          value={topic}
          onChange={(t) => setParams(t === 'find' ? {} : { topic: t })}
          options={TOPICS.map((id) => ({ id, label: ABOUT[id].label }))}
        />
        <p className="purpose muted">{ABOUT[topic].purpose}</p>
      </header>
      {topic === 'find' ? (
        <Find />
      ) : topic === 'options' ? (
        <Options />
      ) : topic === 'signin' ? (
        <SignIns />
      ) : topic === 'network' ? (
        <Network />
      ) : topic === 'privacy' ? (
        <Privacy />
      ) : (
        <Questions />
      )}
    </div>
  );
}
