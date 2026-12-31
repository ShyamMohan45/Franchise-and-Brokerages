/**
 * Non-destructive migration plan/script for moving historical confidential images
 * (referenced by LegalDocument, SOPDocument, or DealDocument) from public `uploads/`
 * into `PRIVATE_STORAGE_DIR`.
 *
 * Defaults to DRY-RUN mode. Pass `--execute` to copy, verify SHA-256, and unlink
 * only the public `uploads/` copy. Intentionally public listing/brand images are untouched.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { DealDocument } from '../models/DealDocument';
import { LegalDocument } from '../models/LegalDocument';
import { SOPDocument } from '../models/SOPDocument';
import { PRIVATE_STORAGE_DIR } from '../middleware/privateUpload';

dotenv.config();

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function run(): Promise<void> {
  const execute = process.argv.includes('--execute');
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(uri);
  try {
    const uploadsDir = path.resolve(process.cwd(), 'uploads');
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });

    const [dealDocs, legalDocs, sopDocs] = await Promise.all([
      DealDocument.find({}).select('storageKey').lean(),
      LegalDocument.find({}).select('storageKey fileUrl').lean(),
      SOPDocument.find({}).select('storageKey fileUrl').lean(),
    ]);

    const candidateKeys = new Set<string>();
    for (const d of dealDocs) {
      if (d.storageKey) candidateKeys.add(path.basename(d.storageKey));
    }
    for (const d of [...legalDocs, ...sopDocs]) {
      if (d.storageKey) candidateKeys.add(path.basename(d.storageKey));
      if (d.fileUrl?.startsWith('/uploads/')) candidateKeys.add(path.basename(d.fileUrl));
    }

    let migrated = 0;
    let alreadyPrivate = 0;
    let missing = 0;

    for (const key of candidateKeys) {
      const publicPath = path.resolve(uploadsDir, key);
      const privatePath = path.resolve(PRIVATE_STORAGE_DIR, key);
      if (!fs.existsSync(publicPath)) {
        if (fs.existsSync(privatePath)) alreadyPrivate += 1;
        else missing += 1;
        continue;
      }

      if (execute) {
        if (!fs.existsSync(privatePath)) {
          fs.copyFileSync(publicPath, privatePath);
        }
        if (sha256File(publicPath) !== sha256File(privatePath)) {
          throw new Error(`Checksum mismatch migrating ${key}`);
        }
        fs.unlinkSync(publicPath);
      }
      migrated += 1;
    }

    console.log(
      JSON.stringify({
        mode: execute ? 'execute' : 'dry-run',
        candidates: candidateKeys.size,
        migratedOrPending: migrated,
        alreadyPrivate,
        missingOnDisk: missing,
      })
    );
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  run()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
