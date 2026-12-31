import assert from 'node:assert/strict';
import test from 'node:test';
import { includeModel, modelLines } from '../../server/agent/catalog.mjs';

test('model records preserve split Unicode and bound each line, including unfinished data', () => {
  const rows: string[] = [];
  const failures: Error[] = [];
  const read = modelLines(
    (line: string) => rows.push(line),
    (error: Error) => failures.push(error),
  );
  const data = Buffer.from('{"id":"模型"}\n\n{"id":"α"}');
  for (const byte of data) read.write(Buffer.from([byte]));
  read.end();
  assert.deepEqual(rows, ['{"id":"模型"}', '{"id":"α"}']);
  assert.equal(failures.length, 0);
  const large = modelLines(
    (line: string) => rows.push(String(line.length)),
    (error: Error) => failures.push(error),
  );
  const chunk = Buffer.alloc(1000000, 97);
  for (let i = 0; i < 16; i++) large.write(chunk);
  large.write(Buffer.from('\n'));
  for (let i = 0; i < 16; i++) large.write(chunk);
  large.write(Buffer.from('a'));
  large.write(Buffer.from('\nignored'));
  large.end();
  assert.deepEqual(rows.slice(2), ['16000000']);
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /discovery limit/);
});

test('repeated model IDs preserve first labels, known controls and explicit restrictions', () => {
  const models = new Map();
  includeModel(models, { id: 'a', label: 'First' });
  includeModel(models, { id: 'b', label: 'Second' });
  includeModel(models, { id: 'a', label: 'Duplicate', efforts: ['medium', 'low', 'high'] });
  includeModel(models, { id: 'a', efforts: ['high', 'medium'], textInput: false });
  includeModel(models, { id: 'a' });
  assert.deepEqual(
    [...models.values()],
    [
      { id: 'a', label: 'First', efforts: ['medium', 'high'], textInput: false },
      { id: 'b', label: 'Second' },
    ],
  );
});
