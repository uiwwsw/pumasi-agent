// Pages are numbered from 1.
export function paginate(items, page, size) {
  const start = (page - 1) * size;
  return items.slice(start, start + size);
}

export function totalPages(count, size) {
  return Math.ceil(count / size);
}
