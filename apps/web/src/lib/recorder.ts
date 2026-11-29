/**
 * Microphone capture for the agent sheet. The server accepts a short list of
 * base MIME types, so the codec suffix MediaRecorder reports is stripped before
 * the clip is sent.
 */
export type RecordingMime = 'audio/webm' | 'audio/mp4' | 'audio/ogg' | 'audio/wav';

export interface Recording {
  base64: string;
  mimeType: RecordingMime;
  filename: string;
}

const PREFERRED_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

const ACCEPTED: readonly RecordingMime[] = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav'];

function baseMime(value: string): string {
  return value.split(';')[0]?.trim().toLowerCase() ?? '';
}

function extensionFor(mime: RecordingMime): string {
  return mime === 'audio/mp4' ? 'm4a' : mime.replace('audio/', '');
}

function asAcceptedMime(value: string): RecordingMime {
  const base = baseMime(value);
  const match = ACCEPTED.find((candidate) => candidate === base);

  if (!match) {
    throw new Error('This browser records audio in a format the server cannot read.');
  }

  return match;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunk = 0x8000;
  let binary = '';

  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }

  return btoa(binary);
}

export class VoiceRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private mimeType = '';

  get active(): boolean {
    return this.recorder !== null;
  }

  async start(): Promise<void> {
    if (this.recorder) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('This device cannot record audio.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferred = PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
    const recorder = new MediaRecorder(stream, preferred === '' ? undefined : { mimeType: preferred });

    this.stream = stream;
    this.recorder = recorder;
    this.chunks = [];
    this.mimeType = recorder.mimeType || preferred || 'audio/webm';

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) {
        this.chunks.push(event.data);
      }
    });

    recorder.start();
  }

  async stop(): Promise<Recording> {
    const recorder = this.recorder;

    if (!recorder) {
      throw new Error('The microphone is not recording.');
    }

    const finished = new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => resolve(), { once: true });
    });

    recorder.stop();
    await finished;

    const mimeType = asAcceptedMime(this.mimeType);
    const blob = new Blob(this.chunks, { type: this.mimeType });

    this.release();
    this.chunks = [];

    if (blob.size === 0) {
      throw new Error('No audio was captured. Please try again.');
    }

    return {
      base64: await blobToBase64(blob),
      mimeType,
      filename: `command-${Date.now()}.${extensionFor(mimeType)}`,
    };
  }

  cancel(): void {
    const recorder = this.recorder;

    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }

    this.release();
    this.chunks = [];
  }

  private release(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.recorder = null;
  }
}