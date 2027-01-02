import { CONFIG } from './config.js';

export function openCloudinaryWidget(onSuccess, onError) {
  if (!window.cloudinary) {
    onError?.(new Error('Cloudinary Upload Widget failed to load.'));
    return;
  }
  const widget = window.cloudinary.createUploadWidget(
    {
      cloudName: CONFIG.CLOUDINARY_CLOUD_NAME,
      uploadPreset: CONFIG.CLOUDINARY_UPLOAD_PRESET,
      multiple: true,
      sources: ['local', 'url', 'camera'],
      resourceType: 'image',
      clientAllowedFormats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
    },
    (error, result) => {
      if (error) { onError?.(error); return; }
      if (result && result.event === 'success') onSuccess(result.info.secure_url);
    }
  );
  widget.open();
}
