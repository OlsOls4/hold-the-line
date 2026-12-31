export interface CompressedImage
{
  imageBase64: string;
  imageMime: string;
  previewUrl: string;
}

/**
 * @brief Compress a photo or canvas frame to JPEG for Gemini.
 * @param source Image bitmap source
 * @param maxEdge Longest edge in pixels
 */
export async function compressImageSource(
  source: CanvasImageSource,
  maxEdge = 1280,
): Promise<CompressedImage>
{
  const width = "videoWidth" in source && typeof source.videoWidth === "number"
    ? source.videoWidth
    : "naturalWidth" in source && typeof source.naturalWidth === "number"
      ? source.naturalWidth
      : "width" in source && typeof source.width === "number"
        ? source.width
        : 0;
  const height = "videoHeight" in source && typeof source.videoHeight === "number"
    ? source.videoHeight
    : "naturalHeight" in source && typeof source.naturalHeight === "number"
      ? source.naturalHeight
      : "height" in source && typeof source.height === "number"
        ? source.height
        : 0;
  const scale = Math.min(1, maxEdge / Math.max(width || 1, height || 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((width || 1) * scale));
  canvas.height = Math.max(1, Math.round((height || 1) * scale));
  const context = canvas.getContext("2d");
  if (!context)
  {
    throw new Error("Could not compress the image.");
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  const comma = dataUrl.indexOf(",");
  return {
    imageBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
    imageMime: "image/jpeg",
    previewUrl: dataUrl,
  };
}

/**
 * @brief Read and compress a user-selected image file.
 * @param file Uploaded file
 */
export async function compressFile(file: File): Promise<CompressedImage>
{
  const url = URL.createObjectURL(file);
  try
  {
    const image = await loadImage(url);
    return await compressImageSource(image);
  }
  finally
  {
    URL.revokeObjectURL(url);
  }
}

/**
 * @brief Capture the current camera frame as a compressed JPEG.
 * @param video Live video element
 */
export async function captureVideoFrame(video: HTMLVideoElement): Promise<CompressedImage>
{
  if (video.videoWidth === 0 || video.videoHeight === 0)
  {
    throw new Error("The camera frame is not ready yet.");
  }
  return compressImageSource(video);
}

/**
 * @brief Load an image element from a URL.
 * @param url Image URL
 */
function loadImage(url: string): Promise<HTMLImageElement>
{
  return new Promise((resolve, reject) =>
  {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read the image."));
    image.src = url;
  });
}
