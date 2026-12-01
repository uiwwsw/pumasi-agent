// read(name) returns a promise of the file's text.
export async function loadAll(names, read) {
  const results = [];
  names.forEach(async (name) => {
    const text = await read(name);
    results.push({ name, length: text.length });
  });
  return results;
}
