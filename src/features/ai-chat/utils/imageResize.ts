/**
 * Loads an image Blob, scales it down proportionally if its width exceeds
 * `maxWidth`, and returns a JPEG or PNG data URL via HTML5 `<canvas>`.
 */
export function resizeImageToDataUrl(
  file: Blob,
  maxWidth = 1280,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const srcWidth = img.naturalWidth || img.width;
        const srcHeight = img.naturalHeight || img.height;

        if (!srcWidth || !srcHeight) {
          reject(new Error('Unable to read image dimensions.'));
          return;
        }

        const scale = srcWidth > maxWidth ? maxWidth / srcWidth : 1;
        const targetWidth = Math.max(1, Math.round(srcWidth * scale));
        const targetHeight = Math.max(1, Math.round(srcHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 2D context is unavailable.'));
          return;
        }

        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const isPng = file.type === 'image/png';
        const dataUrl = isPng
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', 0.85);

        resolve(dataUrl);
      } catch (err) {
        reject(
          err instanceof Error ? err : new Error('Failed to process image.'),
        );
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode pasted or selected image.'));
    };

    img.src = objectUrl;
  });
}
