import {
  DEFAULT_SETTINGS,
  type ProviderId,
  type Settings,
} from "../domain/types";

export type ApiKeys = Partial<Record<ProviderId, string>>;

/** Merge a legacy single Gemini key into the per-provider record. */
export function migrateKeys(
  legacyKey: string | undefined,
  record: ApiKeys | undefined,
): ApiKeys {
  const keys: ApiKeys = { ...(record ?? {}) };
  if (legacyKey && !keys.gemini) keys.gemini = legacyKey;
  for (const [provider, value] of Object.entries(keys))
    if (!value) delete keys[provider as ProviderId];
  return keys;
}

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get<{
    settings?: Partial<Settings>;
  }>("settings");
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function readArea(area: chrome.storage.StorageArea): Promise<ApiKeys> {
  const data = await area.get<{ apiKey?: string; apiKeys?: ApiKeys }>([
    "apiKey",
    "apiKeys",
  ]);
  return migrateKeys(data.apiKey, data.apiKeys);
}

/**
 * All configured keys. Session keys always count; local keys count only when
 * the user chose "remember key". Session entries win per provider.
 */
export async function getKeys(): Promise<ApiKeys> {
  const session = await readArea(chrome.storage.session);
  const { settings } = await chrome.storage.local.get<{
    settings?: Settings;
  }>("settings");
  if (!settings?.rememberKey) return session;
  const local = await readArea(chrome.storage.local);
  return { ...local, ...session };
}

export async function getKey(provider: ProviderId = "gemini"): Promise<string> {
  return (await getKeys())[provider] ?? "";
}

export async function saveSettings(settings: Settings, keys?: ApiKeys) {
  await chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  await chrome.storage.session.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  await chrome.storage.local.set({ settings });
  const existing = await getKeys().catch(() => ({}) as ApiKeys);
  // Read both areas directly so toggling rememberKey moves every key, even
  // ones currently hidden by the previous rememberKey value.
  const [sessionKeys, localKeys] = await Promise.all([
    readArea(chrome.storage.session),
    readArea(chrome.storage.local),
  ]);
  const merged: ApiKeys = { ...localKeys, ...sessionKeys, ...existing };
  if (keys)
    for (const [provider, value] of Object.entries(keys)) {
      if (value) merged[provider as ProviderId] = value;
      else delete merged[provider as ProviderId];
    }
  const target = settings.rememberKey
    ? chrome.storage.local
    : chrome.storage.session;
  const other = settings.rememberKey
    ? chrome.storage.session
    : chrome.storage.local;
  if (Object.keys(merged).length) await target.set({ apiKeys: merged });
  else await target.remove("apiKeys");
  await other.remove(["apiKeys", "apiKey"]);
  await target.remove("apiKey");
}

export async function deleteKey(provider?: ProviderId) {
  if (!provider) {
    await chrome.storage.session.remove(["apiKeys", "apiKey"]);
    await chrome.storage.local.remove(["apiKeys", "apiKey"]);
    return;
  }
  for (const area of [chrome.storage.session, chrome.storage.local]) {
    const keys = await readArea(area);
    if (!(provider in keys)) continue;
    delete keys[provider];
    if (Object.keys(keys).length) await area.set({ apiKeys: keys });
    else await area.remove("apiKeys");
    await area.remove("apiKey");
  }
}
