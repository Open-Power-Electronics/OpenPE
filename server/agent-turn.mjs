import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentCapabilityConnection, agentQuestionConnection } from './agent-capabilities.mjs';

// The child receives only a process-local key and a private rendezvous path.
// No plaintext token is written to the workspace or to a provider transcript.
export function createTurnAccess(directory, options) {
  const file = path.join(directory, 'openpe-turn-' + randomBytes(16).toString('hex'));
  const key = randomBytes(32);
  const scope = ({ capabilities, questions }) =>
    [capabilities && 'tools', questions && 'questions'].filter(Boolean).join(',');
  const allowed = scope(options);
  let active = false;
  return {
    env: allowed
      ? {
          OPENPE_TURN_FILE: file,
          OPENPE_TURN_KEY: key.toString('hex'),
          OPENPE_TURN_SCOPE: allowed,
        }
      : {},
    bind(turn) {
      if (active || scope(turn) !== allowed) throw new Error('Invalid OpenPE turn scope.');
      if (!allowed) return;
      const { capabilities, questions } = turn;
      const data = JSON.stringify({
        tools: capabilities && agentCapabilityConnection(capabilities.url, capabilities.token),
        questions: questions && agentQuestionConnection(questions.url, questions.token),
      });
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(data), cipher.final()]);
      writeFileSync(file, Buffer.concat([iv, cipher.getAuthTag(), body]), {
        flag: 'wx',
        mode: 0o600,
      });
      active = true;
    },
    clear() {
      if (!active) return;
      unlinkSync(file);
      active = false;
    },
  };
}

// Snapshot once at invocation, before any asynchronous delivery. A late reply
// or a replay of an old envelope still targets the revoked, original bridge.
export function turnAccess(env, kind) {
  if (!env.OPENPE_TURN_SCOPE?.split(',').includes(kind)) return;
  const file = env.OPENPE_TURN_FILE;
  const key = Buffer.from(env.OPENPE_TURN_KEY, 'hex');
  return () => {
    try {
      const info = lstatSync(file);
      if (!info.isFile() || info.nlink !== 1 || info.size > 2048) throw new Error();
      const bytes = readFileSync(file);
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const data = JSON.parse(
        Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString(),
      );
      const validate = kind === 'tools' ? agentCapabilityConnection : agentQuestionConnection;
      return validate(data[kind].url, data[kind].token);
    } catch {
      throw new Error('The OpenPE turn is no longer active.');
    }
  };
}
