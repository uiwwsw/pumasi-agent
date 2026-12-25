// Only use the latest stable release. Safari identifies Apple Silicon as Intel,
// so never choose a Mac CPU from the user agent alone.
(async () => {
  const ua = navigator.userAgent;
  const hints = navigator.userAgentData;
  const latest = document.getElementById("github").href;
  if (/Windows/i.test(ua) || hints?.platform === "Windows") {
    location.replace(document.getElementById("store").href);
    return;
  }
  if (hints?.mobile || /Mobile|Android|iPhone|iPad|iPod|CrOS/i.test(ua) ||
      (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    location.replace(latest);
    return;
  }
  const mac = /Macintosh|Mac OS X/.test(ua);
  const linux = /Linux/.test(ua);
  let destination = latest;
  try {
    const info = await hints?.getHighEntropyValues?.(["architecture", "bitness"]);
    const arch = info?.bitness === "32" ? null
      : info?.architecture === "arm" && info.bitness === "64" ? "arm64"
      : info?.architecture === "x86" && info.bitness === "64" ? "x64"
      : linux && /aarch64|arm64/i.test(ua) ? "arm64"
      : linux && /x86_64|amd64/i.test(ua) ? "x64" : null;
    if (arch && (mac || linux)) {
      const response = await fetch("https://api.github.com/repos/uiwwsw/pumasi-agent/releases/latest", {
        signal: AbortSignal.timeout(3000), credentials: "omit", redirect: "error",
      });
      if (response.ok) {
        const { tag_name: tag, assets } = await response.json();
        if (/^v\d+\.\d+\.\d+$/.test(tag)) {
          const name = `Pumasi-Agent-${tag.slice(1)}-${mac ? "mac" : "linux"}-${arch}.${mac ? "dmg" : "tar.gz"}`;
          if (assets.some(a => a.name === name && a.state === "uploaded"))
            destination = `https://github.com/uiwwsw/pumasi-agent/releases/download/${tag}/${name}`;
        }
      }
    }
  } catch {
    // Offline, rate-limited and privacy-restricted browsers get the version list.
  }
  location.replace(destination);
})();
