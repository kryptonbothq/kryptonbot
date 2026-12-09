// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { t } from "@lingui/core/macro";
import type { UserDeviceRequest } from "@krypton/core";
import { listUserDevicesWith, removeUserDeviceWith } from "@krypton/core";
import { fetchAuthenticatedAccountJson } from "../api/api";

const request: UserDeviceRequest = async (path, method) => {
  const { response, body } = await fetchAuthenticatedAccountJson<unknown>(
    path,
    method === "DELETE" ? { method } : {},
    method === "DELETE" ? null : {},
  );
  return { ok: response.ok, status: response.status, readBody: async () => body };
};

export function listUserDevices() {
  return listUserDevicesWith(request, t`Could not load`);
}

export function removeUserDevice(deviceId: string) {
  return removeUserDeviceWith(request, deviceId, t`Could not remove`);
}
