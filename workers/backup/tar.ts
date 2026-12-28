const BLOCK = 512;
/** What a file takes up in the archive, header included. */
const entrySize = (size: number) => BLOCK + Math.ceil(size / BLOCK) * BLOCK;
const encoder = new TextEncoder();

/** Names over 100 bytes are split at a slash, which every tar understands. */
function splitName(name: string): [name: string, prefix: string] {
  if (encoder.encode(name).length <= 100) return [name, ""];
  for (let i = name.indexOf("/"); i > 0; i = name.indexOf("/", i + 1)) {
    const [prefix, rest] = [name.slice(0, i), name.slice(i + 1)];
    if (rest && encoder.encode(rest).length <= 100 && encoder.encode(prefix).length <= 155) return [rest, prefix];
  }
  throw new Error("A photo's name is too long to back up");
}

function header(path: string, size: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const put = (offset: number, text: string) => block.set(encoder.encode(text), offset);
  const octal = (value: number, length: number) => value.toString(8).padStart(length, "0");
  const [name, prefix] = splitName(path);
  put(0, name);
  put(100, "0000644\0");
  put(108, "0000000\0");
  put(116, "0000000\0");
  put(124, `${octal(size, 11)}\0`);
  put(136, `${octal(0, 11)}\0`);
  put(148, "        ");
  put(156, "0");
  put(257, "ustar\u000000");
  put(345, prefix);
  put(
    148,
    `${octal(
      block.reduce((sum, byte) => sum + byte, 0),
      6,
    )}\0 `,
  );
  return block;
}

/** Writes files straight into one buffer sized for all of them, so memory never holds a second copy. */
export function tarWriter(sizes: number[]) {
  const out = new Uint8Array(sizes.reduce((sum, size) => sum + entrySize(size), 2 * BLOCK));
  let offset = 0;
  return {
    add(name: string, data: Uint8Array) {
      if (offset + entrySize(data.length) + 2 * BLOCK > out.length)
        throw new Error("A photo changed while it was being copied");
      out.set(header(name, data.length), offset);
      out.set(data, offset + BLOCK);
      offset += entrySize(data.length);
    },
    finish: () => out.subarray(0, offset + 2 * BLOCK),
  };
}
