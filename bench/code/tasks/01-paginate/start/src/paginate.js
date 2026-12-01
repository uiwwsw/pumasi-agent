// Pages are numbered from 1.
export function paginate(items, page, size) {
  const start = page * size;
  return items.slice(start, start + size);
}

export function totalPages(count, size) {
  return Math.floor(count / size);
}
