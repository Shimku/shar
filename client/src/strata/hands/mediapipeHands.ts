const MP_VERSION = "0.10.32";
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const BUNDLE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export interface MpLandmark {
  x: number;
  y: number;
  z: number;
}

export interface HandLandmarkerResult {
  landmarks: MpLandmark[][];
}

export interface HandLandmarkerHandle {
  detectForVideo: (video: HTMLVideoElement, timestamp: number) => HandLandmarkerResult;
  close: () => void;
}

interface FilesetResolverApi {
  forVisionTasks: (wasm: string) => Promise<unknown>;
}

interface HandLandmarkerApi {
  createFromOptions: (
    wasm: unknown,
    options: Record<string, unknown>
  ) => Promise<HandLandmarkerHandle>;
}

interface TasksVisionModule {
  FilesetResolver: FilesetResolverApi;
  HandLandmarker: HandLandmarkerApi;
}

function importCdnModule(url: string): Promise<TasksVisionModule> {
  const importer = new Function("u", "return import(u)") as (u: string) => Promise<TasksVisionModule>;
  return importer(url);
}

export async function createHandLandmarker(): Promise<HandLandmarkerHandle> {
  const mod = await importCdnModule(BUNDLE_URL);
  const wasm = await mod.FilesetResolver.forVisionTasks(WASM_ROOT);
  const options = {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate: "GPU" as const,
    },
    runningMode: "VIDEO" as const,
    numHands: 1,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  };
  try {
    return await mod.HandLandmarker.createFromOptions(wasm, options);
  } catch {
    return await mod.HandLandmarker.createFromOptions(wasm, {
      ...options,
      baseOptions: { ...options.baseOptions, delegate: "CPU" },
    });
  }
}
