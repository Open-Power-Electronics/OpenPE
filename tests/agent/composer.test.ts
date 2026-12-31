import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AgentComposer, { type AgentComposerProps } from '../../components/agent/AgentComposer';
import AgentSuggestions from '../../components/agent/AgentSuggestions';

function render(props: Partial<AgentComposerProps>) {
  return renderToStaticMarkup(
    createElement(AgentComposer, {
      provider: 'codex',
      available: true,
      effort: 'medium',
      model: '',
      input: 'Check the output ripple.',
      maxLength: 16000,
      expandableDraft: true,
      setInput() {},
      setModel() {},
      setEffort() {},
      onSubmit() {},
      ...props,
    }),
  );
}

test('the composer distinguishes running, paused and attachment-only follow-ups', () => {
  for (const action of ['queue', 'steer'] as const) {
    const html = render({ busy: true, followUpAction: action });
    assert.doesNotMatch(html, /Stop generation/);
    assert.match(
      html,
      action === 'queue' ? /aria-label="Queue message"/ : /aria-label="Steer current run"/,
    );
    assert.doesNotMatch(html, />(Queue|Steer)<\/button>/);
  }
  const paused = render({ followUpAction: 'queue' });
  assert.match(paused, /aria-label="Queue message"/);
  assert.doesNotMatch(paused, /Stop generation/);
  const empty = { busy: true, input: '', followUpAction: 'queue' as const };
  assert.doesNotMatch(render(empty), /Queue message/);
  assert.match(render(empty), /Stop generation/);
  assert.match(render({ ...empty, input: '  ' }), /Stop generation/);
  for (const input of ['', '  ', 'Draft']) {
    const attached = render({ ...empty, hasAttachments: true, input });
    assert.match(attached, /aria-label="Queue message"/);
    assert.doesNotMatch(attached, /Stop generation/);
  }
  const busyWithoutQueue = render({ busy: true });
  assert.doesNotMatch(busyWithoutQueue, /Stop generation/);
  assert.match(busyWithoutQueue, /aria-label="Send message"[^>]*disabled/);
  assert.match(render({}), /aria-label="Send message"/);
});

test('a failed Agent scan offers settings without reporting a pending CLI as missing', () => {
  const pending = { available: false, agentAvailabilityKnown: false, onAgentSettings() {} };
  assert.doesNotMatch(render(pending), /Could not check|is unavailable|Agent settings/);
  const failed = render({ ...pending, agentDetectionFailed: true });
  assert.match(failed, /Could not check Codex/);
  assert.match(failed, /Agent settings/);
  assert.match(failed, /aria-label="Send message"[^>]*disabled/);
  assert.match(failed, /Check the output ripple\./);
});

test('draft capacity is described only near the Workbench text limit', () => {
  const draft = (length: number) => render({ input: 'x'.repeat(length) });
  assert.doesNotMatch(draft(15499), /characters left/);
  assert.match(draft(15500), /500 characters left/);
  assert.match(draft(15999), /1 character left/);
  assert.match(draft(16000), /Character limit reached/);
  assert.doesNotMatch(
    render({ input: 'x'.repeat(16000), expandableDraft: false }),
    /limit reached/,
  );
});

test('suggestions present full prompts with group names only for assistive technology', () => {
  for (const [hasDesign, draft, group] of [
    [false, '', 'Start a design'],
    [true, '', 'Ask about this project'],
    [true, 'Review this board', 'Add to draft'],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(AgentSuggestions, {
        hasDesign,
        draft,
        hasAttachments: false,
        maxLength: 16000,
        onChoose() {},
      }),
    );
    assert.ok(html.includes(`aria-label="${group}"`));
    assert.ok(!html.includes(`>${group}<`));
    assert.equal(html.match(/<svg /g)?.length, 3, 'Only the trailing action marks remain.');
    const action = draft ? 'Append to draft' : 'Insert into draft';
    assert.equal(html.split(`aria-description="${action}"`).length - 1, 3);
    const prompts = Array.from(html.matchAll(/<span>([^<]+)<\/span>/g), (match) => match[1]);
    assert.equal(prompts.length, 3);
    if (!hasDesign) {
      assert.match(prompts[0], /12\u00a0V.*5\u00a0V.*1\u00a0A/);
      assert.match(prompts[2], /20\u00a0kHz/);
    }
  }
});
