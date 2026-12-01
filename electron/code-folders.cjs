// Code mode: the folders the user picked in the system dialog, remembered across restarts so a
// saved conversation can open its folder again. The window can only ask for a folder on this
// list; it cannot name a new one.
const fs = require("node:fs");

function createFolderList(file, { max = 30 } = {}) {
  let roots = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(data)) roots = data.filter((r) => typeof r === "string").slice(0, max);
  } catch {}
  const save = () => {
    try {
      fs.writeFileSync(file, JSON.stringify(roots), { mode: 0o600 });
    } catch {}
  };
  return {
    /** Most recently used first. */
    add(root) {
      roots = [root, ...roots.filter((r) => r !== root)].slice(0, max);
      save();
    },
    has: (root) => roots.includes(root),
    list: () => [...roots],
  };
}

module.exports = { createFolderList };
