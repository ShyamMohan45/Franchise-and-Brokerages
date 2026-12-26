import path from 'path';

export interface FileContentValidationResult {
  valid: boolean;
  detectedType?: string;
  reason?: string;
}

const PDF_MAGIC = Buffer.from('%PDF-');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF_MAGIC = Buffer.from('RIFF');
const WEBP_MAGIC = Buffer.from('WEBP');
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * Validates that the actual file header bytes match the declared MIME type and file extension.
 * Prevents uploading disguised HTML/scripts or mismatched MIME types as documents or images.
 */
export function validateUploadedFileContent(
  buffer: Buffer,
  declaredMimeType: string,
  originalFilename: string
): FileContentValidationResult {
  if (!buffer || buffer.length < 4) {
    return { valid: false, reason: 'Uploaded file is empty or truncated.' };
  }

  const ext = path.extname(originalFilename || '').toLowerCase();
  const mime = (declaredMimeType || '').toLowerCase().trim();

  if (mime === 'application/pdf' || ext === '.pdf') {
    if (mime !== 'application/pdf' || ext !== '.pdf') {
      return { valid: false, reason: 'Mismatched PDF MIME type and file extension.' };
    }
    if (!buffer.subarray(0, 5).equals(PDF_MAGIC)) {
      return { valid: false, reason: 'Invalid PDF file signature.' };
    }
    return { valid: true, detectedType: 'pdf' };
  }

  if (mime === 'image/png' || ext === '.png') {
    if (mime !== 'image/png' || ext !== '.png') {
      return { valid: false, reason: 'Mismatched PNG MIME type and file extension.' };
    }
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
      return { valid: false, reason: 'Invalid PNG file signature.' };
    }
    return { valid: true, detectedType: 'png' };
  }

  if (mime === 'image/jpeg' || ext === '.jpg' || ext === '.jpeg') {
    if (mime !== 'image/jpeg' || (ext !== '.jpg' && ext !== '.jpeg')) {
      return { valid: false, reason: 'Mismatched JPEG MIME type and file extension.' };
    }
    if (!buffer.subarray(0, 3).equals(JPEG_MAGIC)) {
      return { valid: false, reason: 'Invalid JPEG file signature.' };
    }
    return { valid: true, detectedType: 'jpeg' };
  }

  if (mime === 'image/webp' || ext === '.webp') {
    if (mime !== 'image/webp' || ext !== '.webp') {
      return { valid: false, reason: 'Mismatched WEBP MIME type and file extension.' };
    }
    if (
      buffer.length < 12 ||
      !buffer.subarray(0, 4).equals(RIFF_MAGIC) ||
      !buffer.subarray(8, 12).equals(WEBP_MAGIC)
    ) {
      return { valid: false, reason: 'Invalid WEBP file signature.' };
    }
    return { valid: true, detectedType: 'webp' };
  }

  if (mime === 'application/msword' || ext === '.doc') {
    if (mime !== 'application/msword' || ext !== '.doc') {
      return { valid: false, reason: 'Mismatched DOC MIME type and file extension.' };
    }
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(OLE_MAGIC)) {
      return { valid: false, reason: 'Invalid DOC file signature.' };
    }
    return { valid: true, detectedType: 'doc' };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    if (
      mime !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      ext !== '.docx'
    ) {
      return { valid: false, reason: 'Mismatched DOCX MIME type and file extension.' };
    }
    if (!buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
      return { valid: false, reason: 'Invalid DOCX file signature.' };
    }
    return { valid: true, detectedType: 'docx' };
  }

  return { valid: false, reason: 'Unsupported file type.' };
}
