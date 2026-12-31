export interface FrameCapture
{
  stop(): void;
}

/**
 * @brief Request the microphone, with optional camera.
 * @param withCamera Whether to also request the camera
 */
export async function openMicrophone(withCamera: boolean): Promise<MediaStream>
{
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: withCamera ? { width: 640, height: 360, frameRate: 1 } : false,
  });
}

/**
 * @brief Request a screen share for 1 FPS frames.
 */
export async function openScreen(): Promise<MediaStream>
{
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 1 },
    audio: false,
  });
}

/**
 * @brief Capture JPEG frames from a video stream at about 1 FPS.
 * @param stream Camera or screen stream
 * @param onFrame Called with a base64 JPEG and no data-URL prefix
 * @param maxEdge Longest edge in pixels
 */
export function startJpegFrames(
  stream: MediaStream,
  onFrame: (jpegBase64: string) => void,
  maxEdge: number,
): FrameCapture
{
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play();

  const canvas = document.createElement("canvas");
  const timer = window.setInterval(() =>
  {
    if (video.videoWidth === 0 || video.videoHeight === 0)
    {
      return;
    }
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context)
    {
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    const comma = dataUrl.indexOf(",");
    if (comma >= 0)
    {
      onFrame(dataUrl.slice(comma + 1));
    }
  }, 1000);

  return {
    stop(): void
    {
      window.clearInterval(timer);
      video.srcObject = null;
    },
  };
}

/**
 * @brief Stop every track on a media stream.
 * @param stream Media stream
 */
export function stopStream(stream: MediaStream | null): void
{
  if (!stream)
  {
    return;
  }
  for (const track of stream.getTracks())
  {
    track.stop();
  }
}
