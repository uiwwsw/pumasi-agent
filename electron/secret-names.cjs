// File names that may hold secrets. Code mode does not open or write them, in the app or on the web.
function isSecretName(basename) {
  // .env files except .env.example
  if (/^\.env(\..*)?$/.test(basename) && basename !== ".env.example") {
    return true;
  }
  // Private key / certificate extensions
  if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(basename)) {
    return true;
  }
  // SSH private keys - exact prefix match followed by end of string or non-alphanumeric
  if (/^id_(rsa|ed25519)($|[^a-zA-Z0-9])/.test(basename)) {
    return true;
  }
  // Known secret filenames
  if (basename === "credentials.json" || basename === ".npmrc") {
    return true;
  }
  return false;
}

module.exports = { isSecretName };
