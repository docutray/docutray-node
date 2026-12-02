/**
 * Example: Split a file into documents and convert each one
 *
 * Starts a split of a file that holds several documents, waits for it, crops
 * every segment that is not `otro` with `cropSegment()` and starts one
 * conversion per segment with that segment's document type.
 *
 * Cropping needs the optional dependencies: npm install pdf-lib pdfjs-dist@^5.4
 *
 * NOTE: Running this example will consume API credits (the split counts the
 * file's pages, and each conversion counts the pages of its crop).
 *
 * Usage: npx tsx examples/split.ts bundle.pdf factura boleta
 */

import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import DocuTray from 'docutray';
import { cropSegment } from 'docutray/split';

config({ path: new URL('.env', import.meta.url) });

const client = new DocuTray();

async function main() {
  const [path, ...codes] = process.argv.slice(2);
  if (!path || codes.length === 0) {
    console.error('Usage: npx tsx examples/split.ts <file> <document type code>...');
    process.exit(1);
  }
  const file = readFileSync(path);

  const split = await client.split.create({
    file,
    filename: basename(path),
    documentTypeCodeOptions: codes,
    documentMetadata: { source: 'examples/split.ts' },
  });
  console.log(`Split ${split.split_id} enqueued`);

  const result = await split.wait({ onStatus: (s) => console.log(`Status: ${s.status}`) });
  if (result.status === 'FAILED') {
    console.error(`Split failed: ${result.error}`);
    process.exit(1);
  }

  for (const segment of result.segments ?? []) {
    const { code } = segment.document_type;
    const { start, end } = segment.pages;
    if (code === 'otro') {
      console.log(`Pages ${start}-${end}: otro, skipped`);
      continue;
    }
    const crop = await cropSegment(file, segment, { filename: path });
    if (crop.warning) console.warn(crop.warning);
    const conversion = await client.convert.runAsync({
      file: crop.content,
      filename: crop.filename,
      documentTypeCode: code,
      documentMetadata: { split_id: result.split_id, segment_index: segment.index },
    });
    console.log(`Pages ${start}-${end}: ${code} (${crop.method}), conversion ${conversion.conversion_id}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
