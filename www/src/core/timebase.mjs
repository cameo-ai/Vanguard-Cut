/**
 * Vanguard-Cut timebase primitives.
 *
 * Time inside an edit project is represented as integer frames. Frame rates are
 * rational values so rates such as 30000/1001 remain exact.
 */

export function createFrameRate(numerator = 30, denominator = 1) {
  if (!Number.isSafeInteger(numerator) || numerator <= 0) {
    throw new RangeError("Frame-rate numerator must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError("Frame-rate denominator must be a positive safe integer.");
  }

  const divisor = greatestCommonDivisor(numerator, denominator);
  return Object.freeze({
    numerator: numerator / divisor,
    denominator: denominator / divisor,
  });
}

export function framesToSeconds(frames, frameRate) {
  assertFrameCount(frames);
  const rate = createFrameRate(frameRate?.numerator, frameRate?.denominator);
  return (frames * rate.denominator) / rate.numerator;
}

export function secondsToFrames(seconds, frameRate, rounding = "nearest") {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError("Time must be a finite, non-negative number of seconds.");
  }

  const rate = createFrameRate(frameRate?.numerator, frameRate?.denominator);
  const exactFrames = (seconds * rate.numerator) / rate.denominator;
  let frames;

  switch (rounding) {
    case "floor":
      frames = Math.floor(exactFrames);
      break;
    case "ceil":
      frames = Math.ceil(exactFrames);
      break;
    case "nearest":
      frames = Math.round(exactFrames);
      break;
    default:
      throw new TypeError('Rounding must be "floor", "ceil", or "nearest".');
  }

  assertFrameCount(frames);
  return frames;
}

export function rescaleFrames(frames, fromRate, toRate, rounding = "nearest") {
  return secondsToFrames(framesToSeconds(frames, fromRate), toRate, rounding);
}

function assertFrameCount(frames) {
  if (!Number.isSafeInteger(frames) || frames < 0) {
    throw new RangeError("Frame count must be a non-negative safe integer.");
  }
}

function greatestCommonDivisor(a, b) {
  let left = a;
  let right = b;
  while (right !== 0) {
    [left, right] = [right, left % right];
  }
  return left;
}
