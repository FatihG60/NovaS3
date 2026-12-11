import type { S3ProviderType } from "../types/s3";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return idx === 0 ? `${bytes} B` : `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatDateShort(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export function getProviderLabel(provider: S3ProviderType): string {
  switch (provider) {
    case "DemoDataLake":
      return "Veri Gölü Simülasyonu";
    case "AmazonS3":
      return "Amazon S3";
    case "CloudflareR2":
      return "Cloudflare R2";
    case "MinIO":
      return "MinIO";
    case "Wasabi":
      return "Wasabi";
    case "BackblazeB2":
      return "Backblaze B2";
    case "DigitalOceanSpaces":
      return "DigitalOcean Spaces";
    case "CephRgw":
      return "Ceph RGW";
    case "AwsGovCloud":
      return "AWS GovCloud";
    case "AwsChina":
      return "AWS China";
    case "AwsAssumeRoleSts":
      return "AWS STS / AssumeRole";
    case "AwsEnvironmentVars":
      return "AWS Env Vars";
    case "CustomS3Compatible":
      return "S3 Uyumlu (Özel)";
  }
}

export function getFileExtension(name: string): string {
  const clean = name.replace(/\/+$/, "");
  const dot = clean.lastIndexOf(".");
  if (dot <= 0) return "";
  return clean.slice(dot + 1).toLowerCase();
}

export function getStorageClassBadgeStyle(sc: string): string {
  switch (sc) {
    case "GLACIER":
    case "DEEP_ARCHIVE":
      return "bg-[#141720] text-[#98A0B0] border-[#2A3142]";
    case "STANDARD_IA":
    case "ONEZONE_IA":
      return "bg-[#141720] text-[#B0B7C5] border-[#2A3142]";
    default:
      return "bg-[#141720] text-[#98A0B0] border-[#1D2230]";
  }
}
