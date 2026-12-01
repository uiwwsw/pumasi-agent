export function line(post) {
  return `${post.title} — ${post.author?.name ?? "익명"}`;
}

export function render(posts) {
  return posts.map(line).join("\n");
}
