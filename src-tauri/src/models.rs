use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum S3ProviderType {
    DemoDataLake,
    AmazonS3,
    CloudflareR2,
    MinIO,
    Wasabi,
    BackblazeB2,
    DigitalOceanSpaces,
    CephRgw,
    AwsGovCloud,
    AwsChina,
    AwsAssumeRoleSts,
    AwsEnvironmentVars,
    CustomS3Compatible,
}

impl S3ProviderType {
    pub fn badge(self) -> &'static str {
        match self {
            Self::DemoDataLake => "VERİ GÖLÜ SİMÜLASYONU",
            Self::AmazonS3 => "AWS S3",
            Self::CloudflareR2 => "CLOUDFLARE R2",
            Self::MinIO => "MINIO",
            Self::Wasabi => "WASABI",
            Self::BackblazeB2 => "BACKBLAZE B2",
            Self::DigitalOceanSpaces => "DO SPACES",
            Self::CephRgw => "CEPH RGW",
            Self::AwsGovCloud => "AWS GOVCLOUD",
            Self::AwsChina => "AWS CHINA",
            Self::AwsAssumeRoleSts => "AWS STS / ROLE",
            Self::AwsEnvironmentVars => "AWS ENV",
            Self::CustomS3Compatible => "S3 UYUMLU",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3Account {
    pub id: String,
    pub name: String,
    pub provider: S3ProviderType,
    pub endpoint: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: String,
    pub external_buckets: String,
    pub cloud_front_domain: String,
    pub use_path_style: bool,
    pub ignore_ssl_errors: bool,
    pub use_transfer_acceleration: bool,
    pub signature_version: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3BucketItem {
    pub name: String,
    pub creation_date: String,
    pub region: String,
    pub object_count: usize,
    pub total_size: u64,
    pub is_external: bool,
    pub versioning_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3ObjectItem {
    pub key: String,
    pub name: String,
    pub is_folder: bool,
    pub size: u64,
    pub last_modified: String,
    pub etag: String,
    pub storage_class: String,
    pub content_type: String,
    pub encryption: String,
    pub version_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListObjectsPage {
    pub items: Vec<S3ObjectItem>,
    pub next_continuation_token: Option<String>,
    pub is_truncated: bool,
    pub prefix: String,
    pub key_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3MetadataEntry {
    pub key: String,
    pub value: String,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3AclGrant {
    pub grantee: String,
    pub grantee_type: String,
    pub description: String,
    pub read: bool,
    pub write: bool,
    pub read_acp: bool,
    pub write_acp: bool,
    pub full_control: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3ObjectVersion {
    pub version_id: String,
    pub key: String,
    pub is_latest: bool,
    pub is_delete_marker: bool,
    pub size: u64,
    pub last_modified: String,
    pub etag: String,
    pub storage_class: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3TagEntry {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3BucketConfig {
    pub versioning_enabled: bool,
    pub mfa_delete_enabled: bool,
    pub object_lock_enabled: bool,
    pub object_lock_mode: String,
    pub object_lock_retention_days: u32,
    pub static_website_enabled: bool,
    pub index_document: String,
    pub error_document: String,
    pub bucket_policy_json: String,
    pub cors_xml: String,
    pub lifecycle_xml: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3Bookmark {
    pub id: String,
    pub title: String,
    pub account_id: String,
    pub bucket_name: String,
    pub prefix: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SyncStatusKind {
    NewLocal,
    Modified,
    Equal,
    RemoteOnly,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3SyncComparisonItem {
    pub selected: bool,
    pub relative_key: String,
    pub local_path: String,
    pub local_size: i64,
    pub remote_size: i64,
    pub local_hash: String,
    pub remote_etag: String,
    pub status: SyncStatusKind,
    pub status_label: String,
    pub action_text: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum TransferDirection {
    Upload,
    Download,
    Sync,
    Copy,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum TransferState {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferTask {
    pub id: String,
    pub account_id: String,
    pub bucket_name: String,
    pub object_key: String,
    pub local_path: String,
    pub file_name: String,
    pub direction: TransferDirection,
    pub state: TransferState,
    pub total_bytes: u64,
    pub transferred_bytes: u64,
    pub progress: f64,
    pub part_count: u32,
    pub completed_parts: u32,
    pub speed_bytes_per_sec: u64,
    pub integrity_hash: String,
    pub encrypted_cse: bool,
    pub status_text: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferEvent {
    pub task: TransferTask,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum PreviewKind {
    None,
    Table,
    Text,
    Image,
    Encrypted,
    Binary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataPreviewResult {
    pub kind: PreviewKind,
    pub title: String,
    pub subtitle: String,
    pub schema_summary: String,
    pub columns: Vec<String>,
    pub column_types: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub total_row_estimate: usize,
    pub text_content: String,
    pub language: String,
    pub hex_dump_content: String,
    pub image_data_url: Option<String>,
    pub is_editable_text: bool,
    pub byte_length: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuckDbColumn {
    pub name: String,
    pub data_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuckDbQueryResult {
    pub columns: Vec<DuckDbColumn>,
    pub rows: Vec<Vec<String>>,
    pub row_count: usize,
    pub execution_ms: u64,
    pub engine_info: String,
    pub sql_executed: String,
    pub used_remote_httpfs: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageClassBreakdown {
    pub storage_class: String,
    pub object_count: usize,
    pub total_bytes: u64,
    pub estimated_monthly_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionBreakdown {
    pub extension: String,
    pub count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketAnalytics {
    pub bucket_name: String,
    pub total_objects: usize,
    pub total_bytes: u64,
    pub by_storage_class: Vec<StorageClassBreakdown>,
    pub by_extension: Vec<ExtensionBreakdown>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WireLogEntry {
    pub id: String,
    pub timestamp: String,
    pub method: String,
    pub uri: String,
    pub status: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinioHealthTelemetry {
    pub online: bool,
    pub engine_name: String,
    pub release_tag: String,
    pub go_version: String,
    pub num_goroutines: u64,
    pub erasure_set_drive_count: u32,
    pub standard_sc_data_drives: u32,
    pub standard_sc_parity: u32,
    pub kms_enabled: bool,
    pub auto_encryption_enabled: bool,
    pub free_disk_space_bytes: u64,
    pub total_disk_space_bytes: u64,
    pub used_disk_space_bytes: u64,
    pub bucket_count: usize,
}
