/**
 * Utility to detect if a webcam is physically covered or blocked by a hardware privacy shutter.
 * It checks for:
 * 1. Pitch black environment (lens covered or dark room).
 * 2. Perfectly static frames (hardware-injected placeholder image).
 */
export async function detectBlockedCamera(videoElement: HTMLVideoElement): Promise<{ blocked: boolean; reason: string | null }> {
  if (!videoElement || videoElement.readyState < 2) {
    return { blocked: false, reason: null }; // Not ready yet
  }

  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { blocked: false, reason: null };

  // 1. Grab first frame
  ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
  const frame1 = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

  let isPitchBlack = true;
  // We check 1 out of every 10 pixels for performance
  for (let i = 0; i < frame1.length; i += 4 * 10) {
    if (frame1[i] > 25 || frame1[i + 1] > 25 || frame1[i + 2] > 25) {
      isPitchBlack = false;
      break;
    }
  }

  if (isPitchBlack) {
    return { blocked: true, reason: 'Camera is covered or the room is too dark.' };
  }

  // 2. Wait ~200ms and grab a second frame to check for a perfectly static image
  await new Promise(resolve => setTimeout(resolve, 200));

  ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
  const frame2 = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

  let isPerfectlyStatic = true;
  // Compare a large sample of pixels (1 in 10). If they are 100% identical, it's a hardware placeholder.
  for (let i = 0; i < frame1.length; i += 4 * 10) {
    if (
      frame1[i] !== frame2[i] ||
      frame1[i + 1] !== frame2[i + 1] ||
      frame1[i + 2] !== frame2[i + 2]
    ) {
      isPerfectlyStatic = false;
      break;
    }
  }

  if (isPerfectlyStatic) {
    return { blocked: true, reason: 'Hardware privacy shutter detected.' };
  }

  return { blocked: false, reason: null };
}
