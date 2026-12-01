export function line(post) {
  return `${post.title} — ${post.author.name}`;
}

export function render(posts) {
  return posts.map(line).join("\n");
}
