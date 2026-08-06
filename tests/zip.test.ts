import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { crc32 } from 'node:zlib';
import { isTextEntry, readZipEntries } from '../src/zip.js';

interface Entry {
  name: string;
  data: Buffer;
  deflate: boolean;
}

/**
 * 테스트용 최소 ZIP 작성기.
 *
 * 서버가 주는 실제 ZIP을 고정 파일로 넣어두면 형식 변화를 못 잡는다. 규격대로
 * 만들어 파서를 검증한다(stored와 deflate 둘 다).
 */
function buildZip(entries: Entry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, raw);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(raw.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.length + raw.length;
  }

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);

  return new Uint8Array(Buffer.concat([localPart, centralPart, eocd]));
}

describe('readZipEntries', () => {
  it('deflate로 압축된 항목을 푼다', () => {
    const zip = buildZip([{ name: 'export/tasks-report.md', data: Buffer.from('# 보고서\n본문'), deflate: true }]);
    const entries = readZipEntries(zip);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].name, 'export/tasks-report.md');
    assert.equal(Buffer.from(entries[0].bytes).toString('utf8'), '# 보고서\n본문');
  });

  it('압축하지 않은 항목도 읽는다', () => {
    const zip = buildZip([{ name: 'a.txt', data: Buffer.from('그대로'), deflate: false }]);
    assert.equal(Buffer.from(readZipEntries(zip)[0].bytes).toString('utf8'), '그대로');
  });

  it('여러 항목을 순서대로 읽는다', () => {
    const zip = buildZip([
      { name: '1.md', data: Buffer.from('하나'), deflate: true },
      { name: '2.md', data: Buffer.from('둘'), deflate: false },
    ]);
    assert.deepEqual(
      readZipEntries(zip).map((e) => e.name),
      ['1.md', '2.md'],
    );
  });

  it('ZIP이 아니면 알려준다', () => {
    assert.throws(() => readZipEntries(new Uint8Array([1, 2, 3])), /ZIP 형식이 아닙니다/);
  });
});

describe('isTextEntry', () => {
  it('텍스트 산출물만 고른다', () => {
    assert.equal(isTextEntry('a/tasks-report.md'), true);
    assert.equal(isTextEntry('a/data.csv'), true);
    assert.equal(isTextEntry('a/스크린샷.png'), false);
    assert.equal(isTextEntry('a/문서.pdf'), false);
  });
});
