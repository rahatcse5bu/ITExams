/** Turns a photo upright, shrinks it and saves it as JPEG, so pages upload quickly and are not sideways in the PDF. */
export async function preparePhoto(file: File): Promise<File> {
  const image = await createImageBitmap(file).catch(() => { throw new Error(`This browser cannot open ${file.name}. Save it as JPEG or PNG and add it again.`); });
  const scale = Math.min(1, 2200 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  if (!blob) throw new Error(`Could not prepare ${file.name}. Try again.`);
  return new File([blob], 'page.jpg', { type: 'image/jpeg' });
}
