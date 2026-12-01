export function isEmail(text) {
  if (typeof text !== "string" || /\s/.test(text)) return false;
  const parts = text.split("@");
  if (parts.length !== 2 || !parts[0]) return false;
  const labels = parts[1].split(".");
  if (labels.length < 2 || labels.some((l) => !l)) return false;
  return /^[A-Za-z]{2,}$/.test(labels[labels.length - 1]);
}
