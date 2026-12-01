// read(name) returns a promise of the file's text.
export async function loadAll(names, read) {
  return Promise.all(
    names.map(async (name) => {
      const text = await read(name);
      return { name, length: text.length };
    }),
  );
}
