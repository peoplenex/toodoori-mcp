import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { homedir } from 'node:os';
import { assertUploadAllowed, resolveUpload } from '../src/upload.js';
import type { ToodooriApiError } from '../src/client.js';

describe('assertUploadAllowed', () => {
  const blocked = [
    `${homedir()}/.ssh/id_rsa`,
    `${homedir()}/.aws/credentials`,
    `${homedir()}/project/.env.production`,
    `${homedir()}/certs/server.pem`,
    '/etc/passwd',
  ];

  for (const path of blocked) {
    it(`자격 증명 경로를 막는다: ${path}`, () => {
      assert.throws(
        () => assertUploadAllowed(path, []),
        (e: ToodooriApiError) => e.code === 'UPLOAD_PATH_BLOCKED',
      );
    });
  }

  it('평범한 문서는 통과한다', () => {
    assert.doesNotThrow(() => assertUploadAllowed(`${homedir()}/Documents/보고서.md`, []));
  });

  it('허용 루트를 지정하면 그 밖은 막는다', () => {
    assert.doesNotThrow(() => assertUploadAllowed('/tmp/work/a.txt', ['/tmp/work']));
    assert.throws(
      () => assertUploadAllowed('/tmp/other/a.txt', ['/tmp/work']),
      (e: ToodooriApiError) => e.code === 'UPLOAD_PATH_BLOCKED',
    );
  });

  it('허용 루트 이름의 앞부분만 같은 경로는 막는다', () => {
    assert.throws(
      () => assertUploadAllowed('/tmp/work-secret/a.txt', ['/tmp/work']),
      (e: ToodooriApiError) => e.code === 'UPLOAD_PATH_BLOCKED',
    );
  });
});

describe('resolveUpload', () => {
  const cfg = { uploadRoots: [] as string[] };

  it('content와 filePath를 둘 다 주면 거부한다', async () => {
    await assert.rejects(
      () => resolveUpload({ content: 'a', filePath: '/tmp/a.txt', originalName: 'a.txt' }, cfg),
      (e: ToodooriApiError) => e.code === 'VALIDATION_ERROR',
    );
  });

  it('둘 다 없으면 거부한다', async () => {
    await assert.rejects(
      () => resolveUpload({}, cfg),
      (e: ToodooriApiError) => e.code === 'VALIDATION_ERROR',
    );
  });

  it('content만 있고 파일명이 없으면 거부한다', async () => {
    await assert.rejects(
      () => resolveUpload({ content: 'a' }, cfg),
      (e: ToodooriApiError) => e.code === 'VALIDATION_ERROR',
    );
  });

  it('content를 바이트로 바꾼다', async () => {
    const out = await resolveUpload({ content: '내용', originalName: 'note.md' }, cfg);
    assert.equal(Buffer.from(out.bytes).toString('utf8'), '내용');
    assert.equal(out.filename, 'note.md');
  });

  it('없는 파일은 읽기 오류로 알려준다', async () => {
    await assert.rejects(
      () => resolveUpload({ filePath: '/tmp/존재하지-않는-파일-xyz.txt' }, cfg),
      (e: ToodooriApiError) => e.code === 'FILE_READ_ERROR',
    );
  });
});
