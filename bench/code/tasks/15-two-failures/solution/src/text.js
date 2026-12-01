export function capitalize(word) {
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

export function initials(name) {
  return name
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join("");
}
