import { useEffect, useState } from "react";
import { Save, Server, X } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import type { S3Account, S3ProviderType } from "../types/s3";
import { getProviderLabel } from "./format";

const PROVIDERS: S3ProviderType[] = [
  "MinIO",
  "AmazonS3",
  "CloudflareR2",
  "Wasabi",
  "BackblazeB2",
  "DigitalOceanSpaces",
  "CephRgw",
  "AwsGovCloud",
  "AwsChina",
  "AwsAssumeRoleSts",
  "AwsEnvironmentVars",
  "CustomS3Compatible",
  "DemoDataLake",
];

function presetForProvider(provider: S3ProviderType): Partial<S3Account> {
  switch (provider) {
    case "MinIO":
      return { endpoint: "http://127.0.0.1:9000", region: "us-east-1", usePathStyle: true };
    case "AmazonS3":
      return { endpoint: "https://s3.eu-central-1.amazonaws.com", region: "eu-central-1", usePathStyle: false };
    case "CloudflareR2":
      return { endpoint: "https://<account-id>.r2.cloudflarestorage.com", region: "auto", usePathStyle: true };
    case "Wasabi":
      return { endpoint: "https://s3.eu-central-1.wasabisys.com", region: "eu-central-1", usePathStyle: false };
    case "BackblazeB2":
      return { endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004", usePathStyle: false };
    case "DigitalOceanSpaces":
      return { endpoint: "https://fra1.digitaloceanspaces.com", region: "fra1", usePathStyle: false };
    case "CephRgw":
      return { endpoint: "https://ceph-rgw.internal:7480", region: "default", usePathStyle: true };
    case "AwsGovCloud":
      return { endpoint: "https://s3.us-gov-west-1.amazonaws.com", region: "us-gov-west-1", usePathStyle: false };
    case "AwsChina":
      return { endpoint: "https://s3.cn-north-1.amazonaws.com.cn", region: "cn-north-1", usePathStyle: false };
    case "AwsAssumeRoleSts":
      return { endpoint: "https://s3.us-east-1.amazonaws.com", region: "us-east-1", usePathStyle: false };
    case "AwsEnvironmentVars":
      return { endpoint: "https://s3.us-east-1.amazonaws.com", region: "us-east-1", usePathStyle: false };
    case "DemoDataLake":
      return { endpoint: "https://s3.datalake.novas3.local", region: "eu-central-1", usePathStyle: true };
    case "CustomS3Compatible":
      return { endpoint: "https://s3.example.com", region: "us-east-1", usePathStyle: true };
  }
}

export function AccountModal() {
  const { open, editingAccount } = useNovaStore((s) => s.accountModal);
  const closeAccountModal = useNovaStore((s) => s.closeAccountModal);
  const saveAccountItem = useNovaStore((s) => s.saveAccountItem);

  const [form, setForm] = useState<S3Account>({
    id: "",
    name: "",
    provider: "MinIO",
    endpoint: "http://127.0.0.1:9000",
    region: "us-east-1",
    accessKeyId: "",
    secretAccessKey: "",
    sessionToken: "",
    externalBuckets: "",
    cloudFrontDomain: "",
    usePathStyle: true,
    ignoreSslErrors: false,
    useTransferAcceleration: false,
    signatureVersion: 4,
  });

  useEffect(() => {
    if (!open) return;
    if (editingAccount) {
      setForm({ ...editingAccount });
    } else {
      setForm({
        id: `acc-${Date.now()}`,
        name: "Yeni S3 Bağlantısı",
        provider: "MinIO",
        endpoint: "http://127.0.0.1:9000",
        region: "us-east-1",
        accessKeyId: "",
        secretAccessKey: "",
        sessionToken: "",
        externalBuckets: "",
        cloudFrontDomain: "",
        usePathStyle: true,
        ignoreSslErrors: false,
        useTransferAcceleration: false,
        signatureVersion: 4,
      });
    }
  }, [open, editingAccount]);

  if (!open) return null;

  const handleProviderChange = (provider: S3ProviderType) => {
    const preset = editingAccount ? {} : presetForProvider(provider);
    setForm((f) => ({ ...f, provider, ...preset }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.endpoint.trim()) return;
    await saveAccountItem(form);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={closeAccountModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[600px] rounded-[8px] bg-[#0F1117] border border-[#262B38] shadow-2xl overflow-hidden"
      >
        <div className="h-10 px-4 border-b border-[#1C202B] bg-[#0A0B0E] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#ECEEF2]">
            <Server className="w-4 h-4 text-[#3B82F6]" />
            <span>{editingAccount ? "Hesabı Düzenle" : "Yeni S3 Hesabı Ekle"}</span>
          </div>
          <button
            type="button"
            onClick={closeAccountModal}
            className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3 text-[12px]">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Bağlantı Adı</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Sağlayıcı</label>
              <select
                value={form.provider}
                onChange={(e) => handleProviderChange(e.target.value as S3ProviderType)}
                className="w-full h-8 px-2 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2]"
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p} className="bg-[#13161F]">
                    {getProviderLabel(p)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-[1fr_160px] gap-3">
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Endpoint URL</label>
              <input
                type="text"
                required
                value={form.endpoint}
                onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Bölge (Region)</label>
              <input
                type="text"
                value={form.region}
                onChange={(e) => setForm({ ...form, region: e.target.value })}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Access Key ID</label>
              <input
                type="text"
                value={form.accessKeyId}
                onChange={(e) => setForm({ ...form, accessKeyId: e.target.value })}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Secret Access Key</label>
              <input
                type="password"
                value={form.secretAccessKey}
                onChange={(e) => setForm({ ...form, secretAccessKey: e.target.value })}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-[#7A8090] mb-1">
              Session Token (STS / Geçici Kimlik)
            </label>
            <input
              type="text"
              value={form.sessionToken}
              onChange={(e) => setForm({ ...form, sessionToken: e.target.value })}
              placeholder="İsteğe bağlı"
              className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2] placeholder:text-[#555B69]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">
                Harici Kovalar (Virgülle Ayırın)
              </label>
              <input
                type="text"
                value={form.externalBuckets}
                onChange={(e) => setForm({ ...form, externalBuckets: e.target.value })}
                placeholder="shared-bucket-1, partner-data"
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2] placeholder:text-[#555B69]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">
                CloudFront / CDN Alan Adı
              </label>
              <input
                type="text"
                value={form.cloudFrontDomain}
                onChange={(e) => setForm({ ...form, cloudFrontDomain: e.target.value })}
                placeholder="d111111abcdef8.cloudfront.net"
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2] placeholder:text-[#555B69]"
              />
            </div>
          </div>

          <div className="pt-1 grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-[#1C202B]">
            <label className="flex items-center gap-2 text-[#9499A6] cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={form.usePathStyle}
                onChange={(e) => setForm({ ...form, usePathStyle: e.target.checked })}
                className="accent-[#3B82F6]"
              />
              <span>Path-Style</span>
            </label>

            <label className="flex items-center gap-2 text-[#9499A6] cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={form.ignoreSslErrors}
                onChange={(e) => setForm({ ...form, ignoreSslErrors: e.target.checked })}
                className="accent-[#3B82F6]"
              />
              <span>SSL Yoksay</span>
            </label>

            <label className="flex items-center gap-2 text-[#9499A6] cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={form.useTransferAcceleration}
                onChange={(e) => setForm({ ...form, useTransferAcceleration: e.target.checked })}
                className="accent-[#3B82F6]"
              />
              <span>Acceleration</span>
            </label>

            <div className="flex items-center gap-1.5 pt-2">
              <span className="text-[#7A8090]">Sig:</span>
              <select
                value={form.signatureVersion}
                onChange={(e) =>
                  setForm({ ...form, signatureVersion: Number.parseInt(e.target.value, 10) || 4 })
                }
                className="h-6 px-1.5 rounded bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[#ECEEF2]"
              >
                <option value={4}>v4</option>
                <option value={2}>v2</option>
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-[#1C202B] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeAccountModal}
              className="h-8 px-3 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[#9499A6] cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="h-8 px-4 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Kaydet</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
