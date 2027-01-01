// Records left by the passkey rename that has been removed.
try {
  for (const key of Object.keys(localStorage))
    if (key.startsWith("offroast:passkeys-renamed:")) localStorage.removeItem(key);
} catch {}

export {};
