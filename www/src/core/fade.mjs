/** Level (0 to 1) of a clip `at` seconds after it starts, for its fade in and fade out. */
export function fadeLevel({ fadeIn = 0, fadeOut = 0, curve = "smooth" } = {}, at, duration) {
  const raw = Math.max(0, Math.min(1, fadeIn ? at / fadeIn : 1, fadeOut ? (duration - at) / fadeOut : 1));
  if (curve === "smooth") return (1 - Math.cos(Math.PI * raw)) / 2;
  return curve === "slow" ? raw * raw : raw;
}
