import { validateClipTimeRemap } from "./time-remap.mjs";
import { createFrameRate } from "./timebase.mjs";

export const PROJECT_FORMAT = "vanguard-cut";
export const PROJECT_SCHEMA_VERSION = 1;

const TRACK_TYPES = new Set(["video", "audio", "text", "graphics"]);

export function createProject({
  name = "Untitled project",
  width = 1920,
  height = 1080,
  frameRate = { numerator: 30, denominator: 1 },
  id = createId(),
  now = new Date().toISOString(),
} = {}) {
  assertPositiveInteger(width, "Project width");
  assertPositiveInteger(height, "Project height");

  const normalizedRate = createFrameRate(frameRate.numerator, frameRate.denominator);

  return {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id,
    name: String(name),
    createdAt: now,
    updatedAt: now,
    settings: {
      width,
      height,
      frameRate: normalizedRate,
      audioSampleRate: 48000,
      audioChannels: 2,
      colorSpace: "bt709",
    },
    media: [],
    sequences: [
      {
        id: createId(),
        name: "Sequence 1",
        tracks: [
          createTrack("video", "V1"),
          createTrack("audio", "A1"),
          createTrack("text", "T1"),
        ],
      },
    ],
    markers: [],
  };
}

export function createTrack(type, name, id = createId()) {
  if (!TRACK_TYPES.has(type)) {
    throw new TypeError(`Unsupported track type: ${type}`);
  }

  return {
    id,
    name: String(name),
    type,
    enabled: true,
    locked: false,
    muted: false,
    solo: false,
    gain: 1,
    pan: 0,
    clips: [],
  };
}

export function validateProject(project) {
  const errors = [];

  if (!project || typeof project !== "object" || Array.isArray(project)) {
    return { valid: false, errors: ["Project must be an object."] };
  }

  if (project.format !== PROJECT_FORMAT) errors.push("Unsupported project format.");
  if (project.schemaVersion !== PROJECT_SCHEMA_VERSION) errors.push("Unsupported project schema version.");
  if (typeof project.id !== "string" || !project.id.trim()) errors.push("Project id is required.");
  if (typeof project.name !== "string") errors.push("Project name must be a string.");

  const settings = project.settings;
  if (!settings || typeof settings !== "object") {
    errors.push("Project settings are required.");
  } else {
    if (!isPositiveInteger(settings.width)) errors.push("Project width must be a positive integer.");
    if (!isPositiveInteger(settings.height)) errors.push("Project height must be a positive integer.");
    try {
      createFrameRate(settings.frameRate?.numerator, settings.frameRate?.denominator);
    } catch {
      errors.push("Project frame rate must be a valid rational value.");
    }
  }

  if (!Array.isArray(project.media)) errors.push("Project media must be an array.");
  else project.media.forEach((media, index) => {
    const digest = media?.source?.sha256;
    if (digest != null && (typeof digest !== "string" || !/^[a-f0-9]{64}$/i.test(digest))) {
      errors.push("Media " + index + " has an invalid SHA-256 digest.");
    }
  });
  if (!Array.isArray(project.sequences) || project.sequences.length === 0) {
    errors.push("Project must contain at least one sequence.");
  } else {
    project.sequences.forEach((sequence, sequenceIndex) => {
      if (!sequence || typeof sequence !== "object") {
        errors.push(`Sequence ${sequenceIndex} must be an object.`);
        return;
      }
      if (typeof sequence.id !== "string" || !sequence.id) {
        errors.push(`Sequence ${sequenceIndex} requires an id.`);
      }
      if (!Array.isArray(sequence.tracks)) {
        errors.push(`Sequence ${sequenceIndex} tracks must be an array.`);
        return;
      }
      sequence.tracks.forEach((track, trackIndex) => {
        if (!track || typeof track !== "object") {
          errors.push(`Track ${sequenceIndex}:${trackIndex} must be an object.`);
          return;
        }
        if (!TRACK_TYPES.has(track.type)) errors.push(`Track ${sequenceIndex}:${trackIndex} has an unsupported type.`);
        if (!Array.isArray(track.clips)) errors.push(`Track ${sequenceIndex}:${trackIndex} clips must be an array.`);
        else if (track.type === "audio") track.clips.forEach((clip, clipIndex) => {
          for (const [property, min, max] of [["automationGain", 0, 4], ["automationPan", -1, 1]]) {
            const points = clip?.[property]; if (points == null) continue;
            if (!Array.isArray(points)) { errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} ${property} must be an array.`); continue; }
            let previous = -1;
            for (const point of points) {
              if (!point || !Number.isSafeInteger(point.frame) || point.frame < 0 || !Number.isSafeInteger(clip.durationFrames) || point.frame > clip.durationFrames || point.frame <= previous || !Number.isFinite(point.value) || point.value < min || point.value > max) {
                errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} has invalid ${property} keyframes.`); break;
              }
              if (point.interpolation != null && point.interpolation !== "linear" && point.interpolation !== "bezier") {
                errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} has invalid ${property} interpolation.`); break;
              }
              for (const key of ["inTangent", "outTangent"]) {
                const tangent = point[key];
                if (tangent != null && (!tangent || !Number.isSafeInteger(tangent.frame) || tangent.frame < 0 || tangent.frame > clip.durationFrames || !Number.isFinite(tangent.value) || tangent.value < min || tangent.value > max)) {
                  errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} has invalid ${property} Bézier tangent.`); break;
                }
              }
              previous = point.frame;
            }
            for (let index = 0; index < points.length - 1; index++) {
              const left = points[index], right = points[index + 1];
              if (left?.interpolation !== "bezier") continue;
              const span = right.frame - left.frame;
              const out = left.outTangent ?? { frame: left.frame + span / 3 };
              const into = right.inTangent ?? { frame: right.frame - span / 3 };
              if (out.frame < left.frame || into.frame > right.frame || out.frame > into.frame) {
                errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} has unordered ${property} Bézier tangents.`);
                break;
              }
            }
          }
        });
        else if (track.type === "audio") track.clips.forEach((clip, clipIndex) => {
          for (const [property, min, max] of [["automationGain", 0, 4], ["automationPan", -1, 1]]) {
            const points = clip?.[property];
            if (points == null) continue;
            if (!Array.isArray(points)) { errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} ${property} must be an array.`); continue; }
            let previous = -1;
            for (const point of points) {
              if (!point || !Number.isSafeInteger(point.frame) || point.frame < 0 || point.frame > clip.durationFrames || point.frame <= previous ||
                  !Number.isFinite(point.value) || point.value < min || point.value > max) {
                errors.push(`Audio clip ${sequenceIndex}:${trackIndex}:${clipIndex} has invalid ${property} keyframes.`);
                break;
              }
              previous = point.frame;
            }
          }
        });
      });
      sequence.tracks.forEach((track, trackIndex) => {
        if (!Array.isArray(track?.clips)) return;
        track.clips.forEach((clip, clipIndex) => {
          if (clip?.timeRemap != null && track.type !== "video") {
            errors.push("Clip " + sequenceIndex + ":" + trackIndex + ":" + clipIndex + " timeRemap is currently supported on video tracks only.");
          }
          for (const error of validateClipTimeRemap(clip)) {
            errors.push("Clip " + sequenceIndex + ":" + trackIndex + ":" + clipIndex + " " + error);
          }
        });
      });
    });
  }

  if (!Array.isArray(project.markers)) errors.push("Project markers must be an array.");

  return { valid: errors.length === 0, errors };
}

export function serializeProject(project) {
  const validation = validateProject(project);
  if (!validation.valid) {
    throw new TypeError(`Cannot serialize invalid project: ${validation.errors.join(" ")}`);
  }
  return JSON.stringify(project, null, 2);
}

export function parseProject(source) {
  if (typeof source !== "string") throw new TypeError("Project source must be a string.");
  const project = JSON.parse(source);
  const validation = validateProject(project);
  if (!validation.valid) {
    throw new TypeError(`Invalid Vanguard-Cut project: ${validation.errors.join(" ")}`);
  }
  return project;
}

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `vcut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function assertPositiveInteger(value, label) {
  if (!isPositiveInteger(value)) throw new RangeError(`${label} must be a positive integer.`);
}

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}
