// Reduce una imagen a un JPEG de como mucho `maxSide` píxeles de lado (canvas, sin librerías).
// Devuelve null si el navegador no la puede leer o si tiene transparencia: un JPEG la perdería
// y se vería un fondo negro, así que en ese caso se usa la imagen original.
export async function makeJpeg(blob, maxSide, quality = 0.85) {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return null;
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', quality));
  } catch {
    return null;
  }
}
