let nextId = 1;

export function createUser({ name, age }) {
  if (typeof name !== "string" || !name.trim()) throw new TypeError("name must be a non-empty string");
  if (!Number.isInteger(age)) throw new TypeError("age must be an integer");
  if (age < 0 || age > 150) throw new RangeError("age must be between 0 and 150");
  return { id: nextId++, name: name.trim(), age };
}
