import jsQR from 'jsqr';

/**
 * Lecture de QR par la caméra (§4.1). BarcodeDetector natif quand il existe
 * (Chrome Android), sinon décodage jsQR des images de la vidéo (iOS Safari).
 * Seul fichier qui touche la caméra : remplaçable par un plugin Capacitor.
 */
interface Detector {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}

export async function startQrScan(video: HTMLVideoElement, onResult: (text: string) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  await video.play();

  const Native = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  const detector = Native ? new Native({ formats: ['qr_code'] }) : null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      if (video.readyState >= 2) {
        if (detector) {
          const [code] = await detector.detect(video);
          if (code) return finish(code.rawValue);
        } else if (ctx) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
          if (code) return finish(code.data);
        }
      }
    } catch {
      // Image illisible : on retente à la suivante.
    }
    setTimeout(() => void tick(), 200);
  };

  const stop = () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  const finish = (text: string) => {
    stop();
    onResult(text);
  };
  void tick();
  return stop;
}
