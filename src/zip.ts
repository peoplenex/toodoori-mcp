import { inflateRawSync } from 'node:zlib';

/**
 * 최소 ZIP 리더.
 *
 * 서버의 markdown 내보내기는 첨부 포함 여부와 무관하게 항상 ZIP을 준다. LLM에게
 * ZIP은 쓸모가 없어 예전에는 "이진이라 못 읽는다"로 끝났다. 여기서 풀어 텍스트만
 * 돌려주면 내보내기 결과를 그대로 읽을 수 있다.
 *
 * 압축 방식은 stored(0)와 deflate(8)만 다룬다 - archiver가 쓰는 두 가지다.
 * zip64는 다루지 않는다(내보내기 산출물이 4GB를 넘을 일이 없다).
 */
export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/** 뒤에서부터 End of Central Directory 레코드를 찾는다(코멘트가 붙어 있을 수 있어 스캔). */
function findEocd(view: DataView): number {
  const min = Math.max(0, view.byteLength - 66_000);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

export function readZipEntries(input: Uint8Array): ZipEntry[] {
  const buf = Buffer.from(input);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const eocd = findEocd(view);
  if (eocd < 0) throw new Error('ZIP 형식이 아닙니다(EOCD 없음).');

  const entryCount = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);

  const entries: ZipEntry[] = [];
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(offset, true) !== CENTRAL_SIG) break;

    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');

    if (view.getUint32(localOffset, true) === LOCAL_SIG) {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const raw = buf.subarray(dataStart, dataStart + compressedSize);
      if (!name.endsWith('/')) {
        entries.push({ name, bytes: method === 8 ? inflateRawSync(raw) : raw });
      }
    }

    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 이름으로 텍스트 파일 여부를 가른다(내보내기 산출물 기준). */
export function isTextEntry(name: string): boolean {
  return /\.(md|markdown|txt|csv|json|ya?ml)$/i.test(name);
}
