export type StorageBehavior = 'cloud' | 'local';

export type LocalAssetCategory =
  | 'image'
  | 'pdf'
  | 'document'
  | 'dataset'
  | 'archive'
  | 'model'
  | 'text'
  | 'other';

export interface FileStorageClassification {
  readonly behavior: StorageBehavior;
  readonly category: LocalAssetCategory;
  readonly mimeType: string;
}

export interface StoragePolicySummaryItem {
  readonly id: 'cloud' | 'local' | 'hybrid';
  readonly title: string;
  readonly behaviorLabel: string;
  readonly extensions: string;
  readonly description: string;
}

const CLOUD_EXTENSIONS = new Set([
  'md',
  'markdown',
  'canvas',
  'draw',
  'excalidraw',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'py',
  'ts',
  'tsx',
  'js',
  'jsx',
  'sql',
]);

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
};

const DOC_MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',
};

const DATASET_MIME_BY_EXT: Record<string, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  parquet: 'application/vnd.apache.parquet',
  jsonl: 'application/x-ndjson',
  ndjson: 'application/x-ndjson',
  arrow: 'application/vnd.apache.arrow.file',
  feather: 'application/octet-stream',
  h5: 'application/x-hdf5',
  hdf5: 'application/x-hdf5',
  npz: 'application/octet-stream',
  npy: 'application/octet-stream',
};

const ARCHIVE_MIME_BY_EXT: Record<string, string> = {
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
};

const MODEL_EXTENSIONS = new Set([
  'pt',
  'pth',
  'safetensors',
  'onnx',
  'gguf',
  'bin',
  'ckpt',
  'pb',
  'tflite',
  'weights',
]);

const TEXT_PREVIEW_MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  log: 'text/plain',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  xml: 'application/xml',
  toml: 'application/toml',
  ini: 'text/plain',
};

export function getFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[/\\]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx + 1).toLowerCase();
}

/**
 * Classifies a file under the default Phase 10 Hybrid Storage policy.
 * Notes, canvases, and source code sync to the cloud; images, PDFs, Office
 * documents, datasets, archives, model weights, and general binaries stay local.
 */
export function classifyFileStoragePolicy(
  fileName: string,
  mimeType?: string,
): FileStorageClassification {
  const ext = getFileExtension(fileName);
  const normalizedMime = mimeType?.trim().toLowerCase() ?? '';

  if (CLOUD_EXTENSIONS.has(ext)) {
    return {
      behavior: 'cloud',
      category: 'text',
      mimeType: normalizedMime || 'text/plain',
    };
  }

  if (ext === 'pdf' || normalizedMime === 'application/pdf') {
    return {
      behavior: 'local',
      category: 'pdf',
      mimeType: 'application/pdf',
    };
  }

  if (ext in IMAGE_MIME_BY_EXT) {
    return {
      behavior: 'local',
      category: 'image',
      mimeType: normalizedMime || IMAGE_MIME_BY_EXT[ext]!,
    };
  }

  if (normalizedMime.startsWith('image/')) {
    return {
      behavior: 'local',
      category: 'image',
      mimeType: normalizedMime,
    };
  }

  if (ext in DOC_MIME_BY_EXT) {
    return {
      behavior: 'local',
      category: 'document',
      mimeType: normalizedMime || DOC_MIME_BY_EXT[ext]!,
    };
  }

  if (ext in DATASET_MIME_BY_EXT) {
    return {
      behavior: 'local',
      category: 'dataset',
      mimeType: normalizedMime || DATASET_MIME_BY_EXT[ext]!,
    };
  }

  if (ext in ARCHIVE_MIME_BY_EXT) {
    return {
      behavior: 'local',
      category: 'archive',
      mimeType: normalizedMime || ARCHIVE_MIME_BY_EXT[ext]!,
    };
  }

  if (MODEL_EXTENSIONS.has(ext)) {
    return {
      behavior: 'local',
      category: 'model',
      mimeType: normalizedMime || 'application/octet-stream',
    };
  }

  if (ext in TEXT_PREVIEW_MIME_BY_EXT || normalizedMime.startsWith('text/')) {
    return {
      behavior: 'local',
      category: 'text',
      mimeType: normalizedMime || TEXT_PREVIEW_MIME_BY_EXT[ext] || 'text/plain',
    };
  }

  return {
    behavior: 'local',
    category: 'other',
    mimeType: normalizedMime || 'application/octet-stream',
  };
}

export const DEFAULT_STORAGE_POLICIES: readonly StoragePolicySummaryItem[] = [
  {
    id: 'cloud',
    title: 'Cloud Synced',
    behaviorLabel: 'Dexie + Supabase',
    extensions: '.md, .canvas, .c, .cpp, .py, .ts, .js, .sql, tasks, calendar, habits, skills',
    description:
      'Text notes and structured productivity data synchronize automatically across Desktop, Web, and Android.',
  },
  {
    id: 'local',
    title: 'Local Only',
    behaviorLabel: 'Device disk only',
    extensions: 'Images, .pdf, Office docs, .csv/.parquet, archives, model weights, general binaries',
    description:
      'Stored directly inside your configured local asset directory. Never uploaded to Supabase or Google Drive automatically.',
  },
  {
    id: 'hybrid',
    title: 'Hybrid References',
    behaviorLabel: 'nexus-asset://<id>',
    extensions: 'Clipboard screenshots & linked local documents',
    description:
      'Cloud notes embed portable asset IDs instead of absolute paths or Base64 data. Other devices show a safe placeholder.',
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const formatted =
    unitIdx === 0 || value >= 100
      ? Math.round(value).toString()
      : value >= 10
        ? value.toFixed(1)
        : value.toFixed(2);
  return `${formatted} ${units[unitIdx]}`;
}
