export type S3ProviderType =
  | "DemoDataLake"
  | "AmazonS3"
  | "CloudflareR2"
  | "MinIO"
  | "Wasabi"
  | "BackblazeB2"
  | "DigitalOceanSpaces"
  | "CephRgw"
  | "AwsGovCloud"
  | "AwsChina"
  | "AwsAssumeRoleSts"
  | "AwsEnvironmentVars"
  | "CustomS3Compatible";

export interface S3Account {
  id: string;
  name: string;
  provider: S3ProviderType;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  externalBuckets: string;
  cloudFrontDomain: string;
  usePathStyle: boolean;
  ignoreSslErrors: boolean;
  useTransferAcceleration: boolean;
  signatureVersion: number;
}

export interface S3BucketItem {
  name: string;
  creationDate: string;
  region: string;
  objectCount: number;
  totalSize: number;
  isExternal: boolean;
  versioningEnabled: boolean;
}

export interface S3ObjectItem {
  key: string;
  name: string;
  isFolder: boolean;
  size: number;
  lastModified: string;
  etag: string;
  storageClass: string;
  contentType: string;
  encryption: string;
  versionCount: number;
}

export interface ListObjectsPage {
  items: S3ObjectItem[];
  nextContinuationToken: string | null;
  isTruncated: boolean;
  prefix: string;
  keyCount: number;
}

export interface S3MetadataEntry {
  key: string;
  value: string;
  category: string;
}

export interface S3AclGrant {
  grantee: string;
  granteeType: string;
  description: string;
  read: boolean;
  write: boolean;
  readAcp: boolean;
  writeAcp: boolean;
  fullControl: boolean;
}

export interface S3ObjectVersion {
  versionId: string;
  key: string;
  isLatest: boolean;
  isDeleteMarker: boolean;
  size: number;
  lastModified: string;
  etag: string;
  storageClass: string;
}

export interface S3TagEntry {
  key: string;
  value: string;
}

export interface S3BucketConfig {
  versioningEnabled: boolean;
  mfaDeleteEnabled: boolean;
  objectLockEnabled: boolean;
  objectLockMode: string;
  objectLockRetentionDays: number;
  staticWebsiteEnabled: boolean;
  indexDocument: string;
  errorDocument: string;
  bucketPolicyJson: string;
  corsXml: string;
  lifecycleXml: string;
}

export interface S3Bookmark {
  id: string;
  title: string;
  accountId: string;
  bucketName: string;
  prefix: string;
}

export type SyncStatusKind = "NewLocal" | "Modified" | "Equal" | "RemoteOnly";

export interface S3SyncComparisonItem {
  selected: boolean;
  relativeKey: string;
  localPath: string;
  localSize: number;
  remoteSize: number;
  localHash: string;
  remoteEtag: string;
  status: SyncStatusKind;
  statusLabel: string;
  actionText: string;
}

export type TransferDirection = "Upload" | "Download" | "Sync" | "Copy";

export type TransferState =
  | "Queued"
  | "Running"
  | "Paused"
  | "Completed"
  | "Failed"
  | "Cancelled";

export interface TransferTask {
  id: string;
  accountId: string;
  bucketName: string;
  objectKey: string;
  localPath: string;
  fileName: string;
  direction: TransferDirection;
  state: TransferState;
  totalBytes: number;
  transferredBytes: number;
  progress: number;
  partCount: number;
  completedParts: number;
  speedBytesPerSec: number;
  integrityHash: string;
  encryptedCse: boolean;
  statusText: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransferEvent {
  task: TransferTask;
}

export type PreviewKind = "None" | "Table" | "Text" | "Image" | "Encrypted" | "Binary";

export interface DataPreviewResult {
  kind: PreviewKind;
  title: string;
  subtitle: string;
  schemaSummary: string;
  columns: string[];
  columnTypes: string[];
  rows: string[][];
  totalRowEstimate: number;
  textContent: string;
  language: string;
  hexDumpContent: string;
  imageDataUrl: string | null;
  isEditableText: boolean;
  byteLength: number;
}

export interface DuckDbColumn {
  name: string;
  dataType: string;
}

export interface DuckDbQueryResult {
  columns: DuckDbColumn[];
  rows: string[][];
  rowCount: number;
  executionMs: number;
  engineInfo: string;
  sqlExecuted: string;
  usedRemoteHttpfs: boolean;
}

export interface StorageClassBreakdown {
  storageClass: string;
  objectCount: number;
  totalBytes: number;
  estimatedMonthlyUsd: number;
}

export interface BucketAnalytics {
  bucketName: string;
  totalObjects: number;
  totalBytes: number;
  byStorageClass: StorageClassBreakdown[];
  byExtension: Array<{ extension: string; count: number; totalBytes: number }>;
}

export interface WireLogEntry {
  id: string;
  timestamp: string;
  method: string;
  uri: string;
  status: string;
  durationMs: number;
}

export interface MinioHealthTelemetry {
  online: boolean;
  engineName: string;
  releaseTag: string;
  goVersion: string;
  numGoroutines: number;
  erasureSetDriveCount: number;
  standardScDataDrives: number;
  standardScParity: number;
  kmsEnabled: boolean;
  autoEncryptionEnabled: boolean;
  freeDiskSpaceBytes: number;
  totalDiskSpaceBytes: number;
  usedDiskSpaceBytes: number;
  bucketCount: number;
}
