export const CONFIG = {
  WORKER_API_URL: 'https://manifest-manager-api.sambhab747.workers.dev',
  CLOUDINARY_CLOUD_NAME: 'yuki-sf',
  CLOUDINARY_UPLOAD_PRESET: 'manifest_unsigned',
  GITHUB_PAGES_BASE_URL: 'https://yuki-sf.github.io/DearDay',
};

export function isConfigured() {
  return !CONFIG.WORKER_API_URL.includes('YOUR_SUBDOMAIN');
}
